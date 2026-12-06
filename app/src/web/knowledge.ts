// ナレッジ：決まったことの一覧（論点ごとに、結論の要点と決まりの行）の絞り込みと、決まったことの図（論点・タグの点と線）。

import type { FactId } from '../shared/ids';
import { plainOf } from '../shared/markdown';
import type { View, ViewFact, ViewIssue } from '../shared/model';
import { isKnowledgePhase } from '../shared/progress';
import { tagKey } from '../shared/tags';
import { titledText } from './idText';
import { type Stage, stageOf } from './rooms';
import { fold, hasAllTags, matchesQuery } from './search';

/**
 * 決まりの状態（1 つ選ぶ）：有効・見直し中（有効のうち、食い違いの論点で見直している決まり）・候補・置き換え済み。
 * 社内だけは、合意の相手の選ぶ欄の 1 項目（同じ軸を 2 か所に置かない）
 */
export type FactShow = 'active' | 'review' | 'proposed' | 'superseded';

/** main は主な札（0 件でも出して薄く）。ほかはまれな札（あるときだけ） */
export const FACT_SHOWS: readonly { readonly value: FactShow; readonly label: string; readonly main: boolean }[] = [
  { value: 'active', label: '有効', main: true },
  { value: 'review', label: '見直し中', main: false },
  { value: 'proposed', label: '候補', main: false },
  { value: 'superseded', label: '置き換え済み', main: false },
];

export interface KnowledgeFilter {
  readonly text: string;
  readonly tags: readonly string[];
  readonly show: FactShow;
  /** 区分（null はすべて） */
  readonly kind: string | null;
  /** 合意の相手（null はすべて。`INTERNAL_ONLY` は社内だけ＝合意の相手が無い） */
  readonly party: string | null;
}

export const NO_KNOWLEDGE_FILTER: KnowledgeFilter = { text: '', tags: [], show: 'active', kind: null, party: null };

/** 「絞り込む」を出す決まりの数（これを超えたら。少ないうちは絞り込みを出さず、全部を見せる） */
export const FACT_FILTER_AFTER = 10;

/** 図を出す確定した論点の数（これ以上で。少ないうちの図は、決まっていない論点の点だけになる） */
export const MAP_FROM = 3;

/** 付いている条件の数（文字・有効以外の状態・区分・合意の相手・タグ） */
export const knowledgeFilterCount = (f: KnowledgeFilter): number =>
  (f.text.trim() ? 1 : 0) +
  (f.show === 'active' ? 0 : 1) +
  (f.kind === null ? 0 : 1) +
  (f.party === null ? 0 : 1) +
  f.tags.length;

/** 決まりがその札に入るか（見直し中は、有効のうちの一部） */
const inShow = (f: ViewFact, show: FactShow): boolean =>
  show === 'review' ? f.state === 'active' && f.reviewIn !== null : f.state === show;

/** 確定した論点（見直し中も、確定した結論を持つ）：ナレッジに入る段階 */
const inKnowledge = (issue: ViewIssue): boolean => isKnowledgePhase(issue.phase);

/**
 * 決まったことの頭に出すもの：「絞り込む」（一覧に出る決まりが `FACT_FILTER_AFTER` 件を超えたら）と、
 * 「一覧｜図」の切り替え（確定した論点が `MAP_FROM` 以上）
 */
export function knowledgeTools(view: View): { readonly filter: boolean; readonly map: boolean } {
  const facts = view.facts.filter((f) => FACT_SHOWS.some((s) => inShow(f, s.value))).length;
  return { filter: facts > FACT_FILTER_AFTER, map: view.issues.filter(inKnowledge).length >= MAP_FROM };
}

/** 合意の表示（null は社内だけ）。合意の相手で絞るときの「社内だけ」も、この語 */
export const INTERNAL_ONLY = '社内だけ';

/** 決まりが札以外の条件（文字・タグ・区分・相手）に合う。文字・タグは生まれた論点の題・タグも見る */
function factMatches(f: ViewFact, issue: ViewIssue | null, filter: KnowledgeFilter): boolean {
  if (filter.kind !== null && f.kind !== filter.kind) return false;
  if (filter.party !== null && (f.agreedWith ?? INTERNAL_ONLY) !== filter.party) return false;
  if (filter.tags.length > 0) {
    const keys = new Set([...f.tags, ...(issue?.tags ?? [])].map(tagKey));
    if (!filter.tags.every((t) => keys.has(tagKey(t)))) return false;
  }
  const q = fold(filter.text.trim());
  if (!q) return true;
  const hay = fold(
    [f.id, f.ext ?? '', f.text, f.kind, f.agreedWith ?? INTERNAL_ONLY, ...f.tags, issue?.title ?? ''].join('\n'),
  );
  return q.split(/\s+/u).every((word) => hay.includes(word));
}

