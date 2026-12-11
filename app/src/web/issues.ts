// 論点の一覧の絞り込み（文字で探す・確認待ち・返事待ち・結論なし・結論あり・章）と、結論の状態の言い方。
import type { View, ViewIssue } from '../shared/model';

/** 何で絞るか：all＝すべて、pending＝あなたの確認待ちがある、waiting＝返事待ちのスレッドがある、none＝結論がまだ（案も無い・却下）、done＝結論あり（確定） */
export type IssueShow = 'all' | 'pending' | 'waiting' | 'none' | 'done';

export interface IssueFilter {
  readonly show: IssueShow;
  /** 章（null はすべての章。'' は章の無い論点＝その他） */
  readonly chapter: string | null;
}

export const NO_FILTER: IssueFilter = { show: 'all', chapter: null };

export const SHOW_LABELS: Readonly<Record<IssueShow, string>> = {
  all: 'すべて',
  pending: '確認待ち',
  waiting: '返事待ち',
  none: '結論なし',
  done: '結論あり',
};

/** 結論の状態：approved＝確定・review＝見直し（確定のあとに決定が変わった）・proposed＝案・none＝まだ（却下も含む） */
export type ConclusionMark = 'approved' | 'review' | 'proposed' | 'none';

export function conclusionMark(issue: ViewIssue): ConclusionMark {
  const c = issue.conclusion;
  if (c === null || c.state === 'rejected') return 'none';
  if (c.state === 'proposed') return 'proposed';
  return c.review ? 'review' : 'approved';
}

export const CONCLUSION_MARK_LABELS: Readonly<Record<ConclusionMark, string>> = {
  approved: '結論あり',
  review: '見直し',
  proposed: '結論の案',
  none: '結論なし',
};

/** 探す文の正規化（全角・半角と大文字・小文字をそろえる） */
export const fold = (s: string): string => s.normalize('NFKC').toLowerCase();

/** 探す文：論点の題・章・結論と、スレッドの出どころ・題・相手の名前 */
function issueTexts(view: View, issue: ViewIssue): string[] {
  const threads = view.threads.filter((t) => t.issue === issue.id);
  return [
    issue.title,
    issue.chapter ?? '',
    issue.conclusion?.text ?? '',
    ...threads.flatMap((t) => [
      t.label,
      t.about,
      ...t.with.flatMap((id) => view.people.find((p) => p.id === id)?.name ?? []),
    ]),
  ];
}

/** 空白で区切った語のすべてが、論点の文のどこかにある（空なら、どれも合う） */
export function matchesQuery(view: View, issue: ViewIssue, query: string): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = fold(issueTexts(view, issue).join('\n'));
  return q.split(/\s+/u).every((word) => hay.includes(word));
}

const SHOWS: Readonly<Record<IssueShow, (issue: ViewIssue) => boolean>> = {
  all: () => true,
  pending: (i) => i.counts.pending > 0,
  waiting: (i) => i.counts.waiting > 0,
  none: (i) => conclusionMark(i) === 'none',
  done: (i) => conclusionMark(i) === 'approved' || conclusionMark(i) === 'review',
};

export function filterIssues(view: View, query: string, filter: IssueFilter): ViewIssue[] {
  return view.issues.filter(
    (i) =>
      SHOWS[filter.show](i) &&
      (filter.chapter === null || (i.chapter ?? '') === filter.chapter) &&
      matchesQuery(view, i, query),
  );
}

/** 絞り込みの札の数（今の章・文字の条件のもとで） */
export function showCounts(view: View, query: string, chapter: string | null): Readonly<Record<IssueShow, number>> {
  const base = filterIssues(view, query, { show: 'all', chapter });
  return {
    all: base.length,
    pending: base.filter(SHOWS.pending).length,
    waiting: base.filter(SHOWS.waiting).length,
    none: base.filter(SHOWS.none).length,
    done: base.filter(SHOWS.done).length,
  };
}

/** 章の名前（名前の順。章の無い論点があれば最後に ''＝その他） */
export function chaptersOf(view: View): string[] {
  const names = [...new Set(view.issues.flatMap((i) => (i.chapter === null ? [] : [i.chapter])))].sort((a, b) =>
    a.localeCompare(b, 'ja'),
  );
  return view.issues.some((i) => i.chapter === null) ? [...names, ''] : names;
}

export const chapterLabel = (chapter: string): string => (chapter === '' ? 'その他' : chapter);
