// `host` のコマンド（作り物のホスト・作り物の wrangler。実際のネットワーク・Cloudflare に触らない）。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import type { CliContext, HostEnv, ProcessRequest } from '../../src/cli/context';
import { runCli } from '../../src/cli/run';
import { STATE_VERSION } from '../../src/shared';
import { readHostConfig } from '../../src/store/host';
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
