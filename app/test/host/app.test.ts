// ホスト型の HTTP：写しを置く → 画面の op → 列を読む → ack、409、認証（Basic・Access）、CSRF、画面と資料。
import { describe, expect, test } from 'vitest';
import { STATE_VERSION, type View } from '../../src/shared';
import { AUTH, basic, localState, MATERIAL_TEXT, makeHarness, ORIGIN, publishBody, USER } from './harness';

const CONFIRM = { op: 'confirm_decision', decision: 'D-0001' };

async function published() {
  const h = makeHarness();
  const res = await h.call('/api/host/publish', { json: publishBody() });
  expect(res.status).toBe(200);
  return h;
}

describe('publish → 画面の op → ops → ack', () => {
  test('写しを置くと、画面の形（mode: host・host 欄）が返り、人の op は by つきで列に積まれ、ack で未取り込みが 0 になる', async () => {
    const h = makeHarness();
    expect(await (await h.call('/api/host/status')).json()).toEqual({
      version: STATE_VERSION,
      publishedAt: null,
      revision: 0,
      pending: 0,
    });
    expect((await h.call('/api/state')).status).toBe(404);

    const pub = await h.call('/api/host/publish', { json: publishBody() });
    expect(await pub.json()).toMatchObject({ ok: true, revision: 1 });

    const view = (await (await h.call('/api/state')).json()) as View;
    expect(view.mode).toBe('host');
    expect(view.host).toEqual({ publishedAt: h.clock.now(), user: USER, pending: 0 });
    expect(view.decisions.find((d) => d.id === 'D-0001')?.state).toBe('proposed');

    h.clock.advance(60_000);
    const op = await h.call('/api/op', { json: CONFIRM });
    expect(op.status).toBe(200);
    const applied = (await op.json()) as { ok: true; changes: string[]; view: View };
    expect(applied.view.decisions.find((d) => d.id === 'D-0001')?.state).toBe('active');
    expect(applied.view.host?.pending).toBe(1);

    const add = await h.call('/api/op', { json: { op: 'add_issue', title: '貸出の上限', chapter: null } });
    expect(add.status).toBe(200);

    const ops = (await (await h.call('/api/host/ops?after=0')).json()) as { ops: unknown[] };
    expect(ops.ops).toMatchObject([
      { seq: 1, by: USER, op: CONFIRM, created: { issue: [], decision: [] } },
      { seq: 2, by: USER, op: { op: 'add_issue' }, created: { issue: ['I-002'] } },
    ]);
    expect(((await (await h.call('/api/host/ops?after=1')).json()) as { ops: unknown[] }).ops).toHaveLength(1);
    expect(await (await h.call('/api/host/status')).json()).toMatchObject({ pending: 2, revision: 1 });

    expect(await (await h.call('/api/host/ack', { json: { through: 2 } })).json()).toEqual({ ok: true, pending: 0 });
    expect(((await (await h.call('/api/host/ops?after=0')).json()) as { ops: unknown[] }).ops).toEqual([]);
  });

  test('画面の人の削除・戻す・スレッドを足す op も受け、列に積む（論点の削除で中のスレッドは未分類へ）', async () => {
    const h = await published();
    const del = await h.call('/api/op', { json: { op: 'delete_issue', issue: 'I-001', reason: null } });
    expect(del.status).toBe(200);
    const deleted = ((await del.json()) as { view: View }).view;
    expect(deleted.issues).toEqual([]);
    expect(deleted.threads.map((t) => [t.id, t.issue])).toEqual([['S-001', null]]);
    expect(deleted.trash).toMatchObject([{ kind: 'issue', id: 'I-001', deleted: { by: 'human' }, threads: 1 }]);
    const add = await h.call('/api/op', {
      json: { op: 'add_thread', issue: null, channel: 'meeting', label: '定例', about: '通知の文面', with: [] },
    });
    expect(add.status).toBe(200);
    const restored = await h.call('/api/op', { json: { op: 'restore_issue', issue: 'I-001' } });
    expect(((await restored.json()) as { view: View }).view.threads.map((t) => [t.id, t.issue])).toEqual([
      ['S-001', 'I-001'],
      ['S-002', null],
    ]);
    const ops = (await (await h.call('/api/host/ops?after=0')).json()) as { ops: unknown[] };
    expect(ops.ops).toMatchObject([
      { seq: 1, op: { op: 'delete_issue' } },
      { seq: 2, op: { op: 'add_thread' }, created: { thread: ['S-002'] } },
      { seq: 3, op: { op: 'restore_issue' } },
    ]);
  });

  test('ask_ai は受けない（400。写しも列も変えない）', async () => {
    const h = await published();
    const res = await h.call('/api/op', { json: { op: 'ask_ai', thread: null, issue: 'I-001', text: '要点は？' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, errors: [expect.stringContaining('ask_ai')] });
    expect(await (await h.call('/api/host/status')).json()).toMatchObject({ pending: 0 });
  });

  test('手元で通らない op は 400 で、列に積まない', async () => {
    const h = await published();
    const res = await h.call('/api/op', { json: { op: 'confirm_decision', decision: 'D-0099' } });
    expect(res.status).toBe(400);
    expect(await (await h.call('/api/host/status')).json()).toMatchObject({ pending: 0 });
  });

  test('資料の本文を直すと、本文が写しに入る（GET /api/material）', async () => {
    const h = await published();
    expect(await (await h.call('/api/material/A-001')).json()).toEqual({ ok: true, text: MATERIAL_TEXT });
    await h.call('/api/op', { json: { op: 'edit_material', material: 'A-001', text: '# 直した\n' } });
    expect(await (await h.call('/api/material/A-001')).json()).toEqual({ ok: true, text: '# 直した\n' });
    expect((await h.call('/api/material/A-009')).status).toBe(404);
  });
});

describe('publish の 409', () => {
  test('through より後の op が残っていれば pending。取り込んだ番号を through にすれば通り、列から消える', async () => {
    const h = await published();
    await h.call('/api/op', { json: CONFIRM });
    const conflict = await h.call('/api/host/publish', { json: publishBody(0) });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ ok: false, kind: 'pending' });

    const ok = await h.call('/api/host/publish', { json: publishBody(1) });
    expect(await ok.json()).toMatchObject({ ok: true, revision: 2 });
    expect(await (await h.call('/api/host/status')).json()).toMatchObject({ pending: 0, revision: 2 });
    expect(((await (await h.call('/api/host/ops?after=0')).json()) as { ops: unknown[] }).ops).toEqual([]);
    // 手元の状態（確定していない）に戻る
    const view = (await (await h.call('/api/state')).json()) as View;
    expect(view.decisions.find((d) => d.id === 'D-0001')?.state).toBe('proposed');
  });

  test('状態の版がホストと違えば version（写しは変えない）', async () => {
    const h = makeHarness();
    const res = await h.call('/api/host/publish', { json: { ...publishBody(), version: STATE_VERSION + 1 } });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, kind: 'version' });
    expect(await (await h.call('/api/host/status')).json()).toMatchObject({ revision: 0 });
  });

  test('ホストを作り直しても、次の op の番号は手元の取り込み済みより後', async () => {
    const h = makeHarness();
    await h.call('/api/host/publish', { json: publishBody(7) });
    await h.call('/api/op', { json: CONFIRM });
    expect(await (await h.call('/api/host/ops?after=7')).json()).toMatchObject({ ops: [{ seq: 8 }] });
  });

  test('状態の形が違えば 400。状態に無い資料の本文も 400', async () => {
    const h = makeHarness();
    const broken = await h.call('/api/host/publish', { json: { ...publishBody(), state: { version: STATE_VERSION } } });
    expect(broken.status).toBe(400);
    const extra = await h.call('/api/host/publish', {
      json: { ...publishBody(), materials: { 'A-001': MATERIAL_TEXT, 'A-002': 'x' } },
    });
    expect(extra.status).toBe(400);
  });
});

