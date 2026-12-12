// AI に聞く欄の会話（web/aiConversation.ts）：選べる対象と有効な対象・対象ごとの問いと答えとメモ。作り物の最小の view で。
import { describe, expect, it } from 'vitest';
import { issueId, materialId, messageId, threadId } from '../../src/shared/ids';
import { aiSubject, exchanges } from '../../src/web/aiConversation';
import { emptyView, issue, material, message, thread } from './sample';

const I1 = issueId(1);
const I2 = issueId(2);
const S1 = threadId(1);
const A1 = materialId(1);

describe('対象', () => {
  it('開いているものだけを選べる。選んだものが選べなければ最初の対象。資料の問いは資料の最初の論点に付く', () => {
    const doc = material(1, '打合せ資料', [I2, I1]);
    const s = aiSubject('thread', { thread: null, issue: null, material: doc });
    expect(s.scopes).toEqual(['material', 'all']);
    expect(s.scope).toBe('material');
    expect(s.material).toBe(doc);
    expect(s.issueOfAsk).toBe(I2);
    expect(s.memoable).toBe(false);
    expect(s.draftKey).toBe(`ask:${A1}`);

    const t = thread(1, I1, 'mail', 'メール', '連絡手段', []);
    const on = aiSubject('issue', { thread: t, issue: issue(1, '連絡手段'), material: null });
    expect(on.scopes).toEqual(['thread', 'issue', 'all']);
    expect(on.thread).toBeNull();
    expect(on.issueOfAsk).toBe(I1);
    expect(on.memoable).toBe(true);
    // 全体は論点に付けない。書きかけは対象ごと
    const all = aiSubject('all', { thread: t, issue: null, material: null });
    expect(all.issueOfAsk).toBeNull();
    expect(all.draftKey).toBe('ask:all');
    expect(aiSubject('thread', { thread: t, issue: null, material: null }).draftKey).toBe(`ask:${S1}`);
  });
});

describe('会話', () => {
  it('論点の会話：その論点の問いとメモ（隠したもの・資料の問い・全体の問いは除く）。答えは問いごとに古い順（隠した答えは除く）', () => {
    const ask = message(1, null, I1, 'ask', '足りない合意は？');
    const view = emptyView({
      asks: [
        ask,
        message(2, null, I1, 'memo', '山田さんに確かめる'),
        message(3, null, I1, 'ask', '資料の問い', { material: A1 }),
        message(4, null, null, 'ask', '全体の問い'),
        message(5, null, I1, 'ask', '隠した問い', { hidden: true }),
        message(6, null, I1, 'note', '答え 1', { replyTo: ask.id }),
        message(7, null, I1, 'note', '隠した答え', { replyTo: ask.id, hidden: true }),
        message(8, null, I1, 'note', '答え 2', { replyTo: ask.id }),
      ],
    });
    const list = exchanges(view, aiSubject('issue', { thread: null, issue: issue(1, '連絡手段'), material: null }));
    expect(list.map((e) => (e.kind === 'ask' ? [e.ask.text, e.answers.map((a) => a.text)] : e.memo.text))).toEqual([
      ['足りない合意は？', ['答え 1', '答え 2']],
      '山田さんに確かめる',
    ]);
  });

  it('スレッドの会話：スレッドの中の問い（発言は入れない）と、その答え', () => {
    const ask = message(1, S1, I1, 'ask', 'この返事から決まったことは？');
    const t = thread(1, I1, 'mail', 'メール', '連絡手段', [
      message(2, S1, I1, 'said', 'メールで知らせてください'),
      ask,
      message(3, S1, I1, 'note', '決定の案を出しました', { replyTo: ask.id }),
    ]);
    const view = emptyView({ threads: [t], asks: [message(4, null, null, 'ask', '全体の問い')] });
    const [only, ...rest] = exchanges(view, aiSubject('thread', { thread: t, issue: null, material: null }));
    expect(rest).toEqual([]);
    expect(only?.kind === 'ask' ? [only.ask.id, only.answers.map((a) => a.id)] : null).toEqual([
      messageId(1),
      [messageId(3)],
    ]);
  });
});
