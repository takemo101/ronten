// 論点の画面の判断（web/issuePage.ts）：スレッドの並び・最初に開くスレッド・主ボタンにする決定・スレッドの外の決定・メモ。作り物の最小の view で。
import { describe, expect, it } from 'vitest';
import { decisionId, issueId, threadId } from '../../src/shared/ids';
import { issueMemos, looseDecisions, primaryDecision, shownThread, threadsOf } from '../../src/web/issuePage';
import { decision, emptyView, issue, message, thread } from './sample';

const I1 = issueId(1);

describe('スレッド', () => {
  it('論点のスレッドは動いた順（新しいものが上）。未分類は論点の無いスレッド。選んだものが無ければ最も新しいもの', () => {
    const old = thread(1, I1, 'mail', 'メール', '古い', [], { activity: '2026-01-01T00:00:00Z' });
    const fresh = thread(2, I1, 'slack', '#予約', '新しい', [], { activity: '2026-02-01T00:00:00Z' });
    const loose = thread(3, null, 'qa', 'Q-1', '未分類', []);
    const it1 = issue(1, '連絡手段', { threads: [old.id, fresh.id] });
    const view = emptyView({ issues: [it1], threads: [old, fresh, loose] });
    const list = threadsOf(view, { kind: 'issue', id: I1 }, it1);
    expect(list.map((t) => t.about)).toEqual(['新しい', '古い']);
    expect(threadsOf(view, { kind: 'unsorted' }, null).map((t) => t.about)).toEqual(['未分類']);
    expect(shownThread(list, old.id)?.about).toBe('古い');
    expect(shownThread(list, threadId(9))?.about).toBe('新しい');
    expect(shownThread([], null)).toBeNull();
  });
});

describe('決定とメモ', () => {
  it('主ボタン：結論の案があれば決定にはしない。無ければ見せるスレッドの最初の決定の案', () => {
    const t = thread(1, I1, 'mail', 'メール', '連絡手段', [], {
      decisions: [decisionId(1), decisionId(2), decisionId(3)],
    });
    const view = emptyView({
      decisions: [
        decision(1, I1, '確定した決定', '今回対応'),
        decision(2, I1, '案 1', '今回対応', { state: 'proposed', status: 'proposed' }),
        decision(3, I1, '案 2', '今回対応', { state: 'proposed', status: 'proposed' }),
      ],
    });
    expect(primaryDecision(view, issue(1, '連絡手段'), t)).toBe(decisionId(2));
    const proposed = issue(1, '連絡手段', {
      conclusion: {
        text: '結論の案',
        agreed: [],
        decisions: [],
        state: 'proposed',
        by: 'ai',
        at: '2026-01-01T00:00:00Z',
        decidedAt: null,
        reason: null,
        review: false,
      },
    });
    expect(primaryDecision(view, proposed, t)).toBeNull();
    expect(primaryDecision(view, null, null)).toBeNull();
  });

  it('スレッドの外の決定だけ。メモはその論点のものを新しい順に（隠したものも入れる）', () => {
    const view = emptyView({
      decisions: [
        decision(1, I1, '会議で決めた', '今回対応'),
        decision(2, I1, 'スレッドで決めた', '今回対応', { thread: threadId(1) }),
      ],
      asks: [
        message(1, null, I1, 'memo', '古いメモ'),
        message(2, null, issueId(2), 'memo', 'ほかの論点のメモ'),
        message(3, null, I1, 'ask', '問い'),
        message(4, null, I1, 'memo', '隠したメモ', { hidden: true }),
      ],
    });
    const it1 = issue(1, '連絡手段', { decisions: [decisionId(1), decisionId(2)] });
    expect(looseDecisions(view, it1).map((d) => d.text)).toEqual(['会議で決めた']);
    expect(issueMemos(view, I1).map((m) => m.text)).toEqual(['隠したメモ', '古いメモ']);
  });
});
