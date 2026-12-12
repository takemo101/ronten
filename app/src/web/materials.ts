// 資料の一覧の並べ方・絞り込み（資料のタブ）。view から導くだけで、保存しない。
import type { IssueId } from '../shared/ids';
import type { View, ViewMaterial } from '../shared/model';
import { issueOf } from './names';
import type { MaterialFilter } from './store';

/** 元の資料の 1 行（案件の中のファイルならパス、無ければどこから来たかの説明） */
export const fromText = (m: ViewMaterial): string => m.from.path ?? m.from.note ?? '';

/** 資料に関わる論点（一覧の絞り込みの選び方。題の順ではなく論点の並び） */
export function materialIssues(view: View): IssueId[] {
  const used = new Set<string>(view.materials.flatMap((m) => m.issues));
  return view.issues.filter((i) => used.has(i.id)).map((i) => i.id);
}

/**
 * 絞り込んだ資料：見せるもの（新しく直した順）と、隠したもの（畳んで出す）。
 * 文字は題・元・関わる論点の題で探す（大文字・小文字を区別しない）
 */
export function filterMaterials(
  view: View,
  filter: MaterialFilter,
): { readonly shown: ViewMaterial[]; readonly hidden: ViewMaterial[] } {
  const words = filter.query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const hit = (m: ViewMaterial) => {
    if (filter.issue !== null && !m.issues.includes(filter.issue)) return false;
    if (words.length === 0) return true;
    const hay = [m.title, fromText(m), ...m.issues.map((id) => issueOf(view, id)?.title ?? '')].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const list = view.materials.filter(hit).sort((a, b) => b.updated.localeCompare(a.updated));
  return { shown: list.filter((m) => !m.hidden), hidden: list.filter((m) => m.hidden) };
}
