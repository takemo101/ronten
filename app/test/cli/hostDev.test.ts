// 実際の HTTP で通す：手元で動かしたホスト（host dev と同じ startHostDev）に、CLI で写し、画面の op（POST /api/op）を受け、
// host pull で手元の受信箱に by つきで入る。証明は環境変数、API キーの秘密はファイルにだけ。
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { CliContext } from '../../src/cli/context';
import { runCli } from '../../src/cli/run';
import { startHostDev } from '../../src/server/hostDev';
import { readProject } from '../../src/store/project';
import { BASIC_ENV, seededProject } from '../support/host';
import { tempDir, writeFile } from '../support/project';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const BASIC = `Basic ${Buffer.from('sato:pass-1234').toString('base64')}`;

test('init → publish → 画面の op（HTTP）→ pull で、手元の受信箱に by つきで入る', async () => {
  const { root, clock } = await seededProject();
  const publicDir = tempDir();
  writeFile(publicDir, 'app.html', '<!doctype html><title>ronten</title>');
  const server = await startHostDev({ dir: tempDir(), port: 0, publicDir, users: 'sato:pass-1234\n' });
  closers.push(() => server.close());

  writeFile(root, 'host-src/worker.js', 'export default {};\n');
  writeFile(root, 'host-src/wrangler.template.jsonc', '{ "name": "__WORKER_NAME__", "main": "worker.js" }\n');
  const ctx: CliContext = {
    cwd: root,
    stdin: async () => '',
    clock,
    publicDir,
    launcher: { command: 'false', args: [] },
    openUrl: async () => false,
    serve: async () => {},
    sleep: async () => {},
    pid: process.pid,
    host: {
      templateDir: path.join(root, 'host-src'),
      fetch: globalThis.fetch,
      run: async () => ({ code: 127, stdout: '', stderr: '' }),
      env: (name) => BASIC_ENV[name],
      startDev: startHostDev,
      print: () => {},
      interrupted: async () => {},
    },
  };
  const run = async (args: string[]) => {
    const r = await runCli([...args, '--root', root], ctx);
    return { code: r.code, out: JSON.parse(r.stdout) as Record<string, unknown>, raw: r.stdout };
  };

  expect((await run(['host', 'init'])).out).toMatchObject({ ok: true });
  expect((await run(['host', 'publish', '--url', server.url])).out).toMatchObject({ ok: true, revision: 1 });

  // 画面で：論点を足し、スレッドをそこへ移す（ホストの写しの ID で）
  const post = (op: unknown) =>
    fetch(`${server.url}/api/op`, {
      method: 'POST',
      headers: { authorization: BASIC, 'x-requested-with': 'ronten', 'content-type': 'application/json' },
      body: JSON.stringify(op),
    });
  expect((await post({ op: 'add_issue', title: 'ホストで足した論点', chapter: null })).status).toBe(200);
  expect((await post({ op: 'move_thread', thread: 'S-001', issue: 'I-002' })).status).toBe(200);
  // AI の op はホストで受けない
  const ask = await post({ op: 'ask_ai', thread: null, issue: 'I-001', text: '教えて' });
  expect(ask.status).toBe(400);

  expect((await run(['host', 'status'])).out).toMatchObject({ ok: true, host: { pending: 2, revision: 1 } });
  const pulled = await run(['host', 'pull']);
  expect(pulled.out).toMatchObject({ ok: true, pulled: 2, skipped: [] });
  const data = readProject(root, clock.now());
  if (!data.ok) throw new Error(data.errors.join('\n'));
  expect(data.value.state.issues['I-002']?.title).toBe('ホストで足した論点');
  expect(data.value.state.threads['S-001']?.issue).toBe('I-002');
  expect(data.value.state.inbox.map((e) => e.by)).toEqual(['sato', 'sato']);
  expect((await run(['host', 'status'])).out).toMatchObject({ ok: true, pulled: 2, host: { pending: 0 } });

  // もう一度写せる（取り込み済み）。API キーの秘密はファイルにだけ
  expect((await run(['host', 'publish'])).out).toMatchObject({ ok: true, revision: 2 });
  const out = path.join(tempDir(), 'key.txt');
  const added = await run(['host', 'key', 'add', '--name', 'claude', '--out', out]);
  expect(added.out).toMatchObject({ ok: true, out });
  const secret = fs.readFileSync(out, 'utf8').trim();
  expect(secret.startsWith('rtk_')).toBe(true);
  expect(added.raw).not.toContain(secret);
  const listed = await run(['host', 'key', 'list']);
  expect(listed.out).toMatchObject({ ok: true, total: 1 });
  const made = added.out.key;
  const id = made !== null && typeof made === 'object' && 'id' in made ? String(made.id) : '';
  expect(id).not.toBe('');
  expect((await run(['host', 'key', 'delete', id])).out).toMatchObject({ ok: true, id });
  expect((await run(['host', 'key', 'list'])).out).toMatchObject({ ok: true, total: 0 });
});
