// 探す文のそろえ方（画面の論点の一覧・ボード・資料の一覧と、CLI の find で同じ）：全角・半角と大文字・小文字をそろえ（NFKC・小文字）、
// 空白で区切った語のすべてが、探す先の文のどこかにあれば合う（語が無ければ、どれも合う）。
export const foldForSearch = (s: string): string => s.normalize('NFKC').toLowerCase();

/** 探す語（そろえたもの。空白で区切る。空なら []） */
export function searchWords(query: string): string[] {
  const q = foldForSearch(query.trim());
  return q ? q.split(/\s+/u) : [];
}

/** そろえた語のすべてが、文のどこかにあるか */
export function hasAllWords(texts: readonly string[], words: readonly string[]): boolean {
  if (words.length === 0) return true;
  const hay = foldForSearch(texts.join('\n'));
  return words.every((word) => hay.includes(word));
}

export const matchesWords = (texts: readonly string[], query: string): boolean =>
  hasAllWords(texts, searchWords(query));
