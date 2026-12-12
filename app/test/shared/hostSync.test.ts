// ホストと手元の ID の付け替え：ホストで新しくできた ID を、手元で同じ op を適用してできた ID と対にし、後ろの op を付け替える。
import { describe, expect, test } from 'vitest';
import {
  applyHumanOp,
  createdIds,
  HOST_HUMAN_OPS,
  humanOpSchema,
  idMap,
  NO_CREATED_IDS,
  remapIds,
} from '../../src/shared';
import { humanCtx, seeded, unwrap } from './support';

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

describe('HOST_HUMAN_OPS', () => {
  test('人の op のうち ask_ai を除く全部', () => {
    const all = humanOpSchema.options.map((o) => o.shape.op.value);
    expect([...HOST_HUMAN_OPS].sort()).toEqual(all.filter((op) => op !== 'ask_ai').sort());
  });
});
