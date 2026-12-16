// `host` のコマンド（作り物のホスト・作り物の wrangler。実際のネットワーク・Cloudflare に触らない）。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import type { CliContext, HostEnv, ProcessRequest } from '../../src/cli/context';
import { runCli } from '../../src/cli/run';
import { STATE_VERSION } from '../../src/shared';
import { readHostConfig, saveHostTarget } from '../../src/store/host';
import { readProject } from '../../src/store/project';
import { BASIC_ENV, fakeHost, seededProject } from '../support/host';
import { tempDir, writeFile } from '../support/project';

const URL_A = 'https://ronten-sample.example.workers.dev';

async function setup(opts: { env?: Record<string, string>; host?: Partial<HostEnv>; version?: number } = {}) {
  const { root, clock } = await seededProject();
  const host = fakeHost(opts.version ?? STATE_VERSION);
  const env: Record<string, string> = { ...BASIC_ENV, ...opts.env };
  const runs: ProcessRequest[] = [];
  const ctx: CliContext = {
    cwd: root,
    stdin: async () => '',
    clock,
    publicDir: path.join(root, 'public-src'),
    launcher: { command: 'false', args: [] },
    openUrl: async () => false,
    serve: async () => {},
    sleep: async () => {},
    pid: process.pid,
    host: {
      templateDir: path.join(root, 'host-src'),
      fetch: host.fetch,
      run: async (req) => {
        runs.push(req);
        return { code: 0, stdout: `Deployed\n  ${URL_A}\n`, stderr: '' };
      },
      env: (name) => env[name],
      startDev: async () => {
        throw new Error('このテストはホストを起こさない');
      },
      print: () => {},
      interrupted: async () => {},
      ...opts.host,
    },
  };
  const run = async (args: string[]) => {
    const r = await runCli([...args, '--root', root], ctx);
    return { code: r.code, out: JSON.parse(r.stdout) as Record<string, unknown>, raw: r.stdout };
  };
  return { root, clock, host, env, runs, run };
}

describe('host publish・pull', () => {
  test('publish で写しを置き、ホストの op を pull で受信箱に by つきで取り込み、ack する', async () => {
    const { root, host, run } = await setup();
    const published = await run(['host', 'publish', '--url', `${URL_A}/`]);
    expect(published.out).toMatchObject({ ok: true, url: URL_A, revision: 1, pulled: 0 });
    expect(host.published[0]?.state.threads['S-001']?.issue).toBe('I-001');
    expect(readHostConfig(root)).toMatchObject({ ok: true, value: { url: URL_A, auth: 'basic', pulled: 0 } });

    host.hostOp({ op: 'add_issue', title: 'ホストで足した論点', chapter: null }, 'sato');
    host.hostOp({ op: 'move_thread', thread: 'S-001', issue: 'I-002' }, 'sato');
    const pulled = await run(['host', 'pull']);
    expect(pulled.out).toMatchObject({ ok: true, pulled: 2, skipped: [] });
    expect(host.acked).toBe(2);
    const data = readProject(root, '2026-04-03T00:00:00.000Z');
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.threads['S-001']?.issue).toBe('I-002');
    expect(data.value.state.inbox.map((e) => e.by)).toEqual(['sato', 'sato']);
    // 二度目は何も取り込まない
    expect((await run(['host', 'pull'])).out).toMatchObject({ ok: true, applied: [], pulled: 2 });
  });

  test('publish のあいだにホストで op が増えたら（409 pending）、pull からやり直して写す', async () => {
    const { host, run } = await setup();
    expect((await run(['host', 'publish', '--url', URL_A])).code).toBe(0);
    host.onNextPublish(() => host.hostOp({ op: 'settle_thread', thread: 'S-001', settled: true }, 'sato'));
    const r = await run(['host', 'publish']);
    expect(r.out).toMatchObject({ ok: true, revision: 2, pulled: 1 });
    expect((r.out.applied as unknown[]).length).toBe(1);
    expect(host.published[1]?.through).toBe(1);
    expect(host.published[1]?.state.threads['S-001']?.settled).toBe(true);
  });

  test('状態の版がホストと違えば（409 version）写さず、host deploy での更新を促す', async () => {
    const { host, run } = await setup({ version: STATE_VERSION - 1 });
    const r = await run(['host', 'publish', '--url', URL_A]);
    expect(r.code).toBe(1);
    expect((r.out.errors as string[]).join('\n')).toContain('host deploy');
    expect(host.published).toHaveLength(0);
  });

  test('URL・証明が無い・http の外の URL は、つながずに失敗する。認証の失敗は案内つき（パスワードは出さない）', async () => {
    const noUrl = await setup();
    expect((await noUrl.run(['host', 'pull'])).out.errors).toEqual([expect.stringContaining('--url')]);
    const noCred = await setup({ env: { RONTEN_HOST_PASSWORD: '' } });
    expect((await noCred.run(['host', 'pull', '--url', URL_A])).out.errors).toEqual([
      expect.stringContaining('RONTEN_HOST_PASSWORD'),
    ]);
    expect((await noCred.run(['host', 'pull', '--url', 'http://example.com'])).code).toBe(1);
    const wrong = await setup({ env: { RONTEN_HOST_PASSWORD: 'wrong-pass' } });
    const r = await wrong.run(['host', 'status', '--url', URL_A]);
    expect(r.code).toBe(1);
    expect(r.raw).toContain('RONTEN_HOST_USER');
    expect(r.raw).not.toContain('wrong-pass');
  });

  test('サブコマンドで使わないオプション・知らないサブコマンドはエラー', async () => {
    const { run } = await setup();
    expect((await run(['host', 'pull', '--dry-run'])).out.errors).toEqual([expect.stringContaining('host pull')]);
    expect((await run(['host', 'nope'])).code).toBe(1);
    expect((await run(['host'])).code).toBe(1);
  });
});

