// 論点のルームの頭と、やり取りの履歴の変化の記録に使う、純粋な関数（web/idText.ts の withoutSelf・idParts・web/rooms.ts の nextStep・logRounds）。
import { describe, expect, it } from 'vitest';
import { clip } from '../../src/shared/labels';
import type { ViewIssue } from '../../src/shared/model';
import { idParts, titledText, withoutSelf } from '../../src/web/idText';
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
  it('やることなしの論点（確定・保留）は、次の一手を出さない（結論の進み具合の言い直しなので）。段階の名前は出さない', () => {
    const view = sampleView('static');
    expect(nextStep(view, issue('I-004'))).toBeNull();
    expect(stageText(issue('I-004'))).toBe('確定');
    expect(nextStep(view, issue('I-007'))).toBeNull();
    expect(stageText(issue('I-007'))).toBe('保留');
    expect(nextStep(view, issue('I-001'))).toBe('結論の案を確かめる');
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

  it('AI のメッセージ（「メッセージ：…」）は重ねない（やり取りの履歴に吹き出しで出る）', () => {
    const base = issue('I-004');
    const log = [
      { at: '2026-12-01T01:00:00.000Z', by: 'ai' as const, text: 'メッセージ：「締め日を確かめて」', round: 1 },
      {
        at: '2026-12-01T01:00:01.000Z',
        by: 'ai' as const,
        text: 'I-004「領収書の電子保存」の結論の案を出した',
        round: 1,
      },
    ];
    expect(logRounds({ ...base, log }, 8).map((r) => r.texts)).toEqual([['結論の案を出した']]);
  });
});

describe('文の中の ID は、人が読む言い方にする（ID は画面の文に出さない）', () => {
  const view = sampleView('static');
  it('文への返事は、取り込みの題と、その返事のある論点の題', () => {
    expect(idParts(view, '返事（intake:T-0005）による。')).toEqual([
      { kind: 'text', text: '返事（取り込み「ベンダからのメール（日当）」（' },
      { kind: 'id', id: 'I-008', label: '「出張の日当」' },
      { kind: 'text', text: '））による。' },
    ]);
  });
  it('行き先が無ければ文字のまま', () => {
    expect(titledText(view, 'intake:T-0999 を見た')).toBe('intake:T-0999 を見た');
  });
  it('決まり・回答・書いてある題も読み替え、日本語との間の空白は詰める。見つからない ID はそのまま', () => {
    const fact = view.facts[0];
    if (!fact) throw new Error('見本に決まりが無い');
    expect(titledText(view, `${fact.id} は有効`)).toBe(`「${clip(fact.text, 20)}」は有効`);
    expect(titledText(view, 'I-001「古い題」を見た')).toBe('「古い題」を見た');
    expect(titledText(view, 'D-9999 を見た')).toBe('D-9999 を見た');
  });
  it('題のすぐ後の括弧の論点の ID は、括弧ごと外して前の題をその論点のリンクにする（題を 2 度言わない）', () => {
    expect(idParts(view, '申請の承認経路（I-001）は案が出た')).toEqual([
      { kind: 'id', id: 'I-001', label: '申請の承認経路' },
      { kind: 'text', text: 'は案が出た' },
    ]);
    // 前が違う題なら、括弧の中を題に読み替えるだけ
    expect(titledText(view, '承認（I-001）は案')).toBe('承認（「申請の承認経路」）は案');
  });
});
