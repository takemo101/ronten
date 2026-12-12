// 探す文のそろえ方（論点の一覧・ボード・資料の一覧で同じ）：全角・半角と大文字・小文字をそろえ（NFKC・小文字）、
// 空白で区切った語のすべてが、探す先の文のどこかにあれば合う（空なら、どれも合う）。
const fold = (s: string): string => s.normalize('NFKC').toLowerCase();

export function matchesWords(texts: readonly string[], query: string): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = fold(texts.join('\n'));
  return q.split(/\s+/u).every((word) => hay.includes(word));
}
