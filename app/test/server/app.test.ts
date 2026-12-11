import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { createApp } from '../../src/server/app';
import { renderPage } from '../../src/server/html';
import { applyInputSchema, type View } from '../../src/shared';
import { clearAiWaiting, markAiWaiting } from '../../src/store/live';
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
  return { root, req };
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