describe('認証（Basic）', () => {
  test('無い・違う人は 401（WWW-Authenticate）。sha256= の行の人も入れる', async () => {
    const h = await published();
    const none = await h.call('/api/state', { authorization: null });
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain('Basic');
    expect((await h.call('/api/state', { authorization: basic(USER, 'wrong') })).status).toBe(401);
    expect((await h.call('/assets/mermaid-abc.js', { authorization: null })).status).toBe(401);
    const suzuki = await h.call('/api/whoami', { authorization: basic('鈴木', 'suzuki-pass') });
    expect(await suzuki.json()).toEqual({ ok: true, user: '鈴木' });
  });

  test('10 分に 20 回失敗すると、正しくても 429。窓を過ぎれば入れる', async () => {
    const h = await published();
    for (let i = 0; i < 20; i++) await h.call('/api/state', { authorization: basic(USER, `wrong${i}`) });
    expect((await h.call('/api/state')).status).toBe(429);
    // 別の接続元は数えない
    expect((await h.call('/api/state', { ip: '192.0.2.9' })).status).toBe(200);
    h.clock.advance(10 * 60 * 1000 + 1);
    expect((await h.call('/api/state')).status).toBe(200);
  });

  test('名簿が空・方式が違えば、すべて 503', async () => {
    for (const auth of [
      { users: '' },
      { auth: 'ldap', users: `${USER}:x` },
      { auth: 'access', users: 'a@example.com' },
    ]) {
      const h = makeHarness({ auth });
      const res = await h.call('/api/state');
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ ok: false, errors: [expect.stringContaining('RONTEN_')] });
    }
  });
});

