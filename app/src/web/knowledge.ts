// ナレッジ：確定した論点（見直し中も）の一覧の絞り込みと、決まったことの図（論点・タグの点と線）。

import type { View, ViewIssue } from '../shared/model';
import { isKnowledgePhase } from '../shared/progress';
import { type Stage, stageOf } from './rooms';
import { hasAllTags, matchesQuery } from './search';

export interface KnowledgeFilter {
  readonly text: string;
  readonly tags: readonly string[];
}

export const NO_KNOWLEDGE_FILTER: KnowledgeFilter = { text: '', tags: [] };

/** 確定した論点（見直し中も、確定した結論を持つ）：ナレッジに入る段階 */
const inKnowledge = (issue: ViewIssue): boolean => isKnowledgePhase(issue.phase);

/** ナレッジ：確定・見直しの論点（タグ・文字で絞る） */
export function knowledgeIssues(view: View, filter: KnowledgeFilter): ViewIssue[] {
  return view.issues.filter(
    (issue) => inKnowledge(issue) && hasAllTags(issue, filter.tags) && matchesQuery(issue, filter.text),
  );
}

/** 決まったことの図の点：論点（段階・保留・大きさ）か、タグ（その札が付いた論点とつなぐ） */
export type MapNode =
  | {
      readonly kind: 'issue';
      readonly id: string;
      readonly label: string;
      readonly stage: Stage;
      readonly settled: boolean;
      readonly parked: boolean;
      /** 決まったこと＋確認事項の数（点の大きさに使う） */
      readonly weight: number;
    }
  | { readonly kind: 'tag'; readonly id: string; readonly label: string; readonly weight: number };

/** 図の線：論点どうしの関連（派生・前提・関連・置き換え・食い違い）か、タグと論点 */
export interface MapEdge {
  readonly from: number;
  readonly to: number;
  readonly type: ViewIssue['links'][number]['type'] | 'tag';
  readonly note: string;
}

/**
 * 決まったことの図：論点（ID の順）とタグ（名前の順）を点に、関連（派生を含む。view の関連のまま）とタグの付き方を線に
 * （同じ線は 1 本）。`settledOnly` は確定した論点だけ
 */
export function knowledgeMap(view: View, settledOnly: boolean): { nodes: MapNode[]; edges: MapEdge[] } {
  const issues = view.issues.filter((i) => !settledOnly || inKnowledge(i)).sort((a, b) => a.id.localeCompare(b.id));
  const index = new Map<string, number>();
  const nodes: MapNode[] = [];
  for (const issue of issues) {
    index.set(issue.id, nodes.length);
    nodes.push({
      kind: 'issue',
      id: issue.id,
      label: issue.title,
      stage: stageOf(issue),
      settled: inKnowledge(issue),
      parked: issue.status === 'parked',
      weight: issue.decided.length + issue.items.length,
    });
  }
  const tagCount = new Map<string, number>();
  for (const issue of issues) for (const t of issue.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  for (const [name, count] of [...tagCount.entries()].sort(([a], [b]) => a.localeCompare(b, 'ja'))) {
    index.set(`tag:${name}`, nodes.length);
    nodes.push({ kind: 'tag', id: `tag:${name}`, label: name, weight: count });
  }

  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  const add = (fromId: string, toId: string, type: MapEdge['type'], note: string) => {
    const from = index.get(fromId);
    const to = index.get(toId);
    const key = `${fromId}>${toId}`;
    if (from === undefined || to === undefined || from === to || seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, type, note });
  };
  for (const issue of issues) {
    for (const l of issue.links) {
      if (l.dir === 'out') add(issue.id, l.issue, l.type, l.note);
      else add(l.issue, issue.id, l.type, l.note);
    }
  }
  for (const issue of issues) for (const t of issue.tags) add(`tag:${t}`, issue.id, 'tag', '');
  return { nodes, edges };
}
