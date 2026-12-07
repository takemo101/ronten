// 論点のボード：論点を列に並べる。列は状態（だれの番・段階・保留）から導き、保存しない。カードを動かして列を変えることはしない
// （確定の列へ動かすのは、結論の確定という人の操作と同じ意味になるため。決める操作はルームのカードで）。
// 列：あなたの番 → AI の番 → 返事待ち → 結論の案 → 確定（→ 保留）。結論の案がある論点は、だれの番によらず「結論の案」の列
// （カードにだれの番の印）。ほかのあなたが動くもの（質問の案・送る・食い違いなど）は段階によらず左端に集め、ほかは流れの順に。
// 見直しは確定の列（AI の番でも。カードに見直しの印）。保留は、案・確定の論点はその列、結論がまだの論点は「保留」の列（あるときだけ）。
import type { View, ViewIssue } from '../shared/model';
import { type RoomFilter, roomOrder } from './rooms';

export const BOARD_COLUMNS = ['you', 'ai', 'them', 'proposed', 'settled', 'parked'] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

export const BOARD_LABELS: Readonly<Record<BoardColumn, string>> = {
  you: 'あなたの番',
  ai: 'AI の番',
  them: '返事待ち',
  proposed: '結論の案',
  settled: '確定',
  parked: '保留',
};

/** 論点の列（だれの番が「やることなし」になるのは、保留か確定だけ） */
export function columnOf(issue: ViewIssue): BoardColumn {
  if (issue.phase === 'proposed') return 'proposed';
  if (issue.turn === 'you') return 'you';
  if (issue.phase === 'settled' || issue.phase === 'review') return 'settled';
  if (issue.status === 'parked') return 'parked';
  return issue.turn === 'them' ? 'them' : 'ai';
}

export interface BoardLane {
  readonly column: BoardColumn;
  readonly issues: readonly ViewIssue[];
}

/** ボードの列：一覧と同じ探し方・絞り込み・並び（あなたの番が先、最近動いた順）。保留の列は、あるときだけ */
export function boardLanes(view: View, query: string, filter: RoomFilter): BoardLane[] {
  const by = new Map<BoardColumn, ViewIssue[]>(BOARD_COLUMNS.map((c) => [c, []]));
  for (const issue of roomOrder(view, query, filter)) by.get(columnOf(issue))?.push(issue);
  return BOARD_COLUMNS.flatMap((column) => {
    const issues = by.get(column) ?? [];
    return column === 'parked' && issues.length === 0 ? [] : [{ column, issues }];
  });
}

/** 期限を過ぎているか（確定した論点は問わない。期限が日付の形でなければ問わない）。`today` は `YYYY-MM-DD` */
export const isLate = (issue: ViewIssue, today: string): boolean =>
  issue.due !== null && /^\d{4}-\d{2}-\d{2}$/u.test(issue.due) && issue.due < today && columnOf(issue) !== 'settled';
