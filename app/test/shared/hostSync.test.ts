// ホストと手元の ID の付け替え：ホストで新しくできた ID を、手元で同じ op を適用してできた ID と対にし、後ろの op を付け替える。
import { describe, expect, test } from 'vitest';
import {
  applyHumanOp,
  createdIds,
  HOST_HUMAN_OPS,
  hostOpsSchema,
  humanOpSchema,
  idMap,
  NO_CREATED_IDS,
  remapIds,
} from '../../src/shared';
import { ai, human, humanCtx, seeded, unwrap } from './support';

describe('createdIds', () => {
  test('op で新しくできた ID を、種類ごとに番号の順で', () => {
    const before = seeded();
    const after = unwrap(
      applyHumanOp(before, { op: 'add_issue', title: '貸出の上限', chapter: null }, humanCtx()),
    ).state;
    expect(createdIds(before, after)).toEqual({ ...NO_CREATED_IDS, issue: ['I-002'] });
    expect(createdIds(after, after)).toEqual(NO_CREATED_IDS);
  });
});

describe('idMap と remapIds', () => {
  test('写しでは I-003 になった論点が、手元では I-005 になった：後ろの op の I-003 を I-005 にする', () => {
    const map = idMap({ ...NO_CREATED_IDS, issue: ['I-003'] }, { ...NO_CREATED_IDS, issue: ['I-005'] });
    const op = humanOpSchema.parse({ op: 'move_thread', thread: 'S-001', issue: 'I-003' });
    expect(remapIds(op, map)).toEqual({ op: 'move_thread', thread: 'S-001', issue: 'I-005' });
    // 元の op は変えない
    expect(op).toEqual({ op: 'move_thread', thread: 'S-001', issue: 'I-003' });
  });

  test('配列の中も置き換え、一致しない文字列（文の中の ID）は置き換えない。数が合わない分は対にしない', () => {
    const map = idMap(
      { ...NO_CREATED_IDS, person: ['P-004', 'P-005'], decision: ['D-0002'] },
      { ...NO_CREATED_IDS, person: ['P-007'], decision: ['D-0002'] },
    );
    expect([...map]).toEqual([['P-004', 'P-007']]);
    const op = humanOpSchema.parse({
      op: 'add_decision',
      issue: 'I-001',
      thread: null,
      message: null,
      text: 'P-004 の確認',
      kind: '今回対応',
      agreed: ['P-004', 'P-005'],
    });
    expect(remapIds(op, map)).toMatchObject({ text: 'P-004 の確認', agreed: ['P-007', 'P-005'] });
  });
});

describe('下書きを「送った」にする op の付け替え', () => {
  test('ホストで送った発言の ID は手元の ID に付け替わり、もとの下書きの ID（両方にある）はそのまま', () => {
    // ホストの写しと手元は、同じ下書き M-0002 を持つ。手元では、その前にメモ M-0003 を残していた
    const host = ai(seeded(), [{ op: 'draft', thread: 'S-001', text: 'メールで統一します。' }]);
    const local = human(host, { op: 'memo', thread: 'S-001', issue: null, text: '件名を確かめる' });
    const sent = humanOpSchema.parse({
      op: 'say',
      thread: 'S-001',
      by: 'P-003',
      text: 'メールで統一します。',
      draft: 'M-0002',
    });
    const hostAfter = unwrap(applyHumanOp(host, sent, humanCtx())).state;
    const localAfter = unwrap(applyHumanOp(local, sent, humanCtx())).state;
    const map = idMap(createdIds(host, hostAfter), createdIds(local, localAfter));
    expect([...map]).toEqual([['M-0003', 'M-0004']]);
    expect(localAfter.messages['M-0004']).toMatchObject({ kind: 'said', draft: 'M-0002' });
    // ホストで続けて、送った発言を削除した：手元では M-0004 を削除する。下書きはまた送っていないことになる
    const del = remapIds(humanOpSchema.parse({ op: 'delete_message', message: 'M-0003' }), map);
    expect(del).toEqual({ op: 'delete_message', message: 'M-0004', reason: null });
    const deleted = unwrap(applyHumanOp(localAfter, del, humanCtx())).state;
    expect(deleted.messages['M-0003']).toMatchObject({ kind: 'memo', deleted: null });
    expect(deleted.messages['M-0004']).toMatchObject({ kind: 'said', deleted: { by: 'human' } });
    // 同じ下書きをもう一度送る op の draft は、付け替えない（手元にも同じ下書きがある）
    expect(remapIds(sent, map)).toEqual(sent);
  });
});

describe('列の項目の形（wire）', () => {
  test('kind の無い項目（前の版のホストが積んだ人の op）は human として読む。ai は input（apply の形）を持つ', () => {
    const base = { seq: 1, at: '2026-04-02T10:00:00.000Z', by: 'sato', created: NO_CREATED_IDS };
    const old = hostOpsSchema.parse({
      ops: [{ ...base, op: { op: 'settle_thread', thread: 'S-001', settled: true } }],
    });
    expect(old.ops[0]).toMatchObject({ kind: 'human', op: { op: 'settle_thread' } });
    const ai = hostOpsSchema.parse({
      ops: [{ ...base, kind: 'ai', input: { ops: [{ op: 'add_issue', title: '通知', chapter: null }] } }],
    });
    expect(ai.ops[0]).toMatchObject({ kind: 'ai', input: { ops: [{ op: 'add_issue' }] } });
    // 前の版の名前（隠す・取り下げ）でホストに残った op は、削除の op として読む
    const renamed = hostOpsSchema.parse({
      ops: [
        { ...base, op: { op: 'hide_message', message: 'M-0001' } },
        {
          ...base,
          seq: 2,
          kind: 'ai',
          input: { ops: [{ op: 'withdraw_material', material: 'A-001', reason: '古い' }] },
        },
      ],
    });
    expect(renamed.ops[0]).toMatchObject({
      kind: 'human',
      op: { op: 'delete_message', message: 'M-0001', reason: null },
    });
    expect(renamed.ops[1]).toMatchObject({ kind: 'ai', input: { ops: [{ op: 'delete_material', reason: '古い' }] } });
    // AI の項目に人の op は入らない
    expect(
      hostOpsSchema.safeParse({
        ops: [{ ...base, kind: 'ai', input: { ops: [{ op: 'confirm_decision', decision: 'D-0001' }] } }],
      }).success,
    ).toBe(false);
  });
});

describe('HOST_HUMAN_OPS', () => {
  test('人の op のうち AI との会話（ask_ai・clear_ai・unclear_ai）を除く全部', () => {
    const all = humanOpSchema.options.map((o) => o.shape.op.value);
    const local = ['ask_ai', 'clear_ai', 'unclear_ai'];
    expect([...HOST_HUMAN_OPS].sort()).toEqual(all.filter((op) => !local.includes(op)).sort());
  });
});
