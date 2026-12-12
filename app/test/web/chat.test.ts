// スレッドのやり取りの判断（web/chat.ts）：チャットに出すもの・同じ人の続けての発言のまとまり・発言ごとの決定。作り物の最小の view で。
import { describe, expect, it } from 'vitest';
import { decisionId, issueId, personId, threadId } from '../../src/shared/ids';
import { chatMessages, runsOf, threadDecisions } from '../../src/web/chat';
import { decision, emptyView, message, thread } from './sample';

const I1 = issueId(1);
const S1 = threadId(1);
const P1 = personId(1);
const P2 = personId(2);

describe('チャット', () => {
  it('AI への問いとその答えは出さない（AI に聞く欄に出す）。解説・発言・メモは出す', () => {
    const ask = message(2, S1, I1, 'ask', '問い');
    const t = thread(1, I1, 'mail', 'メール', '連絡手段', [
      message(1, S1, I1, 'said', '発言', { by: P1 }),
      ask,
      message(3, S1, I1, 'note', '答え', { replyTo: ask.id }),
      message(4, S1, I1, 'note', '解説'),
      message(5, S1, I1, 'memo', 'メモ'),
    ]);
    expect(chatMessages(t).map((m) => m.text)).toEqual(['発言', '解説', 'メモ']);
  });

  it('続けて同じ人の発言は 1 つにまとめる。間にほかのメッセージ・隠した発言が入ると分ける。名簿に無い人は名前で', () => {
    const said = (n: number, by: typeof P1 | null, extra = {}) =>
      message(n, S1, I1, 'said', `発言 ${n}`, { by, ...extra });
    const runs = runsOf([
      said(1, P1),
      said(2, P1),
      said(3, P2),
      message(4, S1, I1, 'note', '解説'),
      said(5, P2),
      said(6, P2, { hidden: true }),
      said(7, P2),
      said(8, null, { name: 'lib-support' }),
      said(9, null, { name: 'lib-support' }),
      said(10, null, { name: '別の人' }),
    ]);
    expect(runs.map((r) => (r.kind === 'said' ? r.list.map((m) => m.text) : r.message.text))).toEqual([
      ['発言 1', '発言 2'],
      ['発言 3'],
      '解説',
      ['発言 5'],
      '発言 6',
      ['発言 7'],
      ['発言 8', '発言 9'],
      ['発言 10'],
    ]);
  });

  it('根拠の発言がスレッドにある決定はその発言の下、無い決定は末尾', () => {
    const said = message(1, S1, I1, 'said', 'メールで', { by: P1 });
    const t = thread(1, I1, 'mail', 'メール', '連絡手段', [said], {
      decisions: [decisionId(1), decisionId(2), decisionId(3)],
    });
    const view = emptyView({
      threads: [t],
      decisions: [
        decision(1, I1, '発言から', '今回対応', { thread: S1, message: said.id }),
        decision(2, I1, '人が書いた', '今回対応', { thread: S1 }),
        decision(3, I1, '同じ発言から', '今回対応', { thread: S1, message: said.id }),
      ],
    });
    const { byMessage, loose } = threadDecisions(view, t);
    expect(byMessage.get(said.id)?.map((d) => d.text)).toEqual(['発言から', '同じ発言から']);
    expect(loose.map((d) => d.text)).toEqual(['人が書いた']);
  });
});
