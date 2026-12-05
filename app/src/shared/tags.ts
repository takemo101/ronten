// タグ：比べるときは鍵（NFKC・前後の空白を除く・英字を小文字）でそろえ、表示は最初に付いた形。
import { byId } from './ids';
import type { State } from './model';

export const tagKey = (tag: string): string => tag.normalize('NFKC').trim().toLowerCase();

/**
 * `current` に `add` を足す。同じ鍵のタグは 1 つにし、`known`（案件にある表示形）に同じ鍵があれば、その形を使う。
 * 置き換えは `mergeTags([], tags, known)`。
 */
export function mergeTags(current: readonly string[], add: readonly string[], known: readonly string[]): string[] {
  const out: string[] = [];
  const keys = new Set<string>();
  const push = (tag: string, display: (key: string) => string): void => {
    const key = tagKey(tag);
    if (!key || keys.has(key)) return;
    keys.add(key);
    out.push(display(key));
  };
  for (const tag of current) push(tag, () => tag);
  for (const tag of add) push(tag, (key) => known.find((k) => tagKey(k) === key) ?? tag.trim());
  return out;
}

/** 案件にあるタグ（論点・確認事項の ID の順。同じ鍵の最初の形が表示形） */
export function knownTags(state: State): string[] {
  return [
    ...Object.values(state.issues)
      .sort(byId)
      .flatMap((i) => i.tags),
    ...Object.values(state.items)
      .sort(byId)
      .flatMap((i) => i.tags),
  ];
}

export interface TagCount {
  readonly name: string;
  readonly issues: number;
  readonly items: number;
}

/** タグと件数（閉じた論点と、その確認事項は数えない）。件数の多い順、同じなら鍵の順 */
export function countTags(state: State): TagCount[] {
  const counts = new Map<string, { name: string; issues: number; items: number }>();
  const add = (tag: string, field: 'issues' | 'items'): void => {
    const key = tagKey(tag);
    const entry = counts.get(key) ?? { name: tag, issues: 0, items: 0 };
    entry[field] += 1;
    counts.set(key, entry);
  };
  for (const issue of Object.values(state.issues).sort(byId))
    if (issue.status !== 'closed') for (const t of issue.tags) add(t, 'issues');
  for (const item of Object.values(state.items).sort(byId))
    if (item.withdrawn === null && (item.issue === null || state.issues[item.issue]?.status !== 'closed'))
      for (const t of item.tags) add(t, 'items');
  return [...counts.entries()]
    .sort(([ka, a], [kb, b]) => b.issues + b.items - (a.issues + a.items) || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .map(([, v]) => v);
}
