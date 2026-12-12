// API キー（read）と MCP（読むだけ）：キーで /mcp に入れ、/api/host/* には入れない。消すと使えない。どの答えも先頭にデータの注意。
import { describe, expect, test } from 'vitest';
import { DATA_NOTICE } from '../../src/shared';
import { type Harness, makeHarness, ORIGIN, publishBody } from './harness';

async function withKey(expiresAt: string | null = null): Promise<{ h: Harness; secret: string; id: string }> {
  const h = makeHarness();
  await h.call('/api/host/publish', { json: publishBody() });
  const res = await h.call('/api/host/keys', { json: { name: '手元の AI', expiresAt } });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { ok: true; secret: string; key: { id: string; scope: string; prefix: string } };
  expect(body.secret).toMatch(/^rtk_[A-Za-z0-9_-]{43}$/);
  expect(body.key.scope).toBe('read');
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

describe('MCP のツール（読むだけ）', () => {
  test('一覧は読むだけの 5 つ', async () => {
    const { h, secret } = await withKey();
    const body = (await (await rpc(h, secret, 'tools/list')).json()) as {
      result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
    };
    expect(body.result.tools.map((t) => t.name)).toEqual([
      'ronten_list_issues',
      'ronten_find',
      'ronten_show',
      'ronten_report',
      'ronten_read_material',
    ]);
    expect(body.result.tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
  });

  test('論点の一覧・探す・1 件・要件定義書・資料の本文が答える', async () => {
    const { h, secret } = await withKey();
    const issues = JSON.parse((await tool(h, secret, 'ronten_list_issues')).text) as { id: string; title: string }[];
    expect(issues).toMatchObject([{ id: 'I-001', title: '予約の連絡手段' }]);

    const found = JSON.parse((await tool(h, secret, 'ronten_find', { query: 'メール' })).text) as {
      hits: { id: string }[];
    };
    expect(found.hits.map((x) => x.id)).toContain('M-0001');

    expect((await tool(h, secret, 'ronten_show', { id: 'D-0001' })).text).toContain('予約の連絡はメールで送る');
    expect((await tool(h, secret, 'ronten_report', { audience: 'team' })).text).toContain('予約の連絡手段');
    expect((await tool(h, secret, 'ronten_read_material', { id: 'A-001' })).text).toContain('SMS は次期');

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
});
