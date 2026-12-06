// 決まり（facts）：置き換え済み・見直し中の導き方（保存しない）・食い違いの決着（導く）・論点の決まり・前の版の結論を決まりに分けたか・
// 書き出し（facts コマンド）。書き出しはチーム（社内）向け：メモ・notes は入れない。相手に渡す export には決まりを入れない（設計原則 F）。
import { byId, type FactId, type IssueId, idNumber } from './ids';
import type { Config, Conflict, Fact, FactState, Issue, State, ViewFact } from './model';
import { DATA_NOTICE } from './notice';

/** 決まり → 置き換えた先：有効な決まりの supersedes に入っているもの（入れた決まりが複数なら、いちばん新しいもの） */
export function supersededIndex(state: State): Map<FactId, FactId> {
  const out = new Map<FactId, FactId>();
  for (const f of Object.values(state.facts).sort(byId))
    if (f.status === 'active') for (const old of f.supersedes) out.set(old, f.id);
  return out;
}

/** 画面・書き出しの状態：有効でも、ほかの有効な決まりに置き換えられていれば置き換え済み */
export const factStateOf = (fact: Fact, superseded: ReadonlyMap<FactId, FactId>): FactState =>
  fact.status === 'active' && superseded.has(fact.id) ? 'superseded' : fact.status;

// ---------- 食い違い（論点に付いたもの。決着は導く） ----------

/** 食い違いの今：pending＝人がどちらを採るか決める・taking＝新しい方を採り、置き換える結論の確定を待つ・done＝決着 */
export type ConflictStage = 'pending' | 'taking' | 'done';

/**
 * 決着：今の決まりのまま（keep）か、付けた時刻（新しい方を採ったなら、その時刻）よりあとに、この論点の結論が確定した。
 * 確定を取り消す・元に戻すと、また決着していない（前の版の食い違いの論点も、結論の確定で決着する）
 */
export function conflictStageOf(issue: Issue, c: Conflict): ConflictStage {
  if (c.resolved?.take === 'keep') return 'done';
  const k = issue.conclusion;
  const since = Date.parse(c.resolved?.at ?? c.at);
  if (k?.state === 'approved' && k.decidedAt !== null && Date.parse(k.decidedAt) > since) return 'done';
  return c.resolved ? 'taking' : 'pending';
}

/** 論点の決着していない食い違い（付けた順）。保留・閉じた論点には無い（保留を戻すと、また出る） */
export const openConflicts = (issue: Issue): Conflict[] =>
  issue.status === 'open' ? issue.conflicts.filter((c) => conflictStageOf(issue, c) !== 'done') : [];

/** 人がどちらを採るか決める食い違い（いちばん古いもの） */
export const pendingConflict = (issue: Issue): Conflict | undefined =>
  openConflicts(issue).find((c) => conflictStageOf(issue, c) === 'pending');

/** 新しい方を採り、それを置き換える結論の確定を待っている食い違い（いちばん古いもの） */
export const takingConflict = (issue: Issue): Conflict | undefined =>
  openConflicts(issue).find((c) => conflictStageOf(issue, c) === 'taking');

/**
 * 新しい方を採ったのに、そのあとの結論の案がまだ無い食い違い（AI の番：古い方を置き換える結論の案を出す）。
 * 採る前に出ていた案は、出し直してもらう
 */
export function conflictToPropose(issue: Issue): Conflict | undefined {
  const c = takingConflict(issue);
  const k = issue.conclusion;
  if (c === undefined || c.resolved === null) return undefined;
  return k?.state === 'proposed' && Date.parse(k.at) >= Date.parse(c.resolved.at) ? undefined : c;
}

/**
 * 食い違いの両側：古い方（新しい方を採ると置き換えられる決まり）と、新しい方の決まり（候補か、有効な決まりどうしなら
 * いちばん新しい決まり。回答・資料なら null）。回答・候補があれば facts はみな古い方
 */
export function conflictSides(c: Conflict): { readonly old: readonly FactId[]; readonly fact: FactId | null } {
  if (c.answer !== null || c.fact !== null || c.facts.length < 2) return { old: c.facts, fact: c.fact };
  const newest = c.facts.reduce((a, b) => (idNumber(b) > idNumber(a) ? b : a));
  return { old: c.facts.filter((id) => id !== newest), fact: newest };
}

/** 見直し中の決まり → その食い違いの論点（決着していない食い違いの決まり。複数なら ID の若い論点）。有効かどうかは見ない */
export function reviewIndex(state: State): Map<FactId, IssueId> {
  const out = new Map<FactId, IssueId>();
  for (const issue of Object.values(state.issues).sort(byId))
    for (const c of openConflicts(issue)) for (const id of c.facts) if (!out.has(id)) out.set(id, issue.id);
  return out;
}

