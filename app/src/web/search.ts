// 論点を文字で探す・タグで絞る（論点の一覧とナレッジが使う）。

import type { ViewIssue } from '../shared/model';
import { tagKey } from '../shared/tags';

/** 探す文の正規化（全角・半角と大文字・小文字をそろえる） */
export const fold = (s: string) => s.normalize('NFKC').toLowerCase();

/** 探す文：論点（題・ひとこと・次の一手・タグ・結論・わかっていること）と、その質問（文・案・タグ・回答） */
function issueTexts(issue: ViewIssue): string[] {
  return [
    issue.id,
    issue.title,
    issue.gist,
    issue.next,
    ...issue.tags,
    issue.conclusion?.text ?? '',
    issue.conclusion?.why ?? '',
    ...issue.decided.map((d) => d.text),
    ...issue.items.flatMap((item) => [
      item.id,
      item.text,
      item.draft?.text ?? '',
      ...item.tags,
      ...item.answers.map((a) => a.text),
    ]),
  ];
}

/** 空白で区切った語のすべてが、論点の文のどこかにある（空なら、どれも合う） */
export function matchesQuery(issue: ViewIssue, query: string): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = fold(issueTexts(issue).join('\n'));
  return q.split(/\s+/u).every((word) => hay.includes(word));
}

/** 論点（とその質問）に、タグがすべて付いている */
export function hasAllTags(issue: ViewIssue, tags: readonly string[]): boolean {
  if (tags.length === 0) return true;
  const keys = new Set(issue.tags.map(tagKey));
  for (const item of issue.items) for (const t of item.tags) keys.add(tagKey(t));
  return tags.every((t) => keys.has(tagKey(t)));
}
