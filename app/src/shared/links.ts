// 論点の関連の近所：保存した関連（relates・conflicts・supersedes）と、状態から導く派生・前提を、両向きで。
// view・recall・ナレッジの書き出しが、同じ近所を使う。閉じた（統合された）論点は含めない。
import { byId } from './ids';
import { clip } from './labels';
import type { Issue, State, ViewLink, ViewLinkType } from './model';

/** 論点の ID → その論点から見た関連（出る向き・入る向き） */
export function linkIndex(state: State): Map<string, ViewLink[]> {
  const index = new Map<string, ViewLink[]>();
  const open = Object.values(state.issues)
    .filter((i) => i.status !== 'closed')
    .sort(byId);
  for (const issue of open) index.set(issue.id, []);
  const add = (from: Issue, to: Issue, type: ViewLinkType, note: string): void => {
    index.get(from.id)?.push({ type, dir: 'out', issue: to.id, title: to.title, note });
    index.get(to.id)?.push({ type, dir: 'in', issue: from.id, title: from.title, note });
  };
  const live = (id: string): Issue | undefined => {
    const issue = state.issues[id];
    return issue && issue.status !== 'closed' ? issue : undefined;
  };
  for (const issue of open) {
    for (const link of issue.links) {
      const to = live(link.to);
      if (to && to.id !== issue.id) add(issue, to, link.type, link.note);
    }
    // 派生：回答の確認事項の論点 → 回答から生まれた論点
    const answer = issue.from === null ? undefined : state.answers[issue.from];
    const itemIssue = answer ? state.items[answer.item]?.issue : null;
    const parent = itemIssue ? live(itemIssue) : undefined;
    if (answer && parent && parent.id !== issue.id)
      add(parent, issue, 'derived', `${answer.id}「${clip(answer.text)}」から`);
    // 前提：結論が前提にした論点へ
    for (const id of issue.conclusion?.premises ?? []) {
      const premise = live(id);
      if (premise && premise.id !== issue.id) add(issue, premise, 'premise', '結論の前提');
    }
  }
  return index;
}