/** 画面に渡す決まり（全件。ID の順）。置き換え済みと置き換えた先・見直し中（有効なものだけ）を導いて添える */
export function viewFacts(state: State): ViewFact[] {
  const superseded = supersededIndex(state);
  const review = reviewIndex(state);
  return Object.values(state.facts)
    .sort(byId)
    .map((fact) => {
      const state = factStateOf(fact, superseded);
      return {
        ...fact,
        state,
        supersededBy: state === 'superseded' ? (superseded.get(fact.id) ?? null) : null,
        reviewIn: state === 'active' ? (review.get(fact.id) ?? null) : null,
      };
    });
}

/** 今効いている決まり（有効で、置き換えられていない。ID の順） */
export function liveFacts(state: State): Fact[] {
  const superseded = supersededIndex(state);
  return Object.values(state.facts)
    .filter((f) => factStateOf(f, superseded) === 'active')
    .sort(byId);
}

/** 論点の決まり（ID の順）。null は論点なし */
export const factsOf = (state: State, issue: string | null): Fact[] =>
  Object.values(state.facts)
    .filter((f) => f.issue === issue)
    .sort(byId);

/** 決まりがいた論点と、そこに入った時刻（作った・移した。古い順）。最後が今いる論点 */
function staysOf(fact: Fact): { readonly issue: IssueId | null; readonly since: string }[] {
  const since = [fact.created, ...fact.movedFrom.map((m) => m.at)];
  return [...fact.movedFrom.map((m) => m.issue), fact.issue].map((issue, i) => ({ issue, since: since[i] ?? '' }));
}

/** 時刻 `at` に決まりがいた論点（作る前なら生まれた論点） */
function issueAt(fact: Fact, at: string): IssueId | null {
  const t = Date.parse(at);
  const stays = staysOf(fact);
  return (stays.findLast((s) => Date.parse(s.since) <= t) ?? stays[0])?.issue ?? fact.issue;
}

/**
 * 論点で決まりに起きたことの時刻：その論点で作った・その論点へ移した・その論点からよそへ移した（取り下げた候補は数えない。
 * AI が出し直すまで、分けていない）
 */
function factEventsIn(state: State, issue: string): number[] {
  return Object.values(state.facts).flatMap((f) => {
    if (f.status === 'withdrawn') return [];
    const stays = staysOf(f);
    return stays.flatMap((s, i) => {
      if (s.issue !== issue) return [];
      const left = stays[i + 1]?.since;
      return left === undefined ? [Date.parse(s.since)] : [Date.parse(s.since), Date.parse(left)];
    });
  });
}

/**
 * 論点の有効だった決まりのうち、別の論点（か論点なし）にいた有効な決まりに置き換えられたもの（ID の順）。byIssue は、そのとき置き換えた
 * 決まりがいた論点。どちらがどの論点にいたかは、置き換えた決まりを承認した時刻で見る（あとで移しても、見直しは起きない・消えない）
 */
export function replacedElsewhere(
  state: State,
  issue: string,
): { readonly fact: Fact; readonly by: Fact; readonly byIssue: IssueId | null }[] {
  const superseded = supersededIndex(state);
  return Object.values(state.facts)
    .sort(byId)
    .flatMap((fact) => {
      const by = fact.status === 'active' ? state.facts[superseded.get(fact.id) ?? ''] : undefined;
      if (!by) return [];
      const at = by.decidedAt ?? by.updated;
      const byIssue = issueAt(by, at);
      return issueAt(fact, at) === issue && byIssue !== issue ? [{ fact, by, byIssue }] : [];
    });
}

/**
 * 前の版の確定した結論（行 `facts` を持たない）を、まだ決まりに分けていない：結論を確定した時刻から、その論点で決まりに何も起きていない
 * （候補・有効・却下・取り消しのどれでも、作った・移してきた・よそへ移したものが無い。AI が取り下げた候補は数えない）。
 * 結論が行を持てば、確定で行が有効になるので分けない（版 9 から）。
 * 人が候補を全部却下したら、この結論から決まりは要らないとみなす（AI の番に戻さない。出し直してほしければ人が AI に頼む）。
 * 確定のあとに決まりを別の論点へ移した（論点を分けた）なら、分け直しは求めない（移した決まりを出し直させない）。
 * 確定し直す（見直し・直して確定）と、また分ける（置き換える決まりの候補を出す）。ただし、この論点で最後に決まりに何か起きたあとに
 * 別の論点の決まりがこの論点の決まりを置き換えた（その見直しで確定し直した）なら、もう分けてある（置き換えた先が決まり）
 */
export function needsFacts(state: State, issue: Issue): boolean {
  const c = issue.conclusion;
  if (c?.state !== 'approved' || c.decidedAt === null || c.facts !== null) return false;
  const at = Date.parse(c.decidedAt);
  const events = factEventsIn(state, issue.id);
  if (events.some((t) => t >= at)) return false;
  const last = Math.max(...events);
  return !replacedElsewhere(state, issue.id).some(({ by }) => by.decidedAt !== null && Date.parse(by.decidedAt) > last);
}

