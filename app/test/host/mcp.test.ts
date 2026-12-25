// API キー（read・write）と MCP：キーで /mcp に入れ、/api/host/* には入れない。消すと使えない。どの答えも先頭にデータの注意。
// write のキーだけが AI の op を写しに書け（列に kind: ai で積む）、人の決める op はどのキーにも無い。
import { describe, expect, test } from 'vitest';
import { DATA_NOTICE, type HostOpEntry, type View } from '../../src/shared';
import { type Harness, localState, makeHarness, ORIGIN, publishBody } from './harness';

async function withKey(
  expiresAt: string | null = null,
  scope: 'read' | 'write' = 'read',
): Promise<{ h: Harness; secret: string; id: string }> {
  const h = makeHarness();
  await h.call('/api/host/publish', { json: publishBody() });
  const res = await h.call('/api/host/keys', {
    json: { name: '手元の AI', expiresAt, ...(scope === 'write' ? { scope } : {}) },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { ok: true; secret: string; key: { id: string; scope: string; prefix: string } };
  expect(body.secret).toMatch(/^rtk_[A-Za-z0-9_-]{43}$/);
  expect(body.key.scope).toBe(scope);
  expect(body.secret.startsWith(body.key.prefix)).toBe(true);
  return { h, secret: body.secret, id: body.key.id };
}

let rpcId = 0;
const rpc = (h: Harness, secret: string, method: string, params?: unknown) =>
  h.call('/mcp', {
    authorization: `Bearer ${secret}`,
    json: { jsonrpc: '2.0', id: ++rpcId, method, ...(params === undefined ? {} : { params }) },
    csrf: false,
  });

async function tool(h: Harness, secret: string, name: string, args: unknown = {}) {
  const res = await rpc(h, secret, 'tools/call', { name, arguments: args });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0]?.text ?? '';
  expect(text.startsWith(DATA_NOTICE)).toBe(true);
  return { text: text.slice(DATA_NOTICE.length).trim(), isError: body.result.isError === true };
}

describe('API キー', () => {
  test('キーで /mcp に入れる。/api/host/* と画面には入れない。一覧にハッシュ・秘密は出ない', async () => {
    const { h, secret } = await withKey();
    const init = await rpc(h, secret, 'initialize', { protocolVersion: '2025-06-18' });
    expect(await init.json()).toMatchObject({
      result: { protocolVersion: '2025-06-18', serverInfo: { name: 'ronten' } },
    });
    for (const path of ['/api/host/status', '/api/host/keys', '/api/state', '/'])
      expect((await h.call(path, { authorization: `Bearer ${secret}` })).status).toBe(401);
    expect((await h.call('/api/host/publish', { authorization: `Bearer ${secret}`, json: publishBody() })).status).toBe(
      401,
    );
    const list = await (await h.call('/api/host/keys')).json();
    expect(list).toMatchObject({
      keys: [{ name: '手元の AI', scope: 'read', status: 'active', lastUsedAt: expect.any(String) }],
    });
    expect(JSON.stringify(list)).not.toContain(secret);
    expect(JSON.stringify(list)).not.toContain('keyHash');
  });

  test('Basic・Access では /mcp に入れない。消したキー・期限切れのキーは 401', async () => {
    const { h, secret, id } = await withKey();
    expect((await h.call('/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'ping' }, csrf: false })).status).toBe(401);
    expect((await h.call(`/api/host/keys/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await rpc(h, secret, 'ping')).status).toBe(401);
    expect((await h.call(`/api/host/keys/${id}`, { method: 'DELETE' })).status).toBe(404);

    const later = await withKey('2026-04-02T00:00:00.000Z');
    expect((await rpc(later.h, later.secret, 'ping')).status).toBe(200);
    later.h.clock.set('2026-04-02T00:00:01.000Z');
    expect((await rpc(later.h, later.secret, 'ping')).status).toBe(401);
  });

  test('期限は未来だけ。50 個まで', async () => {
    const h = makeHarness();
    expect((await h.call('/api/host/keys', { json: { name: 'x', expiresAt: '2020-01-01T00:00:00Z' } })).status).toBe(
      400,
    );
    for (let i = 0; i < 50; i++) expect((await h.call('/api/host/keys', { json: { name: `k${i}` } })).status).toBe(200);
    expect((await h.call('/api/host/keys', { json: { name: 'k50' } })).status).toBe(400);
  });

  test('他サイトの Origin からの /mcp は 403', async () => {
    const { h, secret } = await withKey();
    const res = await h.call('/mcp', {
      authorization: `Bearer ${secret}`,
      json: { jsonrpc: '2.0', id: 1, method: 'ping' },
      headers: { origin: 'https://evil.test' },
    });
    expect(res.status).toBe(403);
    const same = await h.call('/mcp', {
      authorization: `Bearer ${secret}`,
      json: { jsonrpc: '2.0', id: 1, method: 'ping' },
      headers: { origin: ORIGIN },
      csrf: false,
    });
    expect(same.status).toBe(200);
  });
});

type ToolInfo = { name: string; annotations: { readOnlyHint: boolean }; inputSchema: { properties?: object } };
const toolNames = async (h: Harness, secret: string) =>
  ((await (await rpc(h, secret, 'tools/list')).json()) as { result: { tools: ToolInfo[] } }).result.tools;

const READ_TOOLS = [
  'ronten_digest',
  'ronten_pull',
  'ronten_list_issues',
  'ronten_find',
  'ronten_show',
  'ronten_report',
  'ronten_read_material',
  'ronten_status',
  'ronten_check',
];

describe('MCP のツール（読む）', () => {
  test('read のキーの一覧は読むツールと pull だけ（写しを変えるのは pull だけ）。人の決める op のツールは無い', async () => {
    const { h, secret } = await withKey();
    const tools = await toolNames(h, secret);
    expect(tools.map((t) => t.name)).toEqual(READ_TOOLS);
    expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(['ronten_pull']);
  });

  test('論点の一覧・探す・1 件・要件定義書・資料の本文が答える', async () => {
    const { h, secret } = await withKey();
    const issues = JSON.parse((await tool(h, secret, 'ronten_list_issues')).text) as { id: string; title: string }[];
    expect(issues).toMatchObject([{ id: 'I-001', title: '予約の連絡手段', url: `${ORIGIN}/#/I-001` }]);

    const found = JSON.parse((await tool(h, secret, 'ronten_find', { query: 'メール' })).text) as {
      hits: { id: string; url?: string }[];
    };
    expect(found.hits).toContainEqual(expect.objectContaining({ id: 'M-0001', url: `${ORIGIN}/#/M-0001` }));

    expect((await tool(h, secret, 'ronten_show', { id: 'D-0001' })).text).toContain('予約の連絡はメールで送る');
    expect((await tool(h, secret, 'ronten_report', { audience: 'team' })).text).toContain('予約の連絡手段');
    expect((await tool(h, secret, 'ronten_read_material', { id: 'A-001' })).text).toContain('SMS は次期');

    expect((await tool(h, secret, 'ronten_show', { id: 'S-001' })).text).toContain(`画面で開く：${ORIGIN}/#/S-001`);

    const missing = await tool(h, secret, 'ronten_show', { id: 'I-099' });
    expect(missing.isError).toBe(true);
    const bad = await tool(h, secret, 'ronten_find', {});
    expect(bad.isError).toBe(true);
  });

  test('写しがまだ無ければ、ツールは isError で答える。知らないツール・メソッドは JSON-RPC の error', async () => {
    const h = makeHarness();
    const created = (await (await h.call('/api/host/keys', { json: { name: 'k' } })).json()) as { secret: string };
    const r = await tool(h, created.secret, 'ronten_list_issues');
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining('publish') });
    expect(await (await rpc(h, created.secret, 'tools/call', { name: 'ronten_confirm' })).json()).toMatchObject({
      error: { code: -32602 },
    });
    expect(await (await rpc(h, created.secret, 'resources/list')).json()).toMatchObject({ error: { code: -32601 } });
    const notJson = await h.call('/mcp', {
      authorization: `Bearer ${created.secret}`,
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      csrf: false,
    });
    expect(notJson.status).toBe(400);
  });

  test('digest・status・check は写しを読んで答える', async () => {
    const { h, secret } = await withKey();
    const digest = await tool(h, secret, 'ronten_digest');
    expect(digest.text).toContain('# ronten の要約（digest）');
    expect(digest.text).toContain('予約の連絡手段');
    const status = JSON.parse((await tool(h, secret, 'ronten_status')).text) as Record<string, unknown>;
    expect(status).toMatchObject({
      issues: { open: 1 },
      decisions: { proposed: 1 },
      host: { revision: 1, pending: 0 },
    });
    const check = await tool(h, secret, 'ronten_check');
    expect(check.isError).toBe(false);
    expect(JSON.parse(check.text)).toMatchObject({ ok: true });
  });

  test('pull は写しの受信箱（ホストの画面の人の op）を 1 つの往復にした digest を返し、2 度目は「ありません」', async () => {
    const { h, secret } = await withKey();
    expect((await h.call('/api/op', { json: { op: 'settle_thread', thread: 'S-001', settled: true } })).status).toBe(
      200,
    );
    const first = await tool(h, secret, 'ronten_pull');
    expect(first.text).toContain('（佐藤・ホストで）');
    expect((await tool(h, secret, 'ronten_pull')).text).toContain('人の新しい往復はありません');
    // 写しの受信箱だけを空にする（列は手元が取り込むまで残る）
    const ops = (await (await h.call('/api/host/ops?after=0')).json()) as { ops: HostOpEntry[] };
    expect(ops.ops.map((o) => o.kind)).toEqual(['human']);
  });
});

describe('MCP の ronten_apply（write のキー）', () => {
  const opsOf = async (h: Harness) =>
    ((await (await h.call('/api/host/ops?after=0')).json()) as { ops: HostOpEntry[] }).ops;

  test('read のキーには出さず、呼ぶと isError（何も書かない）', async () => {
    const { h, secret } = await withKey();
    const r = await tool(h, secret, 'ronten_apply', { ops: [{ op: 'add_issue', title: '書けない', chapter: null }] });
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining('--scope write') });
    expect(await opsOf(h)).toEqual([]);
  });

  test('write のキー：AI の op を写しに書き、列に kind: ai・キーの名前・新しくできた ID つきで積む', async () => {
    const { h, secret } = await withKey(null, 'write');
    const tools = await toolNames(h, secret);
    expect(tools.map((t) => t.name)).toEqual([...READ_TOOLS, 'ronten_apply']);
    expect(tools.find((t) => t.name === 'ronten_apply')?.inputSchema.properties).toHaveProperty('ops');
    const input = {
      ops: [
        { op: 'add_issue', ref: 'n', title: '通知の文面', chapter: '予約' },
        { op: 'note', issue: '@n', text: '文面の案を客先に聞く' },
      ],
      message: 'リモートから',
    };
    const r = await tool(h, secret, 'ronten_apply', input);
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({
      changes: expect.arrayContaining([expect.stringContaining('通知の文面')]),
    });
    const state = (await (await h.call('/api/state')).json()) as { issues: { id: string; title: string }[] };
    expect(state.issues.map((i) => i.title)).toContain('通知の文面');
    const ops = await opsOf(h);
    expect(ops).toMatchObject([
      { seq: 1, kind: 'ai', by: '手元の AI', input: { message: 'リモートから' }, created: { issue: ['I-002'] } },
    ]);
    expect((await (await h.call('/api/host/status')).json()) as object).toMatchObject({ pending: 1 });
  });

  test('もとにした AI との会話（写しに入れなかったもの）：画面と show が数を示し、人の op では残り、AI が basis を書き直すと消える', async () => {
    const h = makeHarness();
    // 状態に無い資料の数は受けない
    const bad = await h.call('/api/host/publish', { json: publishBody(0, localState(), { 'A-009': 1 }) });
    expect(bad.status).toBe(400);
    await h.call('/api/host/publish', { json: publishBody(0, localState(), { 'A-001': 2 }) });
    const res = await h.call('/api/host/keys', { json: { name: '手元の AI', expiresAt: null, scope: 'write' } });
    const { secret } = (await res.json()) as { secret: string };
    const countOf = async () =>
      ((await (await h.call('/api/state')).json()) as View).materials.find((m) => m.id === 'A-001')?.conversationBasis;
    expect(await countOf()).toBe(2);
    expect((await tool(h, secret, 'ronten_show', { id: 'A-001' })).text).toContain(
      '- AI との会話 2 件（ホストには出さない）',
    );
    // 人の op（メモ）では残る
    await h.call('/api/op', { json: { op: 'memo', thread: 'S-001', issue: null, text: '確かめる' } });
    expect(await countOf()).toBe(2);
    // 題だけ直しても残る。basis を書き直すと消える（basis は置き換え）
    await tool(h, secret, 'ronten_apply', {
      ops: [{ op: 'update_material', material: 'A-001', title: '見積の条件（改）' }],
    });
    expect(await countOf()).toBe(2);
    const r = await tool(h, secret, 'ronten_apply', {
      ops: [{ op: 'update_material', material: 'A-001', basis: { messages: ['M-0001'] } }],
    });
    expect(r.isError).toBe(false);
    expect(await countOf()).toBe(0);
    expect((await tool(h, secret, 'ronten_show', { id: 'A-001' })).text).not.toContain('AI との会話');
  });

  test('資料のファイルの照合が要る op（path のある取り込み・行・元の資料の path）はエラーで、何も書かない。path の無い取り込み・note の資料は通す', async () => {
    const { h, secret } = await withKey(null, 'write');
    const thread = { key: 'qa:1', channel: 'qa', label: 'No.1', about: '通知' };
    for (const ops of [
      [{ op: 'ingest', thread: { ...thread, path: 'docs/qa.xlsx' }, messages: [{ by: '山田', text: 'メールで' }] }],
      [{ op: 'ingest', thread, messages: [{ by: '山田', text: 'メールで', lines: 3 }] }],
      [{ op: 'add_material', title: '条件', from: { path: 'docs/条件.md' }, text: '# 条件\n' }],
      [{ op: 'update_material', material: 'A-001', from: { path: 'docs/条件.md' } }],
    ]) {
      const r = await tool(h, secret, 'ronten_apply', { ops });
      expect(r).toMatchObject({
        isError: true,
        text: expect.stringContaining('ホストでは資料のファイルを照合できません'),
      });
    }
    expect(await opsOf(h)).toEqual([]);

    const fine = await tool(h, secret, 'ronten_apply', {
      ops: [
        {
          op: 'ingest',
          thread: { ...thread, key: 'mail:1', channel: 'mail' },
          messages: [{ by: '山田', text: 'メールで' }],
        },
        { op: 'add_material', title: '電話の記録', from: { note: '電話で聞いた' }, text: '# 電話\n\nメールで\n' },
      ],
    });
    expect(fine.isError).toBe(false);
    expect((await opsOf(h))[0]?.created).toMatchObject({ thread: ['S-002'], message: ['M-0002'], material: ['A-002'] });
    expect((await tool(h, secret, 'ronten_read_material', { id: 'A-002' })).text).toContain('メールで');
  });

  test('AI は理由つきで削除できる（写しの一覧から外れ、ゴミ箱に by ai で出る）。理由の無い削除は通らない', async () => {
    const { h, secret } = await withKey(null, 'write');
    const bad = await tool(h, secret, 'ronten_apply', { ops: [{ op: 'delete_material', material: 'A-001' }] });
    expect(bad.isError).toBe(true);
    const r = await tool(h, secret, 'ronten_apply', {
      ops: [{ op: 'delete_material', material: 'A-001', reason: '古い見積' }],
    });
    expect(r.isError).toBe(false);
    const view = (await (await h.call('/api/state')).json()) as {
      materials: unknown[];
      trash: { kind: string; id: string; deleted: { by: string; reason: string } }[];
    };
    expect(view.materials).toEqual([]);
    expect(view.trash).toMatchObject([{ kind: 'material', id: 'A-001', deleted: { by: 'ai', reason: '古い見積' } }]);
    expect(await opsOf(h)).toMatchObject([
      { seq: 1, kind: 'ai', input: { ops: [{ op: 'delete_material', reason: '古い見積' }] } },
    ]);
  });

  test('通らない op の列は 1 つも書かない（全部を検査してから書く）', async () => {
    const { h, secret } = await withKey(null, 'write');
    const r = await tool(h, secret, 'ronten_apply', {
      ops: [
        { op: 'add_issue', title: '足すはず', chapter: null },
        { op: 'note', issue: 'I-099', text: '無い論点' },
      ],
    });
    expect(r.isError).toBe(true);
    expect(await opsOf(h)).toEqual([]);
    const state = (await (await h.call('/api/state')).json()) as { issues: { title: string }[] };
    expect(state.issues.map((i) => i.title)).not.toContain('足すはず');
  });
});
