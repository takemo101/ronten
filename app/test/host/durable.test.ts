// Worker → Durable Object（1 つの書き手）と、ctx.storage への保存：大きい状態・資料の本文は 1MB ごとの塊に分けて置き、そのまま戻る。
import { describe, expect, test } from 'vitest';
import { RontenHostDurableObject } from '../../src/host/durable-object';
import { CHUNK_CHARS, chunksOf, DurableHostStore, type DurableStorageLike } from '../../src/host/durable-store';
import worker from '../../src/host/worker';
import { EMPTY_HOST_META, HostStoreCorrupt, STATE_VERSION, type View } from '../../src/shared';
import { NOW, testConfig } from '../shared/support';
import { AUTH, localState, makeHarness, ORIGIN, publishBody, TEMPLATE, USER, USERS } from './harness';

/** 1 つの値の上限（SQLite バックエンドの Durable Object と同じ 2MB）。文字は UTF-16 で数える */
const VALUE_LIMIT = 2 * 1024 * 1024;
const sizeOf = (v: unknown): number => (typeof v === 'string' ? v.length * 2 : JSON.stringify(v).length * 2);

/** ctx.storage の偽物（書くときに構造化複製する。上限を超える値は投げる） */
class FakeStorage implements DurableStorageLike {
  readonly data = new Map<string, unknown>();
  async get(key: string): Promise<unknown> {
    return structuredClone(this.data.get(key));
  }
  async list(options: { prefix: string }): Promise<Map<string, unknown>> {
    return new Map([...this.data].filter(([k]) => k.startsWith(options.prefix)).sort(([a], [b]) => a.localeCompare(b)));
  }
  async put(entries: Record<string, unknown>): Promise<void> {
    if (Object.keys(entries).length > 128) throw new Error('1 回の put は 128 個まで');
    for (const [k, v] of Object.entries(entries)) {
      if (sizeOf(v) > VALUE_LIMIT) throw new Error(`${k} の値が 2MB を超えます`);
      this.data.set(k, structuredClone(v));
    }
  }
  async delete(keys: string[]): Promise<number> {
    if (keys.length > 128) throw new Error('1 回の delete は 128 個まで');
    return keys.filter((k) => this.data.delete(k)).length;
  }
  keys(prefix: string): string[] {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

const big = (n: number): string => '予約の連絡😀'.repeat(Math.ceil(n / 7)).slice(0, n);

describe('chunksOf', () => {
  test('つなげれば元どおり。サロゲートの対の間では切らない', () => {
    const text = `${'a'.repeat(CHUNK_CHARS - 1)}😀${'b'.repeat(10)}`;
    const parts = chunksOf(text);
    expect(parts.join('')).toBe(text);
    expect(parts[0]?.length).toBe(CHUNK_CHARS - 1);
    expect(chunksOf('')).toEqual([]);
  });
});

describe('DurableHostStore', () => {
  test('大きい状態と資料の本文は塊に分かれて置かれ、そのまま戻る。小さくすれば古い塊は消える', async () => {
    const storage = new FakeStorage();
    const store = new DurableHostStore(storage);
    const state = { ...localState(), overview: { text: big(1_500_000), at: NOW, round: 1 } };
    const body = { text: big(1_300_000), hash: 'h1', lines: 1 };
    await store.commit({
      meta: { ...EMPTY_HOST_META, revision: 1, publishedAt: NOW },
      copy: { state, config: testConfig(), conversationBasis: {} },
      materials: { replace: true, set: new Map([['A-001', body]]) },
    });
    expect(storage.keys('copy:').length).toBeGreaterThan(1);
    expect(storage.keys('matc:A-001:').length).toBe(3);
    expect(await store.readCopy()).toEqual({ state, config: testConfig(), conversationBasis: {} });
    expect(await store.readMaterial('A-001')).toEqual(body);
    expect([...(await store.readMaterials()).keys()]).toEqual(['A-001']);

    await store.commit({
      meta: { ...EMPTY_HOST_META, revision: 2, publishedAt: NOW },
      copy: { state: localState(), config: testConfig(), conversationBasis: {} },
      materials: { replace: false, set: new Map([['A-001', { text: '短い', hash: 'h2', lines: 1 }]]) },
    });
    expect(storage.keys('copy:')).toEqual(['copy:0']);
    expect(storage.keys('matc:A-001:')).toEqual(['matc:A-001:0']);
    expect(await store.readMaterial('A-001')).toEqual({ text: '短い', hash: 'h2', lines: 1 });

    await store.commit({ meta: EMPTY_HOST_META, materials: { replace: true, set: new Map() } });
    expect(storage.keys('mat')).toEqual([]);
  });
});

/** Worker の env の偽物：ASSETS と、名前ごとに 1 つの Durable Object（同じ保存を使い直せる＝退避からの再開） */
function fakeEnv(users = USERS) {
  const storage = new FakeStorage();
  let instance: RontenHostDurableObject | undefined;
  const env = {
    RONTEN_USERS: users,
    ASSETS: {
      async fetch(req: Request) {
        const path = new URL(req.url).pathname;
        return path === '/app.html' ? new Response(TEMPLATE) : new Response('見つかりません', { status: 404 });
      },
    },
    HOST: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        expect(id).toBe('ronten');
        return {
          fetch: (req: Request) => {
            instance ??= new RontenHostDurableObject({ storage }, env);
            return instance.fetch(req);
          },
        };
      },
    },
  };
  return {
    env,
    storage,
    evict: () => {
      instance = undefined;
    },
  };
}

