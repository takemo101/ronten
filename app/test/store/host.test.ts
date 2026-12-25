// ホストで受けた人の op の取り込み（host pull の store の側）：ID の付け替え・飛ばした op・二重に取り込まない・受信箱の by。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  applyInputSchema,
  type HostOpEntry,
  humanOpSchema,
  localTimeZone,
  NO_CREATED_IDS,
  STATE_VERSION,
} from '../../src/shared';
import { hostSnapshot, importHostOps, readHostConfig, saveHostTarget } from '../../src/store/host';
import { applyAi, pullHumanRounds, readProject } from '../../src/store/project';
import { readRounds } from '../../src/store/repository';
import { fakeHost, seededProject } from '../support/host';

const URL_A = 'https://ronten-sample.example.workers.dev';
/** 写しを置いた直後の取り込み（まだ何も取り込んでいない） */
const FROM_START = { url: URL_A, pulled: 0 };

async function published() {
  const p = await seededProject();
  const host = fakeHost(STATE_VERSION);
  const data = readProject(p.root, p.clock.now());
  if (!data.ok) throw new Error(data.errors.join('\n'));
  // 写しを置いた（手元と同じ状態）
  const r = await host.fetch(`${URL_A}/api/host/publish`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from('sato:pass-1234').toString('base64')}`,
      'x-requested-with': 'ronten',
    },
    body: JSON.stringify({
      through: 0,
      version: STATE_VERSION,
      state: data.value.state,
      config: data.value.config,
      materials: {},
    }),
  });
  expect(r.status).toBe(200);
  expect((await saveHostTarget(p.root, URL_A, 'basic')).ok).toBe(true);
  return { ...p, host };
}

const stateOf = (root: string) => {
  const data = readProject(root, '2026-04-03T00:00:00.000Z');
  if (!data.ok) throw new Error(data.errors.join('\n'));
  return data.value.state;
};

describe('importHostOps', () => {
  test('手元で同じ番号が先に使われていたら、ホストで足した論点は手元の新しい ID になり、後ろの op もその ID を指す', async () => {
    const { root, clock, host } = await published();
    // 写しのあとに、手元の AI が I-002 を使った
    const ai = await applyAi(
      root,
      applyInputSchema.parse({ ops: [{ op: 'add_issue', title: '手元で先に足した論点', chapter: null }] }),
      clock,
    );
    expect(ai.ok).toBe(true);
    // ホストでは I-002 を作り、スレッドをそこへ移した
    host.hostOp({ op: 'add_issue', title: 'ホストで足した論点', chapter: null }, 'sato');
    host.hostOp({ op: 'move_thread', thread: 'S-001', issue: 'I-002' }, 'sato');
    expect(host.ops[0]?.created.issue).toEqual(['I-002']);

    const r = await importHostOps(root, FROM_START, host.ops, clock);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value).toMatchObject({ pulled: 2, skipped: [] });
    expect(r.value.applied.map((a) => [a.seq, a.by])).toEqual([
      [1, 'sato'],
      [2, 'sato'],
    ]);
    const s = stateOf(root);
    expect(s.issues['I-002']?.title).toBe('手元で先に足した論点');
    expect(s.issues['I-003']?.title).toBe('ホストで足した論点');
    expect(s.threads['S-001']?.issue).toBe('I-003');
    expect(s.inbox.map((e) => e.by)).toEqual(['sato', 'sato']);
    expect(readHostConfig(root)).toMatchObject({ ok: true, value: { url: URL_A, pulled: 2 } });
  });

  test('手元で通らない op は飛ばして理由を返し、その op で写しにできた ID を指す後ろの op も飛ばす。ほかは取り込む', async () => {
    const { root, clock } = await published();
    const entries: HostOpEntry[] = [
      {
        seq: 1,
        at: '2026-04-02T10:00:00.000Z',
        by: 'sato',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'say', thread: 'S-009', by: 'P-001', text: '無いスレッドへの発言' }),
        created: { ...NO_CREATED_IDS, message: ['M-0003'] },
      },
      {
        seq: 2,
        at: '2026-04-02T10:01:00.000Z',
        by: 'sato',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'delete_message', message: 'M-0003' }),
        created: NO_CREATED_IDS,
      },
      {
        seq: 3,
        at: '2026-04-02T10:02:00.000Z',
        by: 'tanaka@example.com',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'settle_thread', thread: 'S-001', settled: true }),
        created: NO_CREATED_IDS,
      },
    ];
    const r = await importHostOps(root, FROM_START, entries, clock);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.skipped.map((x) => [x.seq, x.op])).toEqual([
      [1, 'say'],
      [2, 'delete_message'],
    ]);
    expect(r.value.skipped[1]?.reason).toContain('M-0003');
    expect(r.value.applied.map((a) => a.seq)).toEqual([3]);
    expect(r.value.pulled).toBe(3);
    const s = stateOf(root);
    expect(s.threads['S-001']?.settled).toBe(true);
    expect(s.inbox.map((e) => e.by)).toEqual(['tanaka@example.com']);
  });

  test('取り込み済み（pulled 以下）の op は二度と適用しない', async () => {
    const { root, clock, host } = await published();
    host.hostOp({ op: 'add_issue', title: 'ホストで足した論点', chapter: null }, 'sato');
    expect((await importHostOps(root, FROM_START, host.ops, clock)).ok).toBe(true);
    const again = await importHostOps(root, { url: URL_A, pulled: 1 }, host.ops, clock);
    if (!again.ok) throw new Error(again.errors.join('\n'));
    expect(again.value).toEqual({ applied: [], skipped: [], pulled: 1 });
    const s = stateOf(root);
    expect(Object.values(s.issues).filter((i) => i.title === 'ホストで足した論点')).toHaveLength(1);
    expect(s.inbox).toHaveLength(1);
  });

  test('AI の pull の digest に「（だれが・ホストで）」が出る。手元の op には出ない', async () => {
    const { root, clock, host } = await published();
    host.hostOp({ op: 'settle_thread', thread: 'S-001', settled: true }, 'sato');
    expect((await importHostOps(root, FROM_START, host.ops, clock)).ok).toBe(true);
    // 受信箱の時刻はホストで受けた時刻（手元の時計はその後）
    clock.set('2026-04-03T09:00:00.000Z');
    const pulled = await pullHumanRounds(root, clock);
    if (!pulled.ok || pulled.value === null) throw new Error('受け取れません');
    expect(pulled.value.digest).toContain('（sato・ホストで）');
    expect(pulled.value.digest.match(/ホストで）/g)).toHaveLength(1);
  });

  test('ホストの MCP の AI の op は、ID を付け替えて手元の AI の往復として適用し、往復の記録にキーの名前を残す（受信箱には入れない）', async () => {
    const { root, clock, host } = await published();
    // 写しのあとに、手元の AI が I-002 を使った
    const local = await applyAi(
      root,
      applyInputSchema.parse({ ops: [{ op: 'add_issue', title: '手元で先に足した論点', chapter: null }] }),
      clock,
    );
    if (!local.ok) throw new Error(local.errors.join('\n'));
    // ホストでは人が I-002 を足し、リモートの AI がそこに note を書いてスレッドを移した
    host.hostOp({ op: 'add_issue', title: 'ホストで足した論点', chapter: null }, 'sato');
    host.aiOp(
      {
        ops: [
          { op: 'note', issue: 'I-002', text: '先に客先へ確かめる' },
          { op: 'update_thread', thread: 'S-001', issue: 'I-002' },
        ],
        message: '朝の見直し',
      },
      'リモートの AI',
    );
    expect(host.ops[1]?.created.message).toEqual(['M-0003']);

    const r = await importHostOps(root, FROM_START, host.ops, clock);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.skipped).toEqual([]);
    expect(r.value.applied.map((a) => [a.seq, a.kind, a.by, a.round])).toEqual([
      [1, 'human', 'sato', undefined],
      [2, 'ai', 'リモートの AI', local.value.round + 1],
    ]);
    const s = stateOf(root);
    expect(s.threads['S-001']?.issue).toBe('I-003');
    expect(Object.values(s.messages).find((m) => m.kind === 'note')).toMatchObject({
      issue: 'I-003',
      text: '先に客先へ確かめる',
      created: '2026-04-02T11:00:00.000Z',
    });
    // 受信箱は人の op だけ
    expect(s.inbox.map((e) => e.by)).toEqual(['sato']);
    const rounds = readRounds(root, local.value.round);
    expect(rounds).toMatchObject({
      ok: true,
      value: [{ by: 'ai', at: '2026-04-02T11:00:00.000Z', message: '（リモートの AI・ホストの MCP で） 朝の見直し' }],
    });
  });

  test('手元で通らない AI の op の列は飛ばし（理由つき）、その列で写しにできた ID を指す後ろの項目も飛ばす', async () => {
    const { root, clock } = await published();
    const entries: HostOpEntry[] = [
      {
        seq: 1,
        at: '2026-04-02T11:00:00.000Z',
        by: 'リモートの AI',
        kind: 'ai',
        input: applyInputSchema.parse({ ops: [{ op: 'note', thread: 'S-009', text: '無いスレッド' }] }),
        created: { ...NO_CREATED_IDS, message: ['M-0003'] },
      },
      {
        seq: 2,
        at: '2026-04-02T11:01:00.000Z',
        by: 'sato',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'memo', thread: null, issue: 'I-001', text: 'M-0003 を見る' }),
        created: { ...NO_CREATED_IDS, message: ['M-0004'] },
      },
      {
        seq: 3,
        at: '2026-04-02T11:02:00.000Z',
        by: 'リモートの AI',
        kind: 'ai',
        input: applyInputSchema.parse({ ops: [{ op: 'delete_message', message: 'M-0003', reason: '古い' }] }),
        created: NO_CREATED_IDS,
      },
    ];
    const r = await importHostOps(root, FROM_START, entries, clock);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.skipped.map((x) => [x.seq, x.kind, x.op])).toEqual([
      [1, 'ai', 'note'],
      [3, 'ai', 'delete_message'],
    ]);
    expect(r.value.skipped[1]?.reason).toContain('M-0003');
    expect(r.value.applied.map((a) => a.seq)).toEqual([2]);
    expect(r.value.pulled).toBe(3);
  });

  test('取ってくるあいだに接続先か取り込み済みの番号が変わっていたら、何も書かずにやり直しを促す', async () => {
    const { root, clock, host } = await published();
    host.hostOp({ op: 'add_issue', title: 'ホストで足した論点', chapter: null }, 'sato');
    // 取ってきたあとに、別のホストへ接続先が書き換わった
    expect((await saveHostTarget(root, 'https://other.example.workers.dev', 'basic')).ok).toBe(true);
    const moved = await importHostOps(root, FROM_START, host.ops, clock);
    expect(moved.ok).toBe(false);
    if (!moved.ok) expect(moved.errors.join('\n')).toContain('もう一度やり直してください');
    expect(Object.values(stateOf(root).issues).map((i) => i.title)).not.toContain('ホストで足した論点');
    expect(readHostConfig(root)).toMatchObject({
      ok: true,
      value: { url: 'https://other.example.workers.dev', pulled: 0 },
    });
    // 同じ接続先でも、別の pull が先に取り込んでいたら（取り込み済みの番号が違う）、二重に書かない
    expect((await saveHostTarget(root, URL_A, 'basic')).ok).toBe(true);
    expect((await importHostOps(root, FROM_START, host.ops, clock)).ok).toBe(true);
    const stale = await importHostOps(root, FROM_START, host.ops, clock);
    expect(stale.ok).toBe(false);
    expect(Object.values(stateOf(root).issues).filter((i) => i.title === 'ホストで足した論点')).toHaveLength(1);
    expect(readHostConfig(root)).toMatchObject({ ok: true, value: { url: URL_A, pulled: 1 } });
  });

  test('本文・題がちょうど ID の字面でも、付け替えず、飛ばした op の ID を指すとみなさない（参照の欄だけを見る）', async () => {
    const { root, clock } = await published();
    const entries: HostOpEntry[] = [
      {
        // 手元で通らず飛ばす：写しの M-0003 は対にならない
        seq: 1,
        at: '2026-04-02T10:00:00.000Z',
        by: 'sato',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'say', thread: 'S-009', by: 'P-001', text: '無いスレッドへの発言' }),
        created: { ...NO_CREATED_IDS, message: ['M-0003'] },
      },
      {
        // 写しでは I-002。手元でも I-002 になる
        seq: 2,
        at: '2026-04-02T10:01:00.000Z',
        by: 'sato',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'add_issue', title: 'M-0003', chapter: null }),
        created: { ...NO_CREATED_IDS, issue: ['I-002'] },
      },
      {
        seq: 3,
        at: '2026-04-02T10:02:00.000Z',
        by: 'sato',
        kind: 'human',
        op: humanOpSchema.parse({ op: 'memo', thread: 'S-001', issue: null, text: 'M-0003' }),
        created: { ...NO_CREATED_IDS, message: ['M-0004'] },
      },
    ];
    const r = await importHostOps(root, FROM_START, entries, clock);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.skipped.map((x) => x.seq)).toEqual([1]);
    expect(r.value.applied.map((a) => a.seq)).toEqual([2, 3]);
    const s = stateOf(root);
    expect(s.issues['I-002']?.title).toBe('M-0003');
    expect(Object.values(s.messages).find((m) => m.kind === 'memo')?.text).toBe('M-0003');
  });

  test('host.json が無ければ取り込まない', async () => {
    const { root, clock } = await seededProject();
    const r = await importHostOps(root, FROM_START, [], clock);
    expect(r.ok).toBe(false);
  });
});

describe('hostSnapshot', () => {
  test('config.json に timezone が無くても、手元で決まった地域を写しに入れる（ホストは UTC で動くため）', async () => {
    const { root, clock } = await seededProject();
    const file = path.join(root, '.ronten', 'config.json');
    const { timezone: _, ...config } = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(file, JSON.stringify(config));
    const snap = hostSnapshot(root, clock.now());
    expect(snap.ok && snap.value.config.timezone).toBe(localTimeZone());
  });
});
