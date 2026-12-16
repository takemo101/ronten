// 画面の場所：ページ・論点の画面で開いているもの・狭い幅で見せる列と、最後に開いていた所の覚え方と戻し方
// （覚える先は resume.ts。画面の状態 store.ts が呼ぶ）。

import type { IssueId } from '../shared/ids';
import type { View } from '../shared/model';
import type { Place } from './resume';

export type Page = 'home' | 'issues' | 'materials' | 'report' | 'people';
const PAGES: readonly Page[] = ['home', 'issues', 'materials', 'report', 'people'];

/** 論点の画面で開いているもの：論点か、未分類のスレッド */
export type Opened = { readonly kind: 'issue'; readonly id: IssueId } | { readonly kind: 'unsorted' };

/** 狭い幅で見せる列：論点の一覧・論点・スレッド（広い幅では並べるので、どれを見せるかにだけ使う） */
export type Pane = 'list' | 'issue' | 'thread';

/** 覚える所：ページと、論点のページで開いているもの（ほかのページでは null） */
export function placeOf(page: Page, opened: Opened | null): Place {
  const id = opened === null ? null : opened.kind === 'issue' ? opened.id : 'unsorted';
  return { page, opened: page === 'issues' ? id : null };
}

/** 最後に開いていた所へ戻す画面の状態（知らないページは捨てる。論点が無くなっていたら一覧） */
export function restorePlace(
  view: View,
  place: Place | null,
): Partial<{ page: Page; opened: Opened | null; pane: Pane; board: boolean }> {
  const page = PAGES.find((p) => p === place?.page);
  if (!place || !page) return {};
  if (page !== 'issues') return { page };
  const issue = view.issues.find((i) => i.id === place.opened);
  const opened: Opened | null =
    place.opened === 'unsorted' ? { kind: 'unsorted' } : issue ? { kind: 'issue', id: issue.id } : null;
  return { page: 'issues', opened, pane: opened ? 'issue' : 'list', ...(opened ? { board: false } : {}) };
}
