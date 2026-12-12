import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { BODY_LIMIT, createApp } from '../../src/server/app';
import { renderPage } from '../../src/server/html';
import { applyInputSchema, type View } from '../../src/shared';
import { clearAiWaiting, markAiWaiting } from '../../src/store/live';
import { bodyOf } from '../../src/store/materials';
import { applyAi, scanProject } from '../../src/store/project';
import { fixedClock, makeProject, tempDir, writeFile } from '../support/project';

const PORT = 43210;
const TOKEN = 'test-token-0123456789';
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `ronten_t_${PORT}=${TOKEN}`;
const TEMPLATE =
  '<!doctype html><title>__TITLE__</title><script type="application/json" id="ronten-boot">__BOOT_JSON__</script>';

async function setup() {
  const clock = fixedClock();
  const root = makeProject({ 'qa.md': '回答：電話の連絡も残してください。\n' }, { name: '見本 <案件>' });
  await scanProject(root, clock);
  const r = await applyAi(
    root,
    applyInputSchema.parse({
      ops: [
        { op: 'add_person', name: '山本', side: 'client' },
        { op: 'add_issue', title: '予約の連絡' },
        {
          op: 'ingest',
          thread: { key: 'qa:1', issue: 'I-001', channel: 'qa', label: 'No.1', about: '連絡手段', path: 'qa.md' },
          messages: [{ by: '山本', text: '電話の連絡も残してください。' }],
        },
      ],
    }),
    clock,
  );
  if (!r.ok) throw new Error(r.errors.join('\n'));
  const publicDir = tempDir();
  writeFile(publicDir, 'app.html', TEMPLATE);
  const app = createApp({ root, token: TOKEN, port: PORT, publicDir, clock });
  const req = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    app.request(`http://${HOST}${path}`, { ...init, headers: { host: HOST, ...init.headers } });
  return { root, req, publicDir, clock };
}

const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { cookie: COOKIE, 'content-type': 'application/json', ...headers },
});