describe('CSRF', () => {
  test('POST は X-Requested-With: ronten が要り、Origin があれば自分のオリジンだけ', async () => {
    const h = await published();
    expect((await h.call('/api/op', { json: CONFIRM, csrf: false })).status).toBe(403);
    expect((await h.call('/api/op', { json: CONFIRM, headers: { origin: 'https://evil.test' } })).status).toBe(403);
    expect((await h.call('/api/op', { json: CONFIRM, headers: { origin: ORIGIN } })).status).toBe(200);
  });
});

describe('画面', () => {
  test('GET / は mode: host の起動データと CSP。応答はどれも no-store・nosniff・same-origin', async () => {
    const h = await published();
    const res = await h.call('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    const html = await res.text();
    const boot = JSON.parse(/id="ronten-boot">(.*)<\/script>/.exec(html)?.[1] ?? 'null') as {
      mode: string;
      view: View;
    };
    expect(boot.mode).toBe('host');
    expect(boot.view.host?.user).toBe(USER);
    expect(html).toContain('<title>見本図書館の予約システム</title>');
  });

  test('まだ写しが無ければ 404。重い部品は /assets から', async () => {
    const h = makeHarness();
    expect((await h.call('/')).status).toBe(404);
    const asset = await h.call('/assets/mermaid-abc.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect((await h.call('/assets/..%2Fapp.html')).status).toBe(404);
  });

  test('本文は経路ごとの上限まで読んで 413（長さの宣言が無く、終わらない本文でも）。JSON でなければ 400', async () => {
    const h = await published();
    const endless = (): ReadableStream<Uint8Array> => {
      const chunk = new Uint8Array(64 * 1024).fill(0x20);
      return new ReadableStream({ pull: (controller) => controller.enqueue(chunk) });
    };
    const post = (path: string, body: BodyInit) =>
      h.app.request(`${ORIGIN}${path}`, {
        method: 'POST',
        body,
        duplex: 'half',
        headers: { authorization: AUTH, 'x-requested-with': 'ronten', 'content-type': 'application/json' },
      } as RequestInit);
    const op = await post('/api/op', endless());
    expect(op.status).toBe(413);
    expect(await op.json()).toEqual({ ok: false, errors: ['本文が大きすぎます（1MB まで）'] });
    const ack = await post('/api/host/ack', endless());
    expect(await ack.json()).toEqual({ ok: false, errors: ['本文が大きすぎます（256KB まで）'] });
    expect((await post('/api/host/ack', '{"through":')).status).toBe(400);
    expect((await post('/api/host/ack', '{"through":0}')).status).toBe(200);
  });

  test('手元の状態を publish しても、手元の値（localState）は変わらない', async () => {
    const s = localState();
    const before = structuredClone(s);
    const h = makeHarness();
    await h.call('/api/host/publish', { json: publishBody(0, s) });
    await h.call('/api/op', { json: CONFIRM });
    expect(s).toEqual(before);
  });
});
