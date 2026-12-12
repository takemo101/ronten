// 資料の一覧の並べ方・絞り込み（資料のタブ）・種類の言い方・添付の索引。view から導くだけで、保存しない。
import type { IssueId } from '../shared/ids';
import type { MaterialKind, View, ViewMaterial } from '../shared/model';
import { issueOf } from './names';
import type { MaterialFilter } from './store';

/** 種類の印（一覧・カード・添付のカード） */
export const KIND_MARKS: Readonly<Record<MaterialKind, string>> = { copy: '写し', summary: 'AI がまとめた' };

/** 読む画面の注記（どちらも決定の根拠にはしない） */
export const KIND_NOTES: Readonly<Record<MaterialKind, string>> = {
  copy: 'AI が元の資料を写したものです。',
  summary: 'AI が案件の発言・決定・資料からまとめたものです。',
};

/** 発言に添付された資料（発言の ID ごと。隠した資料は除く。スレッドの吹き出しの下のカード） */
export function attachedByMessage(view: View): ReadonlyMap<string, readonly ViewMaterial[]> {
  const by = new Map<string, ViewMaterial[]>();
  for (const m of view.materials) {
    if (m.hidden) continue;
    for (const id of m.attached) by.set(id, [...(by.get(id) ?? []), m]);
  }
  return by;
}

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
