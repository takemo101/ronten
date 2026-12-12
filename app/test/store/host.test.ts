// ホストで受けた人の op の取り込み（host pull の store の側）：ID の付け替え・飛ばした op・二重に取り込まない・受信箱の by。
import { describe, expect, test } from 'vitest';
import { applyInputSchema, type HostOpEntry, humanOpSchema, NO_CREATED_IDS, STATE_VERSION } from '../../src/shared';
import { importHostOps, readHostConfig, saveHostTarget } from '../../src/store/host';
import { applyAi, pullHumanRounds, readProject } from '../../src/store/project';
import { fakeHost, seededProject } from '../support/host';

const URL_A = 'https://ronten-sample.example.workers.dev';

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

    const r = await importHostOps(root, host.ops, clock);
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
        op: humanOpSchema.parse({ op: 'say', thread: 'S-009', by: 'P-001', text: '無いスレッドへの発言' }),
        created: { ...NO_CREATED_IDS, message: ['M-0003'] },
      },
      {
        seq: 2,
        at: '2026-04-02T10:01:00.000Z',
        by: 'sato',
        op: humanOpSchema.parse({ op: 'hide_message', message: 'M-0003' }),
        created: NO_CREATED_IDS,
      },
      {
        seq: 3,
        at: '2026-04-02T10:02:00.000Z',
        by: 'tanaka@example.com',
        op: humanOpSchema.parse({ op: 'settle_thread', thread: 'S-001', settled: true }),
        created: NO_CREATED_IDS,
      },
    ];
    const r = await importHostOps(root, entries, clock);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.skipped.map((x) => [x.seq, x.op])).toEqual([
      [1, 'say'],
      [2, 'hide_message'],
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
    expect((await importHostOps(root, host.ops, clock)).ok).toBe(true);
    const again = await importHostOps(root, host.ops, clock);
    if (!again.ok) throw new Error(again.errors.join('\n'));
    expect(again.value).toEqual({ applied: [], skipped: [], pulled: 1 });
    const s = stateOf(root);
    expect(Object.values(s.issues).filter((i) => i.title === 'ホストで足した論点')).toHaveLength(1);
    expect(s.inbox).toHaveLength(1);
  });

  test('AI の pull の digest に「（だれが・ホストで）」が出る。手元の op には出ない', async () => {
    const { root, clock, host } = await published();
    host.hostOp({ op: 'settle_thread', thread: 'S-001', settled: true }, 'sato');
    expect((await importHostOps(root, host.ops, clock)).ok).toBe(true);
    // 受信箱の時刻はホストで受けた時刻（手元の時計はその後）
    clock.set('2026-04-03T09:00:00.000Z');
    const pulled = await pullHumanRounds(root, clock);
    if (!pulled.ok || pulled.value === null) throw new Error('受け取れません');
    expect(pulled.value.digest).toContain('（sato・ホストで）');
    expect(pulled.value.digest.match(/ホストで）/g)).toHaveLength(1);
  });

  test('host.json が無ければ取り込まない', async () => {
    const { root, clock } = await seededProject();
    const r = await importHostOps(root, [], clock);
    expect(r.ok).toBe(false);
  });
});
