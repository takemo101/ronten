// 論点の画面の判断：開いたもの（論点・未分類）のスレッドの並び・最初に開くスレッド・主ボタン（塗り）にする決定・
// スレッドの外の決定・論点のメモ。view から導くだけで、保存しない。部品（features/IssuesPage.tsx）は表示とイベントだけ。
import type { DecisionId, IssueId, ThreadId } from '../shared/ids';
import type { View, ViewDecision, ViewIssue, ViewMessage, ViewThread } from '../shared/model';
import { decisionOf, threadOf } from './names';
import type { Opened } from './place';

/** 未分類のスレッド（論点の無いスレッド。view の順） */
export const unsortedThreads = (view: View): ViewThread[] => view.threads.filter((t) => t.issue === null);

/** 開いたもののスレッド（動いた順。新しいものが上）。論点はその論点のスレッド、未分類は論点の無いスレッド */
export function threadsOf(view: View, opened: Opened | null, issue: ViewIssue | null): ViewThread[] {
  const list =
    opened?.kind === 'unsorted'
      ? unsortedThreads(view)
      : issue
        ? issue.threads.flatMap((id) => threadOf(view, id) ?? [])
        : [];
  return list.sort((a, b) => b.activity.localeCompare(a.activity));
}

/** 見せるスレッド：選んだもの（並びに無ければ、いちばん最近動いたもの） */
export const shownThread = (threads: readonly ViewThread[], selected: ThreadId | null): ViewThread | null =>
  threads.find((t) => t.id === selected) ?? threads[0] ?? null;

/**
 * 主ボタン（塗り）は画面に 1 つ：結論の案があれば「結論にする」（決定は null）、無ければ見せるスレッドの最初の決定の案の「決定にする」
 */
export function primaryDecision(view: View, issue: ViewIssue | null, shown: ViewThread | null): DecisionId | null {
  if (issue?.conclusion?.state === 'proposed') return null;
  return shown?.decisions.find((id) => decisionOf(view, id)?.state === 'proposed') ?? null;
}

/** スレッドの外の決定（資料・会議の記憶から。論点の決定の順） */
export const looseDecisions = (view: View, issue: ViewIssue): ViewDecision[] =>
  issue.decisions.flatMap((id) => {
    const d = decisionOf(view, id);
    return d && d.thread === null ? [d] : [];
  });

/** 論点のメモ（新しい順） */
export const issueMemos = (view: View, issue: IssueId): ViewMessage[] =>
  view.asks.filter((m) => m.kind === 'memo' && m.issue === issue).reverse();
