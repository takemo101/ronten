// 返事の取り消し（withdraw_reply）と、その取り消しを戻す（restore_reply）。
import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildDigest,
  buildView,
  humanOpSchema,
  type Issue,
  progressOf,
  type State,
  unexploredAnswers,
} from '../../src/shared';
import {
  aiStep,
  answered,
  humanCtx,
  humanStep,
  memoryCtx,
  stateWithSources,
  testConfig,
  unwrap,
} from '../support/memory';

const docs = { 'spec.md': ['# 見本', '請求は月末締めで翌月払い。'] };
const config = testConfig({ parties: ['発注元'] });
const ai = aiStep(docs);
const person = humanStep();
const LATER = '2026-04-05T09:00:00.000Z';

function issueIn(s: State, id: string): Issue {
  const issue = s.issues[id];
  if (!issue) throw new Error(`${id} がありません`);
  return issue;
}

/** K-0001 を相手に送り、画面で返事を書いた（T-0001・A-0001） */
function replied(): State {
  let s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', ref: 'bill', title: '請求の締め日' },
    {
      op: 'add_item',
      issue: '@bill',
      ref: 'q',
      text: '締め日は月末で確定か',
      party: '発注元',
      evidence: [{ path: 'spec.md', quote: '月末締め' }],
    },
    { op: 'draft', item: '@q', text: '締め日は月末でよろしいでしょうか' },
  ]);
  s = person(s, { op: 'approve_draft', item: 'K-0001' });
  s = person(s, { op: 'mark_sent_item', item: 'K-0001' });
  return person(s, { op: 'write_reply', item: 'K-0001', text: '月末で確定です。' });
}

const withdraw = (s: State, now = LATER) =>
  unwrap(
    applyHumanOp(
      s,
      humanOpSchema.parse({ op: 'withdraw_reply', intake: 'T-0001', reason: '別の質問への返事' }),
      humanCtx({ now }),
    ),
  );

const aiFails = (s: State, raw: unknown[]): string[] => {
  const r = applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs));
  return r.ok ? [] : [...r.errors];
};