describe('host key', () => {
  test('add は秘密を --out のファイル（600）にだけ書き、出力に出さない。既にあるファイルは --force なしでキーを作らない', async () => {
    const { root, run } = await setup();
    const out = path.join(root, 'secret', 'key.txt');
    const r = await run(['host', 'key', 'add', '--name', 'claude', '--out', out, '--url', URL_A]);
    expect(r.out).toMatchObject({ ok: true, out, key: { id: 'K-1', name: 'claude' } });
    expect(r.raw).not.toContain('rtk_SECRET');
    expect(fs.readFileSync(out, 'utf8')).toBe('rtk_SECRET-VALUE-0123456789\n');
    expect(fs.statSync(out).mode & 0o777).toBe(0o600);
    const again = await run(['host', 'key', 'add', '--name', 'claude2', '--out', out]);
    expect(again.code).toBe(1);
    expect((await run(['host', 'key', 'add', '--name', 'x'])).out.errors).toEqual([expect.stringContaining('--out')]);
  });

  test('--scope は既定 read。write で作れる。read・write のほかと、add の外の --scope はキーを作らずエラー', async () => {
    const { root, host, run } = await setup();
    const out = (name: string) => path.join(root, 'secret', `${name}.txt`);
    expect((await run(['host', 'key', 'add', '--name', 'r', '--out', out('r'), '--url', URL_A])).code).toBe(0);
    expect((await run(['host', 'key', 'add', '--name', 'w', '--scope', 'write', '--out', out('w')])).code).toBe(0);
    expect(host.keys.map((k) => [k.name, k.scope])).toEqual([
      ['r', 'read'],
      ['w', 'write'],
    ]);
    const bad = await run(['host', 'key', 'add', '--name', 'x', '--scope', 'admin', '--out', out('x')]);
    expect(bad.out.errors).toEqual([expect.stringContaining('--scope は read か write')]);
    expect((await run(['host', 'key', 'list', '--scope', 'write'])).code).toBe(1);
    expect(host.keys).toHaveLength(2);
  });

  test('期限：--days は今から N 日・--expires は未来の時刻・省くと無期限。list に期限と状態', async () => {
    const { root, host, run } = await setup();
    const out = (name: string) => path.join(root, 'secret', `${name}.txt`);
    const days = await run(['host', 'key', 'add', '--name', 'd', '--days', '30', '--out', out('d'), '--url', URL_A]);
    expect(days.out).toMatchObject({ ok: true, key: { expiresAt: '2026-05-01T09:00:00.000Z' } });
    expect(days.out.unlimited).toBeUndefined();
    const at = await run([
      'host',
      'key',
      'add',
      '--name',
      'e',
      '--expires',
      '2027-03-31T23:59:59+09:00',
      '--out',
      out('e'),
    ]);
    expect(at.out).toMatchObject({ ok: true, key: { expiresAt: '2027-03-31T14:59:59.000Z' } });
    const none = await run(['host', 'key', 'add', '--name', 'n', '--out', out('n')]);
    expect(none.out).toMatchObject({ ok: true, unlimited: true, key: { expiresAt: null } });
    expect(host.keys.map((k) => k.expiresAt)).toEqual(['2026-05-01T09:00:00.000Z', '2027-03-31T14:59:59.000Z', null]);
    host.keys.push({ id: 'K-old', name: 'old', scope: 'read', expiresAt: '2026-03-01T00:00:00.000Z' });
    const listed = await run(['host', 'key', 'list']);
    expect(listed.out).toMatchObject({ ok: true, total: 4 });
    expect((listed.out.keys as { expiresAt: string | null; status: string }[]).map((k) => k.status)).toEqual([
      'active',
      'active',
      'active',
      'expired',
    ]);
  });

  test('期限の誤り（範囲外の --days・形の違う／過去の --expires・両方・add の外）は、キーを作らずエラー', async () => {
    const { root, host, run } = await setup();
    const out = path.join(root, 'secret', 'x.txt');
    const add = (...extra: string[]) =>
      run(['host', 'key', 'add', '--name', 'x', '--out', out, '--url', URL_A, ...extra]);
    for (const bad of ['0', '3651', '1.5', '-1', 'abc'])
      expect((await add('--days', bad)).out.errors).toEqual([expect.stringContaining('--days は 1〜3650 の整数')]);
    expect((await add('--expires', '2027-03-31')).out.errors).toEqual([expect.stringContaining('ISO 8601')]);
    expect((await add('--expires', '2026-03-01T00:00:00Z')).out.errors).toEqual([
      expect.stringContaining('未来の時刻'),
    ]);
    expect((await add('--days', '7', '--expires', '2027-03-31T00:00:00Z')).out.errors).toEqual([
      expect.stringContaining('どちらか 1 つ'),
    ]);
    expect((await run(['host', 'key', 'list', '--days', '7'])).out.errors).toEqual([
      expect.stringContaining('host key add だけ'),
    ]);
    expect((await run(['host', 'status', '--days', '7'])).code).toBe(1);
    expect(host.keys).toHaveLength(0);
    expect(fs.existsSync(out)).toBe(false);
  });

  test('--out の置き場に書けなければ、ホストでキーを作らずにエラー（秘密が失われるキーを残さない）', async () => {
    const { root, host, run } = await setup();
    // 置き場のはずのフォルダが、ふつうのファイル
    writeFile(root, 'blocked', 'フォルダではない');
    const out = path.join(root, 'blocked', 'key.txt');
    const r = await run(['host', 'key', 'add', '--name', 'claude', '--out', out, '--url', URL_A]);
    expect(r.code).toBe(1);
    expect((r.out.errors as string[]).join('\n')).toContain('キーは作っていません');
    expect(host.keys).toHaveLength(0);
    // 書ける置き場なら作れる（--force の上書きも、キーを作れたときだけ中身を書き換える）
    const ok = path.join(root, 'secret', 'key.txt');
    expect((await run(['host', 'key', 'add', '--name', 'claude', '--out', ok])).code).toBe(0);
    expect((await run(['host', 'key', 'add', '--name', 'claude2', '--out', ok, '--force'])).code).toBe(0);
    expect(fs.readFileSync(ok, 'utf8')).toBe('rtk_SECRET-VALUE-0123456789\n');
    expect(fs.statSync(ok).mode & 0o777).toBe(0o600);
    expect(host.keys.map((k) => k.name)).toEqual(['claude', 'claude2']);
  });

  /** 確保したファイル（fd）への書き込みだけを、ディスクがいっぱい（ENOSPC）で失敗させる（パスへの書き込みはそのまま） */
  const failSecretWrites = () => {
    const original = fs.writeFileSync;
    return vi.spyOn(fs, 'writeFileSync').mockImplementation((file, ...rest) => {
      if (typeof file === 'number')
        throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
      original(file, ...rest);
    });
  };

  test('キーを作ったあとに秘密を書けなければ、ホストのキーを消して失敗する（秘密は出力にもファイルにも残らない）', async () => {
    const { root, host, run } = await setup();
    const out = path.join(root, 'secret', 'key.txt');
    const spy = failSecretWrites();
    try {
      const r = await run(['host', 'key', 'add', '--name', 'claude', '--out', out, '--url', URL_A]);
      expect(r.code).toBe(1);
      expect(r.out.errors).toEqual([
        expect.stringContaining('秘密を書けませんでした'),
        expect.stringContaining('ホストのキー K-1 は消しました'),
      ]);
      expect(r.raw).not.toContain('rtk_SECRET');
    } finally {
      spy.mockRestore();
    }
    expect(host.keys).toHaveLength(0);
    expect(fs.existsSync(out)).toBe(false);
  });

  test('秘密を書けず、ホストのキーも消せなければ、host key delete <ID> を促して失敗する', async () => {
    const { root, host, run } = await setup();
    const out = path.join(root, 'secret', 'key.txt');
    host.failDeletes(true);
    const spy = failSecretWrites();
    try {
      const r = await run(['host', 'key', 'add', '--name', 'claude', '--out', out, '--url', URL_A]);
      expect(r.code).toBe(1);
      expect(r.out.errors).toEqual([
        expect.stringContaining('秘密を書けませんでした'),
        expect.stringContaining('host key delete K-1 で消してください'),
      ]);
      expect(r.raw).not.toContain('rtk_SECRET');
    } finally {
      spy.mockRestore();
    }
    expect(host.keys.map((k) => k.id)).toEqual(['K-1']);
    expect(fs.existsSync(out)).toBe(false);
  });
});

