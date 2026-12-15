// 論点のボード：論点を列に並べる。列は view から導き、保存しない。カードを動かして列を変えることはしない
// （確定の列へ動かすのは、結論の確定という人の操作と同じ意味になるため。決める操作は論点の画面のカードで）。
// 列：あなたの確認 → AI の番 → 返事待ち → 結論の案 → 確定。上から順に当てる：
//   結論が案 → 結論の案／決定の案がある → あなたの確認／AI の番（AI が読んでいない発言・答えていない問い・有効な決定があるのに
//   結論が無い・結論が却下・見直し・スレッドが無い）→ AI の番／返事待ちのスレッドがある → 返事待ち／結論が確定 → 確定／ほか → AI の番。

import { isOpenAsk } from '../shared/conversation';
import type { View, ViewIssue } from '../shared/model';
import { conclusionMark } from './issues';
import { allMessages } from './names';

const BOARD_COLUMNS = ['you', 'ai', 'them', 'proposed', 'settled'] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

export const BOARD_LABELS: Readonly<Record<BoardColumn, string>> = {
  you: 'あなたの確認',
  ai: 'AI の番',
  them: '返事待ち',
  proposed: '結論の案',
  settled: '確定',
};

/** AI が動く論点か（結論の案の有無は問わない） */
export function aiTurn(view: View, issue: ViewIssue): boolean {
  const mark = conclusionMark(issue);
  return (
    issue.counts.unread > 0 ||
    allMessages(view).some((m) => isOpenAsk(m) && m.issue === issue.id) ||
    (issue.counts.active > 0 && issue.conclusion === null) ||
    issue.conclusion?.state === 'rejected' ||
    mark === 'review' ||
    issue.counts.threads === 0
  );
}

export function columnOf(view: View, issue: ViewIssue): BoardColumn {
  const mark = conclusionMark(issue);
  if (mark === 'proposed') return 'proposed';
  if (issue.counts.pending > 0) return 'you';
  if (aiTurn(view, issue)) return 'ai';
  if (issue.counts.waiting > 0) return 'them';
  if (mark === 'approved') return 'settled';
  return 'ai';
}

export interface BoardLane {
  readonly column: BoardColumn;
  readonly issues: readonly ViewIssue[];
}

/** ボードの列（どの列も出す。列の中は最近動いた順） */
export function boardLanes(view: View, issues: readonly ViewIssue[]): BoardLane[] {
  const by = new Map<BoardColumn, ViewIssue[]>(BOARD_COLUMNS.map((c) => [c, []]));
  for (const issue of [...issues].sort((a, b) => b.activity.localeCompare(a.activity))) {
    by.get(columnOf(view, issue))?.push(issue);
  }
  return BOARD_COLUMNS.map((column) => ({ column, issues: by.get(column) ?? [] }));
}
