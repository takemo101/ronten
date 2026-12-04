import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  humanOpSchema,
  type Issue,
  type Progress,
  progressOf,
  type Result,
  type State,
} from '../../src/shared';
import { answered, humanCtx, memoryCtx, stateWithSources } from '../support/memory';

const docs = { 'spec.md': ['請求は月末締めで翌月払い。', '解約は 30 日前までに申し出る。'] };

function value<T>(r: Result<T, string>): T {
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

const ai = (s: State, raw: unknown[]): State =>
  value(applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs))).state;
const person = (s: State, raw: unknown): State => value(applyHumanOp(s, humanOpSchema.parse(raw), humanCtx())).state;

function progress(s: State, id = 'I-001'): Pick<Progress, 'phase' | 'turn' | 'next'> {
  const issue = s.issues[id] as Issue | undefined;
  if (!issue) throw new Error(`${id} がありません`);
  const { phase, turn, next } = progressOf(s, issue, '社内');
  return { phase, turn, next };
}

const evidence = [{ path: 'spec.md', quote: '月末締め' }];

describe('段階・だれの番・次の一手', () => {
  test('論点の流れ：洗い出す → 質問の案 → 相手待ち → 深掘り → 結論待ち → 案 → 確定', () => {
    let s = ai(stateWithSources(['spec.md']), [{ op: 'add_issue', title: '請求の締め日' }]);
    expect(progress(s)).toEqual({ phase: 'fresh', turn: 'ai', next: '確認事項を洗い出す' });

    s = ai(s, [{ op: 'add_item', issue: 'I-001', text: '締め日は月末か', party: '発注元', evidence }]);
    expect(progress(s)).toEqual({ phase: 'fresh', turn: 'ai', next: '質問の案を書く（1 件）' });

    s = ai(s, [{ op: 'draft', item: 'K-0001', text: '締め日は月末でよろしいですか' }]);
    expect(progress(s)).toMatchObject({ turn: 'you', next: '質問の案を確かめる（1 件）' });

    s = person(s, { op: 'approve_draft', item: 'K-0001' });
    expect(progress(s)).toMatchObject({ turn: 'you', next: '相手に質問を送る（1 件）' });

    s = person(s, { op: 'mark_sent', party: '発注元' });
    expect(progress(s)).toMatchObject({ turn: 'them', next: '発注元の回答を待つ（1 件）' });

    s = answered(s, 'K-0001', '月末で確定です');
    expect(progress(s)).toEqual({ phase: 'digging', turn: 'ai', next: '回答を深掘りする（1 件）' });

    s = ai(s, [{ op: 'explore', answer: 'A-0001', note: '足すことは無い' }]);
    expect(progress(s)).toEqual({ phase: 'ready', turn: 'ai', next: '結論の案を出す' });

    s = ai(s, [{ op: 'propose_conclusion', issue: 'I-001', text: '月末締め', why: '回答のとおり', evidence }]);
    expect(progress(s)).toEqual({ phase: 'proposed', turn: 'you', next: '結論の案を確かめる' });

    s = person(s, { op: 'approve_conclusion', issue: 'I-001' });
    expect(progress(s)).toEqual({ phase: 'settled', turn: 'none', next: '確定' });

    s = person(s, { op: 'park', issue: 'I-001', parked: true });
    expect(progress(s)).toMatchObject({ turn: 'none', next: '保留中' });
  });

  test('確認先が空なら、だれに聞くか決めるのは人。社内で決めることも人の番（相手に送らない）', () => {
    let s = ai(stateWithSources(['spec.md']), [
      { op: 'add_issue', title: '請求' },
      { op: 'add_item', issue: 'I-001', text: '締め日は', evidence },
    ]);
    s = person(s, { op: 'edit_draft', item: 'K-0001', text: '締め日を教えてください' });
    expect(progress(s)).toMatchObject({ turn: 'you', next: 'だれに聞くか決める（1 件）' });
    s = person(s, { op: 'set_item_party', item: 'K-0001', party: '社内' });
    expect(progress(s)).toMatchObject({ turn: 'you', next: '社内で決める（1 件）' });
  });

  test('依頼は AI の番の最優先。答えると元の番に戻り、二度は答えられない。全体の依頼は論点の番に入れない', () => {
    let s = ai(stateWithSources(['spec.md']), [{ op: 'add_issue', title: '請求の締め日' }]);
    s = person(s, { op: 'ask_ai', issue: 'I-001', text: '確認事項を資料から挙げて' });
    s = person(s, { op: 'ask_ai', issue: null, text: '全体のあらすじを直して' });
    expect(progress(s)).toMatchObject({ turn: 'ai', next: '依頼に応える（1 件）' });
    s = person(s, { op: 'memo', issue: 'I-001', text: '覚え書き' });
    s = ai(s, [
      {
        op: 'add_item',
        issue: 'I-001',
        ref: 'k',
        text: '締め日は',
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      },
      { op: 'answer_request', request: 'Q-0001', text: '締め日の確認を足しました', changed: ['@k'] },
    ]);
    expect(s.requests['Q-0001']?.answer).toMatchObject({ text: '締め日の確認を足しました', changed: ['K-0001'] });
    expect(progress(s).next).not.toContain('依頼');
    expect(s.issues['I-001']?.memos.map((m) => m.id)).toEqual(['M-0001']);
    const again = (raw: unknown) => applyAiOps(s, applyInputSchema.parse({ ops: [raw] }).ops, memoryCtx(docs)).ok;
    expect(again({ op: 'answer_request', request: 'Q-0001', text: 'もう一度' })).toBe(false);
    expect(again({ op: 'answer_request', request: 'Q-0002', text: 'x', changed: ['K-0009'] })).toBe(false);
  });

  test('「結論を出して」と頼まれたら、質問が残っていても AI の番（今ある情報で案を出す）', () => {
    let s = ai(stateWithSources(['spec.md']), [
      { op: 'add_issue', title: '請求' },
      { op: 'add_item', issue: 'I-001', text: '締め日は', party: '発注元', evidence },
      { op: 'draft', item: 'K-0001', text: '締め日を教えてください' },
    ]);
    s = person(s, { op: 'approve_draft', item: 'K-0001' });
    s = person(s, { op: 'request_conclusion', issue: 'I-001' });
    expect(progress(s)).toMatchObject({ turn: 'ai', next: '結論の案を出す（頼まれた）' });
  });
});