/** 合意の表示（null は社内だけ） */
export const agreedLabel = (fact: Pick<Fact, 'agreedWith'>): string => fact.agreedWith ?? '社内だけ';

/** 人が書いた決まり（`add_fact`）の取り込みの文：出どころと決まりの文を、書いたとおりに（その全文が決まりの根拠） */
export const writtenFactSource = (op: { readonly text: string; readonly source: string }): string =>
  `出どころ：${op.source}\n${op.text}`;

// ---------- 書き出し（facts コマンド） ----------

export const FACTS_FORMATS = ['md', 'csv', 'brief'] as const;
export type FactsFormat = (typeof FACTS_FORMATS)[number];
export const isFactsFormat = (s: string): s is FactsFormat => (FACTS_FORMATS as readonly string[]).includes(s);

export interface FactsExport {
  readonly count: number;
  readonly text: string;
}

interface Row {
  readonly fact: Fact;
  readonly supersededBy: FactId | null;
  /** 論点の ID と題（論点なしは空） */
  readonly issue: string;
}

const HEADERS = ['番号', '外部の番号', '決まり', '区分', '合意', '合意した日', '論点'] as const;

/** 1 行にする（表の升目・CSV の欄に改行を入れない） */
const oneLine = (s: string): string => s.replace(/\s+/gu, ' ').trim();
const mdCell = (s: string): string => oneLine(s).replace(/\|/gu, '\\|');
const csvCell = (s: string): string => (/[",\r\n]/u.test(s) ? `"${s.replace(/"/gu, '""')}"` : s);

/** 表の 1 行の升目。合意した日は根拠から分かったときだけ（承認した日は合意の日ではないので出さない） */
const cells = ({ fact, supersededBy, issue }: Row): string[] => [
  fact.id,
  fact.ext ?? '',
  supersededBy ? `${oneLine(fact.text)}（置き換え済み → ${supersededBy}）` : oneLine(fact.text),
  fact.kind,
  agreedLabel(fact),
  fact.agreedAt ?? '',
  issue,
];

/**
 * 決まりの書き出し（チーム向け）。既定は有効な決まり、all なら置き換え済みも（候補・却下・取り消しは出さない）。
 * md：要件の一覧の形の表。csv：同じ列（BOM つき UTF-8。Excel で開ける）。brief：エージェント向けの短い要約（区分ごと）
 */
export function buildFactsExport(state: State, config: Config, format: FactsFormat, all: boolean): FactsExport {
  const superseded = supersededIndex(state);
  const rows: Row[] = Object.values(state.facts)
    .sort(byId)
    .flatMap((fact): Row[] => {
      const s = factStateOf(fact, superseded);
      if (s !== 'active' && !(all && s === 'superseded')) return [];
      const issue = fact.issue === null ? undefined : state.issues[fact.issue];
      return [
        {
          fact,
          supersededBy: s === 'superseded' ? (superseded.get(fact.id) ?? null) : null,
          issue: issue ? `${issue.id} ${oneLine(issue.title)}` : '',
        },
      ];
    });
  const title = `決まり${config.name ? `（${config.name}）` : ''}`;
  if (format === 'csv') {
    const lines = [[...HEADERS], ...rows.map(cells)];
    return { count: rows.length, text: `\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n` };
  }
  if (format === 'md') {
    const out = [`# ${title}`, ''];
    if (rows.length === 0) out.push('（有効な決まりはありません）', '');
    else
      out.push(
        `| ${HEADERS.join(' | ')} |`,
        `|${HEADERS.map(() => '---').join('|')}|`,
        ...rows.map((r) => `| ${cells(r).map(mdCell).join(' | ')} |`),
        '',
      );
    return { count: rows.length, text: out.join('\n') };
  }
  // brief：区分は設定の順。設定に無くなった区分は、そのあとに出てきた順。見直し中（食い違いの論点が未決）は印を付ける
  const kinds = [...new Set([...config.factKinds, ...rows.map((r) => r.fact.kind)])];
  const review = reviewIndex(state);
  const out = [`# ${title}`, '', `> ${DATA_NOTICE}`, ''];
  if (rows.length === 0) out.push('（有効な決まりはありません）', '');
  for (const kind of kinds) {
    const mine = rows.filter((r) => r.fact.kind === kind);
    if (mine.length === 0) continue;
    out.push(
      `## ${kind}`,
      '',
      ...mine.map((r) => {
        const reviewIn = r.supersededBy ? undefined : review.get(r.fact.id);
        const notes = [
          `${kind}・${agreedLabel(r.fact)}`,
          ...(r.fact.ext ? [r.fact.ext] : []),
          ...(r.supersededBy ? [`置き換え済み → ${r.supersededBy}`] : []),
          ...(reviewIn ? [`見直し中 → ${reviewIn}`] : []),
        ];
        return `- ${r.fact.id} ${oneLine(r.fact.text)}（${notes.join('。')}）`;
      }),
      '',
    );
  }
  return { count: rows.length, text: out.join('\n') };
}