describe('返事の取り消し', () => {
  test('取り消すと回答は答えとして数えず、質問は返事待ちに戻る。印は残り（消さない）、戻すと元どおり', () => {
    const before = replied();
    expect(before.items['K-0001']?.status).toBe('answered');
    const r = withdraw(before);
    const s = r.state;
    expect(s.intakes['T-0001']?.withdrawn).toEqual({ at: LATER, reason: '別の質問への返事', reopened: ['K-0001'] });
    expect(s.answers['A-0001']).toBeDefined();
    expect(s.items['K-0001']?.status).toBe('asking');
    expect(unexploredAnswers(s)).toEqual([]);
    expect(r.changes[0]).toContain('T-0001');
    expect(r.changes[0]).toContain('を取り消した（理由：「別の質問への返事」）');
    expect(r.changes[0]).toContain('回答 A-0001 は答えとして数えない');
    expect(r.changes[0]).toContain('K-0001 を返事待ちに戻した');
    // 画面：回答とやり取りの吹き出しに印、根拠のパス
    const view = buildView(s, config, { mode: 'static', now: LATER });
    const room = view.issues.find((i) => i.id === 'I-001');
    expect(room?.items[0]?.answers.map((a) => [a.id, a.withdrawn])).toEqual([['A-0001', true]]);
    expect(room?.counts.unexplored).toBe(0);
    expect(room?.timeline.find((m) => m.kind === 'reply')).toMatchObject({
      answer: 'A-0001',
      intake: 'T-0001',
      withdrawn: true,
    });
    expect(view.withdrawnPaths).toEqual(['intake:T-0001', 'answer:A-0001']);
    expect(progressOf(s, issueIn(s, 'I-001')).turn).toBe('them');
    // 二重には取り消せない。戻すと答えありに戻り、また数える
    expect(applyHumanOp(s, humanOpSchema.parse({ op: 'withdraw_reply', intake: 'T-0001' }), humanCtx()).ok).toBe(false);
    const back = person(s, { op: 'restore_reply', intake: 'T-0001' }, LATER);
    expect(back.intakes['T-0001']?.withdrawn).toBeNull();
    expect(back.items['K-0001']?.status).toBe('answered');
    expect(unexploredAnswers(back).map((a) => a.id)).toEqual(['A-0001']);
    expect(applyHumanOp(back, humanOpSchema.parse({ op: 'restore_reply', intake: 'T-0001' }), humanCtx()).ok).toBe(
      false,
    );
  });

  test('ほかに有効な回答があれば、答えありのまま（戻すものは無い）', () => {
    const s = withdraw(answered(replied(), 'K-0001', '月末締めで問題ありません。')).state;
    expect(s.items['K-0001']?.status).toBe('answered');
    expect(s.intakes['T-0001']?.withdrawn?.reopened).toEqual([]);
  });

  test('AI が会話から残した取り込みは取り消せない（人が画面で書いた返事だけ）', () => {
    const s = answered(replied(), 'K-0001', '月末締めで問題ありません。');
    expect(applyHumanOp(s, humanOpSchema.parse({ op: 'withdraw_reply', intake: 'T-0002' }), humanCtx()).ok).toBe(false);
  });

  test('取り消した返事（とその回答）を、AI は引用・深掘り・派生元にできない', () => {
    const s = withdraw(replied()).state;
    const cases: unknown[][] = [
      [{ op: 'record_answer', item: 'K-0001', path: 'intake:T-0001', quote: '月末で確定です。' }],
      [
        {
          op: 'decide',
          issue: 'I-001',
          text: '月末締め',
          evidence: [{ path: 'answer:A-0001', quote: '月末で確定です。' }],
        },
      ],
      [{ op: 'explore', answer: 'A-0001', note: '足すことは無い' }],
      [
        {
          op: 'add_item',
          issue: 'I-001',
          text: '月末が休日なら',
          from: 'A-0001',
          evidence: [{ path: 'spec.md', quote: '月末締め' }],
        },
      ],
    ];
    for (const raw of cases) expect(aiFails(s, raw).join('\n')).toContain('取り消した返事');
  });

  test('確定した結論・決まりがその回答を根拠にしていれば見直しになり、digest が生まれたものを知らせる。戻せば確定に戻る', () => {
    let s = ai(replied(), [
      {
        op: 'add_item',
        issue: 'I-001',
        text: '月末が休日なら前営業日か',
        party: '発注元',
        from: 'A-0001',
        evidence: [{ path: 'answer:A-0001', quote: '月末で確定です。' }],
      },
      { op: 'explore', answer: 'A-0001', note: '休日の扱いを聞く' },
    ]);
    s = person(s, { op: 'set_item_status', item: 'K-0002', status: 'resolved' });
    s = ai(s, [
      {
        op: 'propose_conclusion',
        issue: 'I-001',
        text: '請求は月末締め',
        why: '相手の返事',
        evidence: [{ path: 'answer:A-0001', quote: '月末で確定です。' }],
        facts: [],
      },
    ]);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' });
    s = ai(s, [
      {
        op: 'propose_fact',
        issue: 'I-001',
        text: '請求は月末締め',
        evidence: [{ path: 'intake:T-0001', quote: '月末で確定' }],
      },
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0001'] });
    expect(progressOf(s, issueIn(s, 'I-001')).phase).toBe('settled');

    s = withdraw(s).state;
    const progress = progressOf(s, issueIn(s, 'I-001'));
    expect(progress).toMatchObject({ phase: 'review', turn: 'ai', next: '結論を見直す' });
    expect(progress.reviewReasons).toContain('根拠の返事が取り消された（結論・K-0002・D-0001）');
    const room = buildView(s, config, { mode: 'static', now: LATER }).issues.find((i) => i.id === 'I-001');
    expect(room?.autoFlags.find((f) => f.type === 'outdated')).toMatchObject({
      note: '根拠の返事が取り消されました',
      items: ['K-0002'],
    });
    const digest = buildDigest(s, config, { now: LATER });
    expect(digest).toContain('### 人が取り消した返事');
    expect(digest).toContain(
      '- T-0001「K-0001 への返事（発注元・画面で書いた）」（取り消し 2026-04-05T09:00:00.000Z・理由：別の質問への返事）',
    );
    expect(digest).toContain('そこから生まれた：K-0002「月末が休日なら前営業日か」');
    expect(digest).toContain('根拠に引いている：D-0001「請求は月末締め」・I-001 の結論');
    // 取り消しを戻せば、見直しは外れる
    const back = person(s, { op: 'restore_reply', intake: 'T-0001' }, LATER);
    expect(progressOf(back, issueIn(back, 'I-001')).phase).toBe('settled');
    expect(buildDigest(back, config, { now: LATER })).not.toContain('- T-0001「');
    // 確定し直せば（取り消しを知ったうえで人が決めた）、見直しは外れる
    const again = person(
      person(s, { op: 'undo_conclusion', issue: 'I-001' }, LATER),
      {
        op: 'approve_conclusion',
        issue: 'I-001',
      },
      '2026-04-06T09:00:00.000Z',
    );
    expect(progressOf(again, issueIn(again, 'I-001')).phase).not.toBe('review');
  });

  test('相手に出した文への返事も取り消せる：AI はもう振り分けない', () => {
    let s = replied();
    s = ai(s, [
      {
        op: 'add_item',
        issue: 'I-001',
        ref: 'q2',
        text: '翌月払いで確定か',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
      { op: 'draft', item: '@q2', text: '支払いは翌月でよいですか' },
    ]);
    s = person(s, { op: 'choose_drafts', issue: 'I-001', party: '発注元', chosen: ['K-0002'] });
    s = ai(s, [{ op: 'write_letter', letter: 'L-0001', text: '支払いは翌月でよろしいでしょうか。' }]);
    s = person(s, { op: 'approve_letter', letter: 'L-0001' });
    s = person(s, { op: 'mark_letter_sent', letter: 'L-0001' });
    s = person(s, { op: 'reply_letter', letter: 'L-0001', text: '翌月払いで大丈夫です。' });
    expect(progressOf(s, issueIn(s, 'I-001')).next).toBe('返事を振り分ける（1 件）');
    s = person(s, { op: 'withdraw_reply', intake: 'T-0002' }, LATER);
    expect(progressOf(s, issueIn(s, 'I-001')).next).not.toContain('返事を振り分ける');
    expect(buildDigest(s, config, { now: LATER })).not.toContain('- T-0002「L-0001 への返事');
    expect(
      aiFails(s, [
        { op: 'record_answer', item: 'K-0002', path: 'intake:T-0002', quote: '翌月払いで大丈夫です。' },
      ]).join('\n'),
    ).toContain('取り消した返事');
    const room = buildView(s, config, { mode: 'static', now: LATER }).issues.find((i) => i.id === 'I-001');
    expect(room?.timeline.find((m) => m.kind === 'letter_reply')).toMatchObject({ intake: 'T-0002', withdrawn: true });
  });
});
