// 決まり（facts）：置き換え済み・見直し中の導き方（保存しない）・論点の決まり・結論を決まりに分けたか・書き出し（facts コマンド）。
// 書き出しはチーム（社内）向け：メモ・notes は入れない。相手に渡す export には決まりを入れない（設計原則 F）。
import { byId, type FactId, type IssueId } from './ids';
import type { Config, Fact, FactState, Issue, State, ViewFact } from './model';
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

/** 未決の食い違いの論点：raise_conflict が立て、まだ確定していない・閉じていない・保留でない */
export const isOpenConflict = (issue: Issue): boolean =>
  issue.conflict !== null && issue.status === 'open' && issue.conclusion?.state !== 'approved';

/** 見直し中の決まり → その食い違いの論点（未決の食い違いの論点の決まり。複数なら ID の若い論点）。有効かどうかは見ない */
export function reviewIndex(state: State): Map<FactId, IssueId> {
  const out = new Map<FactId, IssueId>();
  for (const issue of Object.values(state.issues).sort(byId))
    if (isOpenConflict(issue)) for (const id of issue.conflict?.facts ?? []) if (!out.has(id)) out.set(id, issue.id);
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

/** 論点の有効だった決まりのうち、別の論点（か論点なし）から出た有効な決まりに置き換えられたもの（ID の順） */
export function replacedElsewhere(state: State, issue: string): { readonly fact: Fact; readonly by: Fact }[] {
  const superseded = supersededIndex(state);
  return factsOf(state, issue).flatMap((fact) => {
    const by = fact.status === 'active' ? state.facts[superseded.get(fact.id) ?? ''] : undefined;
    return by && by.issue !== issue ? [{ fact, by }] : [];
  });
}

/**
 * 確定した結論を、まだ決まりに分けていない：結論を確定した時刻から、その論点の決まり（候補・有効・却下・取り消しのどれでも）が 1 つも作られていない。
 * 人が候補を全部却下したら、この結論から決まりは要らないとみなす（AI の番に戻さない。出し直してほしければ人が AI に頼む）。
 * 確定し直す（見直し・直して確定）と、また分ける（置き換える決まりの候補を出す）。ただし、この論点の最後の決まりのあとに
 * 別の論点の決まりがこの論点の決まりを置き換えた（その見直しで確定し直した）なら、もう分けてある（置き換えた先が決まり）
 */
export function needsFacts(state: State, issue: Issue): boolean {
  const c = issue.conclusion;
  if (c?.state !== 'approved' || c.decidedAt === null) return false;
  const at = Date.parse(c.decidedAt);
  const facts = factsOf(state, issue.id);
  if (facts.some((f) => Date.parse(f.created) >= at)) return false;
  const last = Math.max(...facts.map((f) => Date.parse(f.created)));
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
