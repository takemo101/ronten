// まとめの「図」の点と線：論点（結論の進み具合で形を変える）と章を点に、論点どうしの関連と章の所属を線に。保存しない（view から毎回）。
import type { LinkType, View } from '../shared/model';
import { type ConclusionMark, chapterLabel, conclusionMark } from './issues';

export type MapNode =
  | {
      readonly kind: 'issue';
      readonly id: string;
      readonly label: string;
      readonly mark: ConclusionMark;
      /** スレッドと有効な決定の数（点の大きさに使う） */
      readonly weight: number;
    }
  | { readonly kind: 'chapter'; readonly id: string; readonly label: string; readonly chapter: string };

/** 線：論点どうしの関連（向きは保存した向き）か、章と論点（chapter） */
export interface MapEdge {
  readonly from: number;
  readonly to: number;
  readonly type: LinkType | 'chapter';
  readonly note: string;
}

/**
 * 図：論点（view の順＝ID の順）と章（名前の順。章の無い論点は「その他」に入れない＝章の点を作らない）を点に、
 * 関連（出る向きと入る向きを、保存した向きの 1 本に）と章の所属を線に（同じ線は 1 本）
 */
export function issueMap(view: View): { nodes: MapNode[]; edges: MapEdge[] } {
  const index = new Map<string, number>();
  const nodes: MapNode[] = [];
  for (const issue of view.issues) {
    index.set(issue.id, nodes.length);
    nodes.push({
      kind: 'issue',
      id: issue.id,
      label: issue.title,
      mark: conclusionMark(issue),
      weight: issue.counts.threads + issue.counts.active,
    });
  }
  const chapters = [...new Set(view.issues.flatMap((i) => (i.chapter === null ? [] : [i.chapter])))].sort((a, b) =>
    a.localeCompare(b, 'ja'),
  );
  for (const c of chapters) {
    index.set(`chapter:${c}`, nodes.length);
    nodes.push({ kind: 'chapter', id: `chapter:${c}`, label: chapterLabel(c), chapter: c });
  }

  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  const add = (fromId: string, toId: string, type: MapEdge['type'], note: string) => {
    const from = index.get(fromId);
    const to = index.get(toId);
    const key = `${fromId}>${toId}>${type}`;
    if (from === undefined || to === undefined || from === to || seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, type, note });
  };
  for (const issue of view.issues) {
    for (const l of issue.links) {
      if (l.dir === 'out') add(issue.id, l.issue, l.type, l.note);
      else add(l.issue, issue.id, l.type, l.note);
    }
  }
  for (const issue of view.issues) if (issue.chapter !== null) add(`chapter:${issue.chapter}`, issue.id, 'chapter', '');
  return { nodes, edges };
}
