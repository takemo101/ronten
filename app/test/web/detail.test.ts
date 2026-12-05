// 論点の「詳しく」とルームの頭に使う、純粋な関数（web/idText.ts の withoutSelf・web/rooms.ts の nextStep・logRounds）。
import { describe, expect, it } from 'vitest';
import type { ViewIssue } from '../../src/shared/model';
import { idParts, withoutSelf } from '../../src/web/idText';
import { logRounds, nextStep, stageText } from '../../src/web/rooms';
import { sampleView } from './support';

const issue = (id: string): ViewIssue => {
  const found = sampleView('static').issues.find((i) => i.id === id);
  if (!found) throw new Error(`見本に ${id} が無い`);
  return found;
};

describe('withoutSelf', () => {
  it('頭の自分の ID と題を外し、残りの頭の「の」「に」も外す。「を」は「論点を」', () => {
    expect(withoutSelf('I-002', 'I-002「予約の連絡の手段」の結論を確定した：「メールで送る」')).toBe(
      '結論を確定した：「メールで送る」',
    );
    expect(withoutSelf('I-002', 'I-002「予約の連絡の手段」に決まりの候補 D-0009 を出した')).toBe(
      '決まりの候補 D-0009 を出した',
    );
    expect(withoutSelf('I-002', 'I-002「予約の連絡の手段」を足した')).toBe('論点を足した');
  });

  it('ほかの論点・頭にない自分・ID が続くものは、そのまま', () => {
    expect(withoutSelf('I-002', 'I-006「経費の上限額」→ I-002「交通費」に食い違いを付けた')).toBe(
      'I-006「経費の上限額」→ I-002「交通費」に食い違いを付けた',
    );
    expect(withoutSelf('I-002', '決まりの候補 2 件を承認した（D-0009・D-0010）')).toBe(
      '決まりの候補 2 件を承認した（D-0009・D-0010）',
    );
    expect(withoutSelf('I-002', 'I-0021「別の論点」を足した')).toBe('I-0021「別の論点」を足した');
  });
});

describe('nextStep・stageText', () => {
  it('やることなしの論点（確定・保留）は、次の一手を出さない（段階の言い直しなので）', () => {
    expect(nextStep(issue('I-004'))).toBeNull();
    expect(stageText(issue('I-004'))).toBe('確定');
    expect(nextStep(issue('I-007'))).toBeNull();
    expect(stageText(issue('I-007'))).toBe('結論待ち・保留');
    expect(nextStep(issue('I-001'))).toBe('結論の案を確かめる');
  });
});

describe('logRounds', () => {
  it('新しい count 件を、新しい順の往復ごとにまとめる（往復の中は起きた順・自分の題は外す）', () => {
    const base = issue('I-004');
    const log = [
      { at: '2026-12-01T01:00:00.000Z', by: 'ai' as const, text: 'I-004「領収書の電子保存」を足した', round: 1 },
      {
        at: '2026-12-02T01:00:00.000Z',
        by: 'ai' as const,
        text: 'I-004「領収書の電子保存」の結論の案を出した',
        round: 2,
      },
      {
        at: '2026-12-02T01:00:01.000Z',
        by: 'ai' as const,
        text: 'I-004「領収書の電子保存」に札「stale」を付けた',
        round: 2,
      },
      {
        at: '2026-12-03T01:00:00.000Z',
        by: 'human' as const,
        text: 'I-004「領収書の電子保存」の結論を確定した',
        round: 3,
      },
    ];
    expect(logRounds({ ...base, log }, 3).map((r) => [r.round, r.by, r.at, r.texts])).toEqual([
      [3, 'human', '2026-12-03T01:00:00.000Z', ['結論を確定した']],
      [2, 'ai', '2026-12-02T01:00:01.000Z', ['結論の案を出した', '札「stale」を付けた']],
    ]);
  });
});

describe('取り込みへの参照（intake:T-…）', () => {
  const view = sampleView('static');
  it('文への返事は、取り込みの題と、その返事のある論点のリンクにする', () => {
    expect(idParts(view, '返事（intake:T-0005）による。')).toEqual([
      { kind: 'text', text: '返事（取り込み「ベンダからのメール（日当）」（' },
      { kind: 'id', id: 'I-008', title: '出張の日当' },
      { kind: 'text', text: '））による。' },
    ]);
  });
  it('行き先が無ければ文字のまま', () => {
    expect(idParts(view, 'intake:T-0999 を見た')).toEqual([{ kind: 'text', text: 'intake:T-0999 を見た' }]);
  });
});
