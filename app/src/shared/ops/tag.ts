// タグの op（人）：論点・確認事項のタグの置き換えと、改名（行き先の名前が既にあれば、まとめる）。
import { fail, ok } from '../result';
import { mergeTags, tagKey } from '../tags';
import { issueText, tagsLabel } from './changes';
import { findIssue, findItem, itemIssueId, mustIssue, mustItem } from './refs';
import { type HumanSteps, replaceTags, touchByHuman } from './run';

/** 鍵が `from` のタグを `to` に置き換え、同じ鍵のタグを 1 つにまとめる。`from` が無ければ null */
function renameIn(tags: string[], fromKey: string, to: string): string[] | null {
  if (!tags.some((t) => tagKey(t) === fromKey)) return null;
  return mergeTags(
    tags.map((t) => (tagKey(t) === fromKey ? to : t)),
    [],
    [],
  );
}

export const tagHumanSteps: Pick<HumanSteps, 'set_issue_tags' | 'set_item_tags' | 'rename_tag'> = {
  set_issue_tags: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      found.value.tags = replaceTags(s, op.tags);
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}のタグを${tagsLabel(mustIssue(s, op.issue).tags)}にした`,
    issue: (_s, op) => op.issue,
  },
  set_item_tags: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      found.value.tags = replaceTags(s, op.tags);
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (s, op) => `${op.item} のタグを${tagsLabel(mustItem(s, op.item).tags)}にした`,
    issue: (s, op) => itemIssueId(s, op.item),
  },
  rename_tag: {
    apply: ({ s, ctx }, op) => {
      const fromKey = tagKey(op.from);
      const toKey = tagKey(op.to);
      const all = [...Object.values(s.issues), ...Object.values(s.items)];
      if (!all.some((x) => x.tags.some((t) => tagKey(t) === fromKey))) return fail(`タグ「${op.from}」はありません`);
      // 行き先の名前が別のタグとして既にあれば、その表示形にまとめる。同じ鍵の改名（表記だけ直す）は、書いた形にする
      const existing = fromKey === toKey ? undefined : all.flatMap((x) => x.tags).find((t) => tagKey(t) === toKey);
      const to = existing ?? op.to.trim();
      for (const x of all) {
        const renamed = renameIn(x.tags, fromKey, to);
        if (renamed === null) continue;
        x.tags = renamed;
        x.updated = ctx.now;
      }
      return ok(null);
    },
    describe: (_s, op) => `タグ「${op.from}」を「${op.to}」にした`,
    issue: () => null,
  },
};
