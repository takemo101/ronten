// 論点のボードの列（web/board.ts）：列は状態から導く。結論の案はいつも結論の案の列、ほかのあなたの番は段階によらず左端、見直しは確定の列、保留は案・確定ならその列。
import { describe, expect, it } from 'vitest';
import type { View, ViewIssue } from '../../src/shared/model';
import { boardLanes, columnOf, isLate } from '../../src/web/board';
import { NO_ROOM_FILTER } from '../../src/web/rooms';
import sample from '../fixtures/view-sample.json';

const view = sample as unknown as View;
const issue = (id: string): ViewIssue => {
  const found = view.issues.find((i) => i.id === id);
  if (!found) throw new Error(id);
  return found;
};
const lanes = (v: View, query = '') =>
  boardLanes(v, query, NO_ROOM_FILTER).map((l) => [l.column, l.issues.map((i) => i.id)]);

describe('boardLanes', () => {
  it('あなたの番 → AI の番 → 返事待ち → 結論の案 → 確定 → 保留。結論の案（あなたの番）は結論の案の列、見直し（AI の番）は確定の列、まだの保留は保留の列', () => {
    expect(lanes(view)).toEqual([
      ['you', ['I-002']],
      ['ai', ['I-008', 'I-003']],
      ['them', ['I-005']],
      ['proposed', ['I-001']],
      ['settled', ['I-006', 'I-004']],
      ['parked', ['I-007']],
    ]);
  });

  it('保留の列は、まだの保留の論点があるときだけ。ほかの列は空でも出す', () => {
    const none = { ...view, issues: view.issues.filter((i) => i.id !== 'I-007') };
    expect(lanes(none).map(([c]) => c)).toEqual(['you', 'ai', 'them', 'proposed', 'settled']);
  });

  it('一覧と同じく文字で探した論点だけ', () => {
    expect(lanes(view, '領収書')).toEqual([
      ['you', []],
      ['ai', []],
      ['them', []],
      ['proposed', []],
      ['settled', ['I-004']],
      ['parked', ['I-007']],
    ]);
  });
});

describe('columnOf', () => {
  it('結論の案は、だれの番（あなた・AI・保留）によらず「結論の案」の列。保留の確定は確定の列のまま', () => {
    expect(columnOf(issue('I-001'))).toBe('proposed');
    expect(columnOf({ ...issue('I-001'), turn: 'ai' })).toBe('proposed');
    expect(columnOf({ ...issue('I-001'), turn: 'none', status: 'parked' })).toBe('proposed');
    expect(columnOf({ ...issue('I-004'), status: 'parked' })).toBe('settled');
  });

  it('見直しでも、人が決める食い違いがある（あなたの番）なら、あなたの番の列', () => {
    expect(columnOf({ ...issue('I-006'), turn: 'you' })).toBe('you');
  });
});

describe('isLate', () => {
  it('期限の日より後で、確定していない論点だけ。日付の形でない期限は問わない', () => {
    expect(isLate(issue('I-001'), '2026-12-10')).toBe(false);
    expect(isLate(issue('I-001'), '2026-12-11')).toBe(true);
    expect(isLate({ ...issue('I-004'), due: '2026-12-01' }, '2026-12-11')).toBe(false);
    expect(isLate(issue('I-005'), '2026-12-11')).toBe(false);
  });
});