/** 一覧のまとまり 1 つ：論点（null は論点なし）と、その決まり（空なら、決まりのまだ無い確定した論点：結論を出す） */
export interface KnowledgeGroup {
  readonly issue: ViewIssue | null;
  readonly facts: readonly ViewFact[];
}

/**
 * 決まったことの一覧：論点の順に、条件に合う決まりを持つ論点。札が「有効」で区分・相手を選んでいなければ、
 * 決まりのまだ無い確定した論点も（結論を出す）。最後に論点なしの決まり
 */
export function knowledgeGroups(view: View, filter: KnowledgeFilter): KnowledgeGroup[] {
  const issues = new Map(view.issues.map((i) => [i.id as string, i]));
  const byIssue = new Map<string | null, ViewFact[]>();
  for (const f of view.facts) {
    const issue = f.issue === null ? null : (issues.get(f.issue) ?? null);
    if (!inShow(f, filter.show) || !factMatches(f, issue, filter)) continue;
    const key = issue?.id ?? null;
    const list = byIssue.get(key);
    if (list) list.push(f);
    else byIssue.set(key, [f]);
  }
  const bare = filter.show === 'active' && filter.kind === null && filter.party === null;
  const groups = view.issues.flatMap((issue): KnowledgeGroup[] => {
    const facts = byIssue.get(issue.id) ?? [];
    if (facts.length > 0) return [{ issue, facts }];
    const settledOnly =
      bare &&
      inKnowledge(issue) &&
      issue.counts.facts === 0 &&
      hasAllTags(issue, filter.tags) &&
      matchesQuery(issue, filter.text);
    return settledOnly ? [{ issue, facts: [] }] : [];
  });
  const loose = byIssue.get(null);
  return loose ? [...groups, { issue: null, facts: loose }] : groups;
}

/** 札ごとの決まりの数（ほかの条件はそのまま） */
export function factShowCounts(view: View, filter: KnowledgeFilter): Record<FactShow, number> {
  const issues = new Map(view.issues.map((i) => [i.id as string, i]));
  const counts: Record<FactShow, number> = { active: 0, review: 0, proposed: 0, superseded: 0 };
  for (const f of view.facts) {
    if (!factMatches(f, f.issue === null ? null : (issues.get(f.issue) ?? null), filter)) continue;
    for (const s of FACT_SHOWS) if (inShow(f, s.value)) counts[s.value] += 1;
  }
  return counts;
}

/** 合意の相手の選ぶ欄の中身：決まりに出てくる相手（出てきた順）。合意の相手が無い決まりがあれば、最後に「社内だけ」 */
export const factParties = (view: View): string[] => {
  const parties = new Set(view.facts.flatMap((f) => (f.agreedWith === null ? [] : [f.agreedWith])));
  return view.facts.some((f) => f.agreedWith === null) ? [...parties, INTERNAL_ONLY] : [...parties];
};

/** 置き換えの履歴（新しい → 古い）：いちばん新しい決まりまで上り、置き換えた古い決まりを順にたどる。履歴が無ければ空 */
export function factHistory(view: View, fact: ViewFact): ViewFact[] {
  const byId = new Map(view.facts.map((f) => [f.id as string, f]));
  let newest = fact;
  const up = new Set<string>([fact.id]);
  while (newest.supersededBy !== null && !up.has(newest.supersededBy)) {
    const next = byId.get(newest.supersededBy);
    if (!next) break;
    up.add(next.id);
    newest = next;
  }
  const out: ViewFact[] = [];
  const seen = new Set<FactId>();
  const walk = (f: ViewFact) => {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    out.push(f);
    for (const id of f.supersedes) {
      const old = byId.get(id);
      if (old) walk(old);
    }
  };
  walk(newest);
  return out.length > 1 ? out : [];
}

/** 結論の要点（最初の段落の平文。中の ID は題に読み替える） */
export const conclusionGist = (view: View, text: string): string =>
  titledText(view, plainOf(text.trim().split(/\n\s*\n/u)[0] ?? ''));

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
