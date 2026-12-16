// 資料の一覧の並べ方・絞り込み（資料のタブ）・種類の言い方・添付の索引。view から導くだけで、保存しない。
import type { IssueId } from '../shared/ids';
import type { MaterialKind, View, ViewMaterial, ViewMessage } from '../shared/model';
import { matchesWords } from '../shared/search';
import { issueOf, threadOf } from './names';
import type { MaterialFilter } from './store';

/** 種類の印（一覧・カード・添付のカード） */
export const KIND_MARKS: Readonly<Record<MaterialKind, string>> = {
  copy: '写し',
  summary: 'AI がまとめた',
  written: '人が書いた',
};

/** 読む画面の注記（どちらも決定の根拠にはしない） */
export const KIND_NOTES: Readonly<Record<MaterialKind, string>> = {
  copy: 'AI が元の資料を写したものです。',
  summary: 'AI が案件の発言・決定・資料からまとめたものです。',
  written: '人が書いたものです。',
};

/** 発言に添付された資料（発言の ID ごと。スレッドの吹き出しの下のカード） */
export function attachedByMessage(view: View): ReadonlyMap<string, readonly ViewMaterial[]> {
  const by = new Map<string, ViewMaterial[]>();
  for (const m of view.materials) {
    for (const id of m.attached) {
      const list = by.get(id);
      if (list) list.push(m);
      else by.set(id, [m]);
    }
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
 * 絞り込んだ資料（新しく直した順）。
 * 文字は題・元・関わる論点の題で探す（論点と同じそろえ方：全角・半角と大文字・小文字を区別しない。search.ts）
 */
export function filterMaterials(view: View, filter: MaterialFilter): ViewMaterial[] {
  const hit = (m: ViewMaterial) =>
    (filter.issue === null || m.issues.includes(filter.issue)) &&
    matchesWords([m.title, fromText(m), ...m.issues.map((id) => issueOf(view, id)?.title ?? '')], filter.query);
  return view.materials.filter(hit).sort((a, b) => b.updated.localeCompare(a.updated));
}

/**
 * 発言に添付できる資料（資料を添付するダイアログ）：添付済みのものは除き、発言の論点の資料を先に、その中は新しく直した順。
 * 文字は題・元で探す（一覧と同じそろえ方。search.ts）
 */
export function attachableMaterials(view: View, message: ViewMessage, query: string): ViewMaterial[] {
  const issue = threadOf(view, message.thread)?.issue ?? null;
  const ofIssue = (m: ViewMaterial) => Number(issue !== null && m.issues.includes(issue));
  return view.materials
    .filter((m) => !m.attached.includes(message.id) && matchesWords([m.title, fromText(m)], query))
    .sort((a, b) => ofIssue(b) - ofIssue(a) || b.updated.localeCompare(a.updated));
}
