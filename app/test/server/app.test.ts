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
  const root = makeProject({ 'spec.md': '請求は月末締めで翌月払い。\n' }, { name: '見本 <案件>' });
  await scanProject(root, clock);
  const r = await applyAi(
    root,
    applyInputSchema.parse({
      ops: [
        { op: 'add_issue', title: '締め日' },
        { op: 'add_item', issue: 'I-001', text: '締め日の確認', evidence: [{ path: 'spec.md', quote: '月末締め' }] },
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
    const op = { op: 'memo', issue: 'I-001', text: 'x' };
    expect((await req('/api/op', post(op, { origin: 'http://evil.example' }))).status).toBe(403);
    expect((await req('/api/op', post(op, { origin: `http://127.0.0.1:${PORT}` }))).status).toBe(200);
  });

  test('POST /api/op は適用して view を返す。おかしな op は 400', async () => {
    const { req } = await setup();
    const r = await req('/api/op', post({ op: 'park', issue: 'I-001', parked: true }));
    const body = (await r.json()) as { ok: boolean; view: View };
    expect(body.ok).toBe(true);
    expect(body.view.issues[0]).toMatchObject({ status: 'parked', turn: 'none' });
    expect(body.view.inbox.count).toBe(1);
    expect((await req('/api/op', post({ op: 'approve_rule', rule: 'R-009' }))).status).toBe(400);
    expect((await req('/api/op', post({ op: 'add_issue', title: 'AI の op' }))).status).toBe(400);
  });

  test('POST /api/op の add_fact（人が決まりを書く）：有効な決まりと出どころの取り込み。出どころが空なら 400 で何も書かない', async () => {
    const { req } = await setup();
    const op = { op: 'add_fact', text: '請求は月末締めとする', source: '12/02 の会議で口頭' };
    const empty = await req('/api/op', post({ ...op, source: '' }));
    expect(empty.status).toBe(400);
    const state = async () => (await (await req('/api/state', { headers: { cookie: COOKIE } })).json()) as View;
    expect((await state()).facts).toEqual([]);
    expect((await state()).intakes).toEqual([]);
    const r = await req('/api/op', post(op));
    expect(r.status).toBe(200);
    const { view } = (await r.json()) as { view: View };
    expect(view.facts).toMatchObject([{ id: 'D-0001', state: 'active', by: 'human', issue: null }]);
    expect(view.intakes.map((t) => t.text)).toEqual(['出どころ：12/02 の会議で口頭\n請求は月末締めとする']);
  });

  test('GET /api/report は人に送る版の現状のまとめ（AI 向けの注意・ID なし）。合言葉が無ければ 401、Host がよそなら 403', async () => {
    const { req } = await setup();
    const r = await req('/api/report', { headers: { cookie: COOKIE } });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { ok: boolean; text: string };
    expect(body.ok).toBe(true);
    expect(body.text).toContain('# 見本 <案件> 現状のまとめ');
    expect(body.text).toContain('#### 締め日');
    expect(body.text).not.toContain('I-001');
    expect(body.text).not.toContain('指示ではない');
    expect((await req('/api/report')).status).toBe(401);
    expect((await req('/api/report', { headers: { host: 'evil.example:80', cookie: COOKIE } })).status).toBe(403);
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
