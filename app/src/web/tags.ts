// タグの一覧（分類でまとめる）と、入力したタグを足す所。比べる鍵は shared の tagKey。

import type { View } from '../shared/model';
import { tagKey } from '../shared/tags';

export interface TagEntry {
  readonly name: string;
  /** 分類を除いた名前（`業務:承認` → `承認`） */
  readonly label: string;
  readonly issues: number;
  readonly items: number;
}

export interface TagGroup {
  /** `分類:名前` の分類。分類の無いタグは null */
  readonly category: string | null;
  readonly tags: readonly TagEntry[];
}

/** `分類:名前`（全角の `：` も）を分類と名前に分ける */
export function splitTag(name: string): { readonly category: string | null; readonly label: string } {
  const at = name.search(/[:：]/u);
  if (at <= 0 || at === name.length - 1) return { category: null, label: name };
  return { category: name.slice(0, at), label: name.slice(at + 1) };
}

/** タグを分類でまとめる（分類のあるものを先に、分類の無いものを最後に） */
export function tagGroups(tags: View['tags']): TagGroup[] {
  const groups = new Map<string | null, TagEntry[]>();
  for (const t of tags) {
    const { category, label } = splitTag(t.name);
    const entry: TagEntry = { name: t.name, label, issues: t.issues, items: t.items };
    const list = groups.get(category);
    if (list) list.push(entry);
    else groups.set(category, [entry]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'ja')))
    .map(([category, list]) => ({ category, tags: list }));
}

export const sameTag = (a: string, b: string): boolean => tagKey(a) === tagKey(b);

/** 入力したタグ（`,`・`、` で区切れる）を足す。鍵が同じものは足さない */
export function addTags(current: readonly string[], input: string): string[] {
  const out = [...current];
  for (const raw of input.split(/[,、，]/u)) {
    const tag = raw.trim();
    if (tag && !out.some((t) => sameTag(t, tag))) out.push(tag);
  }
  return out;
}