const request = (path: string, json?: unknown): Request =>
  new Request(`${ORIGIN}${path}`, {
    method: json === undefined ? 'GET' : 'POST',
    headers: {
      authorization: AUTH,
      ...(json === undefined ? {} : { 'content-type': 'application/json', 'x-requested-with': 'ronten' }),
    },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

describe('Worker → Durable Object', () => {
  test('publish → op → 退避して作り直しても、塊から写しと列が戻る', async () => {
    const { env, storage, evict } = fakeEnv();
    const state = { ...localState(), overview: { text: big(1_200_000), at: NOW, round: 1 } };
    const pub = await worker.fetch(request('/api/host/publish', { ...publishBody(0, state) }), env);
    expect(pub.status).toBe(200);
    expect(storage.keys('copy:').length).toBeGreaterThan(1);
    expect((await worker.fetch(request('/api/op', { op: 'confirm_decision', decision: 'D-0001' }), env)).status).toBe(
      200,
    );
    evict();
    const view = (await (await worker.fetch(request('/api/state'), env)).json()) as View;
    expect(view.host).toMatchObject({ user: USER, pending: 1 });
    expect(view.decisions.find((d) => d.id === 'D-0001')?.state).toBe('active');
    const ops = (await (await worker.fetch(request('/api/host/ops?after=0'), env)).json()) as { ops: unknown[] };
    expect(ops.ops).toMatchObject([{ seq: 1, by: USER }]);
    const page = await worker.fetch(request('/'), env);
    expect(page.status).toBe(200);
  });

  test('HOST が無ければ 503。名簿が無ければ 503', async () => {
    const { env } = fakeEnv();
    expect((await worker.fetch(request('/api/state'), { ...env, HOST: undefined })).status).toBe(503);
    expect((await worker.fetch(request('/api/state'), fakeEnv('').env)).status).toBe(503);
  });
});

describe('DurableHostStore：保存した値は読むときに parse する', () => {
  const created = { person: [], issue: [], thread: [], message: [], decision: [], material: [] };

  test('前の版で積んだ op（kind の無い人の op・前の op の名前）は今の形で読み、版の違う写しは version で止まる', async () => {
    const storage = new FakeStorage();
    storage.data.set('meta', { publishedAt: NOW, revision: 1, seq: 1, acked: 0 });
    storage.data.set('op:000000000000001', {
      seq: 1,
      at: NOW,
      by: USER,
      created,
      op: { op: 'hide_message', message: 'M-0001' },
    });
    storage.data.set('copy', { chunks: 1 });
    storage.data.set('copy:0', JSON.stringify({ state: { version: STATE_VERSION - 1 }, config: {} }));
    const store = new DurableHostStore(storage);
    expect(await store.readOps(0)).toMatchObject([
      { seq: 1, kind: 'human', op: { op: 'delete_message', message: 'M-0001', reason: null } },
    ]);
    expect(await store.readCopy()).toEqual({ staleVersion: STATE_VERSION - 1 });
    const res = await makeHarness({ store }).call('/api/state');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, kind: 'version' });
  });

  test('壊れた meta・op・キー・写しは、使う所でなく読んだ所で HostStoreCorrupt（どこが壊れているかを書く）', async () => {
    const storage = new FakeStorage();
    const store = new DurableHostStore(storage);
    storage.data.set('meta', { publishedAt: null, revision: '1', seq: 0, acked: 0 });
    await expect(store.readMeta()).rejects.toThrow(HostStoreCorrupt);
    await expect(store.readMeta()).rejects.toThrow(/meta の revision/);
    expect((await makeHarness({ store }).call('/api/host/status')).status).toBe(500);

    storage.data.set('op:000000000000002', { seq: 2, at: NOW });
    await expect(store.readOps(0)).rejects.toThrow(/ホストの保存が壊れています：op:000000000000002/);

    storage.data.set('key:K-1', { id: 'K-1', name: 'AI', scope: 'admin' });
    await expect(store.listKeys()).rejects.toThrow(/key:K-1 の/);

    storage.data.set('copy', { chunks: 1 });
    storage.data.set('copy:0', JSON.stringify({ state: { version: STATE_VERSION }, config: testConfig() }));
    await expect(store.readCopy()).rejects.toThrow(/copy の state/);
    storage.data.set('copy:0', '{"state":');
    await expect(store.readCopy()).rejects.toThrow(/copy が JSON として読めません/);
  });
});