describe('画面のサーバー', () => {
  test('?t= の合言葉を Cookie に移して / へ 302。以後は Cookie が必須', async () => {
    const { req } = await setup();
    const first = await req(`/?t=${TOKEN}`);
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe('/');
    const cookie = first.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(COOKIE);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect((await req('/?t=wrong')).status).toBe(401);
    expect((await req('/')).status).toBe(401);
    expect((await req('/api/state')).status).toBe(401);
    expect((await req('/api/state', { headers: { cookie: `ronten_t_${PORT}=wrong` } })).status).toBe(401);
    const page = await req('/', { headers: { cookie: COOKIE } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('<title>見本 &lt;案件&gt;</title>');
    expect(html).toContain('"mode":"live"');
    expect(html).not.toContain('__BOOT_JSON__');
  });

  test('Host が自分でなければ 403。POST の Origin がよそなら 403', async () => {
    const { req } = await setup();
    expect((await req('/api/state', { headers: { host: 'evil.example:80', cookie: COOKIE } })).status).toBe(403);
    expect((await req('/api/state', { headers: { host: `localhost:${PORT}`, cookie: COOKIE } })).status).toBe(200);
    const op = { op: 'settle_thread', thread: 'S-001', settled: true };
    expect((await req('/api/op', post(op, { origin: 'http://evil.example' }))).status).toBe(403);
    expect((await req('/api/op', post(op, { origin: `http://127.0.0.1:${PORT}` }))).status).toBe(200);
  });

  test('POST /api/op は適用して view を返す。おかしな op・AI の op・失敗する op は 400 で何も書かない', async () => {
    const { root, req } = await setup();
    const r = await req('/api/op', post({ op: 'settle_thread', thread: 'S-001', settled: true }));
    const body = (await r.json()) as { ok: boolean; view: View };
    expect(body.ok).toBe(true);
    expect(body.view.threads[0]).toMatchObject({ id: 'S-001', state: 'settled' });
    expect(body.view.inbox.count).toBe(1);
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    expect((await req('/api/op', post({ op: 'memo', issue: 'I-001', text: 'x' }))).status).toBe(400);
    expect((await req('/api/op', post({ op: 'brief', text: 'AI の op' }))).status).toBe(400);
    expect((await req('/api/op', post({ op: 'confirm_decision', decision: 'D-0009' }))).status).toBe(400);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
  });

  test('POST /api/op の本文は上限まで読んで 413（長さの宣言が無く、終わらない本文でも）。何も書かない', async () => {
    const { root, req } = await setup();
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const init = {
      method: 'POST',
      body: endless,
      duplex: 'half',
      headers: { cookie: COOKIE, 'content-type': 'application/json' },
    };
    const res = await req('/api/op', init);
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(BODY_LIMIT * 2);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
  });

  test('GET /api/report は無い（案件のまとめは画面が view から組む）', async () => {
    const { req } = await setup();
    expect((await req('/api/report', { headers: { cookie: COOKIE } })).status).toBe(404);
    expect((await req('/api/report')).status).toBe(401);
  });

  test('「AI に送る」は無い（受信箱はエージェントの pull が受け取る）。pull --wait の間だけ ai.live', async () => {
    const { root, req } = await setup();
    expect((await req('/api/send', post({}))).status).toBe(404);
    const state = async () => (await (await req('/api/state', { headers: { cookie: COOKIE } })).json()) as View;
    expect((await state()).ai.live).toBe(false);
    markAiWaiting(root, process.pid);
    expect((await state()).ai.live).toBe(true);
    clearAiWaiting(root, process.pid);
    expect((await state()).ai.live).toBe(false);
  });
});

describe('資料の本文と、画面の重い部品', () => {
  async function withMaterial() {
    const s = await setup();
    const r = await applyAi(
      s.root,
      applyInputSchema.parse({
        ops: [
          { op: 'add_material', title: '連絡の手段', issues: ['I-001'], from: { path: 'qa.md' }, text: '# 連絡\n' },
        ],
      }),
      s.clock,
    );
    if (!r.ok) throw new Error(r.errors.join('\n'));
    return s;
  }

  test('GET /api/material/:id：合言葉が要る。本文を返す。無い ID・形の違う ID・ファイルが無いは 404', async () => {
    const { root, req } = await withMaterial();
    expect((await req('/api/material/A-001')).status).toBe(401);
    const res = await req('/api/material/A-001', { headers: { cookie: COOKIE } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, text: '# 連絡\n' });
    expect((await req('/api/material/A-009', { headers: { cookie: COOKIE } })).status).toBe(404);
    expect((await req('/api/material/__proto__', { headers: { cookie: COOKIE } })).status).toBe(404);
    fs.rmSync(path.join(root, '.ronten', 'materials', 'A-001.md'));
    expect((await req('/api/material/A-001', { headers: { cookie: COOKIE } })).status).toBe(404);
  });

  test('POST /api/op の edit_material は本文のファイルを書き、view に人が直した印', async () => {
    const { root, req, clock } = await withMaterial();
    clock.set('2026-04-01T10:00:00.000Z');
    const res = await req('/api/op', post({ op: 'edit_material', material: 'A-001', text: '# 連絡\n\n電話も\n' }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { view: View };
    expect(body.view.materials[0]).toMatchObject({ id: 'A-001', by: 'human', edited: true, lines: 3 });
    expect(bodyOf(fs.readFileSync(path.join(root, '.ronten', 'materials', 'A-001.md'), 'utf8'))).toBe(
      '# 連絡\n\n電話も\n',
    );
  });

  test('GET /assets/:file：public/assets の中の決まった拡張子だけ（合言葉なしで可。Host の検査は今どおり）', async () => {
    const { req, publicDir } = await setup();
    writeFile(publicDir, 'assets/mermaid-abc123.js', 'export const x = 1;\n');
    writeFile(publicDir, 'assets/KaTeX_Main-Regular.woff2', 'font');
    writeFile(publicDir, 'assets/notes.txt', 'text');
    const js = await req('/assets/mermaid-abc123.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await js.text()).toBe('export const x = 1;\n');
    expect((await req('/assets/KaTeX_Main-Regular.woff2')).headers.get('content-type')).toBe('font/woff2');
    for (const p of [
      '/assets/notes.txt',
      '/assets/missing.js',
      '/assets/..%2Fapp.html',
      '/assets/../app.html',
      '/assets/sub/x.js',
      '/assets/',
    ])
      expect((await req(p)).status, p).toBe(404);
    expect((await req('/assets/mermaid-abc123.js', { headers: { host: 'evil.example:80' } })).status).toBe(403);
  });
});

describe('雛形の置き換え', () => {
  test('JSON の中の $& や </script> を壊さない', () => {
    const view = { project: "$& と $' と </script>" } as unknown as View;
    const html = renderPage(TEMPLATE, '$&', { mode: 'static', view });
    expect(html).toContain('<title>$&amp;</title>');
    const json = html.slice(html.indexOf('ronten-boot">') + 'ronten-boot">'.length, html.lastIndexOf('</script>'));
    expect(JSON.parse(json)).toEqual({ mode: 'static', view: { project: "$& と $' と </script>" } });
    expect(json).not.toContain('</script>');
  });
});
