// ベル（お知らせ）の中身：「AI から」（AI の解説・問いへの答え・きょうの報告）と「最近の変化」（往復ごとの変化の文）。
// 既読は状態に書かず、ブラウザに覚える（seen.ts の BellMark）：ベルを開いたときの最も新しい時刻と往復より新しいものが「新しい」。
import type { IssueId, ThreadId } from '../shared/ids';
import type { View, ViewRound } from '../shared/model';
import { allMessages } from './names';
import type { BellMark } from './seen';

/** AI からの 1 件：きょうの報告・解説（スレッド・論点）・答え（問いへの） */
export interface BellItem {
  readonly key: string;
  readonly kind: 'brief' | 'note' | 'answer';
  readonly at: string;
  readonly text: string;
  readonly issue: IssueId | null;
  readonly thread: ThreadId | null;
}

/** AI から（新しい順）。隠した・取り下げた文は入れない */
export function aiItems(view: View): BellItem[] {
  const notes = allMessages(view).flatMap((m): BellItem[] =>
    m.kind === 'note' && m.author === 'ai' && !m.hidden
      ? [
          {
            key: m.id,
            kind: m.replyTo ? 'answer' : 'note',
            at: m.created,
            text: m.text,
            issue: m.issue,
            thread: m.thread,
          },
        ]
      : [],
  );
  const brief: BellItem[] = view.brief
    ? [{ key: 'brief', kind: 'brief', at: view.brief.at, text: view.brief.text, issue: null, thread: null }]
    : [];
  return [...notes, ...brief].sort((a, b) => b.at.localeCompare(a.at));
}

/** 今の view を既読にしたときの印（AI からの最も新しい時刻・最後の往復） */
export function bellMarkOf(view: View): BellMark {
  return { at: aiItems(view)[0]?.at ?? null, round: view.recent[0]?.n ?? null };
}

/** ベルを開いたあとに届いたか（開いたことが無ければ、どれも新しい） */
export const isNewItem = (item: BellItem, mark: BellMark | null): boolean =>
  mark === null || mark.at === null || item.at > mark.at;

export const isNewRound = (round: ViewRound, mark: BellMark | null): boolean =>
  mark === null || mark.round === null || round.n > mark.round;