describe('host pull の途中で接続先が変わる', () => {
  test('op を取ってくるあいだに .ronten/host.json の接続先が変わったら、何も取り込まず ack もしない', async () => {
    let during: (() => Promise<unknown>) | undefined;
    const s = await setup({
      host: {
        fetch: async (input, init) => {
          if (during !== undefined && String(input).includes('/api/host/ops')) {
            await during();
            during = undefined;
          }
          return s.host.fetch(input, init);
        },
      },
    });
    expect((await s.run(['host', 'publish', '--url', URL_A])).code).toBe(0);
    s.host.hostOp({ op: 'add_issue', title: 'ホストで足した論点', chapter: null }, 'sato');
    during = () => saveHostTarget(s.root, 'https://other.example.workers.dev', 'basic');
    const r = await s.run(['host', 'pull']);
    expect(r.code).toBe(1);
    expect((r.out.errors as string[]).join('\n')).toContain('もう一度やり直してください');
    expect(s.host.acked).toBe(0);
    const data = readProject(s.root, '2026-04-03T00:00:00.000Z');
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(Object.values(data.value.state.issues).map((i) => i.title)).not.toContain('ホストで足した論点');
    expect(readHostConfig(s.root)).toMatchObject({
      ok: true,
      value: { url: 'https://other.example.workers.dev', pulled: 0 },
    });
  });
});

describe('host pull（ホストの MCP の AI の op）', () => {
  test('AI の op は手元の AI の往復になり（受信箱には入らない）、人の op の案内は出さない', async () => {
    const { root, host, run } = await setup();
    expect((await run(['host', 'publish', '--url', URL_A])).code).toBe(0);
    host.aiOp({ ops: [{ op: 'add_issue', title: 'リモートで足した論点', chapter: null }] }, 'リモートの AI');
    const pulled = await run(['host', 'pull']);
    expect(pulled.out).toMatchObject({
      ok: true,
      pulled: 1,
      skipped: [],
      applied: [{ seq: 1, kind: 'ai', by: 'リモートの AI' }],
    });
    expect(pulled.out.next).toBeUndefined();
    expect(host.acked).toBe(1);
    const data = readProject(root, '2026-04-03T00:00:00.000Z');
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(Object.values(data.value.state.issues).map((i) => i.title)).toContain('リモートで足した論点');
    expect(data.value.state.inbox).toEqual([]);
  });
});

describe('host init・deploy', () => {
  function template(root: string): void {
    writeFile(root, 'host-src/worker.js', 'export default {};\n');
    writeFile(
      root,
      'host-src/wrangler.template.jsonc',
      '{\n  // Worker\n  "name": "__WORKER_NAME__",\n  "main": "worker.js"\n}\n',
    );
    writeFile(root, 'public-src/app.html', '<!doctype html>');
    writeFile(root, 'public-src/assets/mermaid.js', '//');
  }

  test('init は .ronten/host/ に作り、2 回目は --force なしで止まる（--force でも wrangler.jsonc は残す）', async () => {
    const { root, run } = await setup();
    template(root);
    const r = await run(['host', 'init', '--name', 'ronten-sample']);
    expect(r.out).toMatchObject({ ok: true, name: 'ronten-sample' });
    const dir = path.join(root, '.ronten', 'host');
    expect(fs.readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8')).toContain('"ronten-sample"');
    expect(fs.existsSync(path.join(dir, 'public', 'assets', 'mermaid.js'))).toBe(true);
    expect((await run(['host', 'init'])).code).toBe(1);
    fs.writeFileSync(path.join(dir, 'wrangler.jsonc'), '{"name": "kept"}');
    expect((await run(['host', 'init', '--force'])).out).toMatchObject({
      ok: true,
      kept: ['wrangler.jsonc', '.gitignore'],
    });
    expect(fs.readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8')).toBe('{"name": "kept"}');
  });

  test('deploy：名簿は標準入力で渡し、出力に出さない。URL を host.json に書く。--dry-run は何も動かさない', async () => {
    const { root, run, runs } = await setup();
    template(root);
    expect((await run(['host', 'init'])).code).toBe(0);
    const users = path.join(tempDir(), 'users.txt');
    fs.writeFileSync(users, 'sato:pass-1234\n');

    const dry = await run(['host', 'deploy', '--users-file', users, '--dry-run']);
    expect(dry.out).toMatchObject({ ok: true, dryRun: true, auth: 'basic' });
    expect(dry.raw).not.toContain('pass-1234');
    expect(runs).toHaveLength(0);

    const r = await run(['host', 'deploy', '--users-file', users]);
    expect(r.out).toMatchObject({ ok: true, url: URL_A, auth: 'basic' });
    expect(r.raw).not.toContain('pass-1234');
    expect(runs.map((x) => x.args.slice(2))).toEqual([['deploy'], ['secret', 'put', 'RONTEN_USERS']]);
    expect(runs[1]?.stdin).toBe('sato:pass-1234\n');
    expect(runs.every((x) => !x.args.join(' ').includes('pass-1234'))).toBe(true);
    expect(readHostConfig(root)).toMatchObject({ ok: true, value: { url: URL_A, auth: 'basic' } });
    const wrangler = fs.readFileSync(path.join(root, '.ronten', 'host', 'wrangler.jsonc'), 'utf8');
    expect(JSON.parse(wrangler)).toMatchObject({ name: expect.any(String), vars: { RONTEN_AUTH: 'basic' } });
  });

  test('deploy：wrangler の失敗の出力から秘密を伏せる。名簿の誤りは動かす前に止める', async () => {
    const { root, run } = await setup({
      host: {
        // デプロイは通り、名簿の登録で、渡した値を出力に混ぜて失敗する
        run: async (req) =>
          req.stdin === undefined
            ? { code: 0, stdout: URL_A, stderr: '' }
            : { code: 1, stdout: '', stderr: `failed with ${req.stdin}` },
      },
    });
    template(root);
    expect((await run(['host', 'init'])).code).toBe(0);
    const users = path.join(tempDir(), 'users.txt');
    fs.writeFileSync(users, 'sato:pass-1234\n');
    const failed = await run(['host', 'deploy', '--users-file', users]);
    expect(failed.code).toBe(1);
    expect(failed.out.done).toEqual(['デプロイする']);
    expect(failed.raw).toContain('***');
    expect(failed.raw).not.toContain('pass-1234');
    fs.writeFileSync(users, 'no-colon\n');
    const bad = await run(['host', 'deploy', '--users-file', users]);
    expect(bad.out.errors).toEqual([expect.stringContaining('1 行目')]);
    expect((await run(['host', 'deploy', '--auth', 'access', '--users-file', users])).out.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('--access-team')]),
    );
  });
});
