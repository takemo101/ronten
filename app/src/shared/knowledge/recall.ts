// recall：近い論点と、今効いている決まりを引く。外へ通信せず、呼ぶたびに状態から索引を作る（保存しない）。
// 点数：問いと論点の文の、文字の 2-gram の重なり ＋ タグの一致 ＋ 段階（確定を上に）。置き換えられた論点は下げ、
// 関連の 1 歩先も候補に足す（点数は元の半分）。決まりは 1 文なので、問いと決まりの重なり（両方向の平均）＋ タグの一致で、下限以上だけ。

import { answersOf, issueAnswers, itemsOf } from '../answers';
import { agreedLabel, liveFacts } from '../facts';
import { byId, type FactId, type IssueId, idNumber } from '../ids';
import { clip, issueLabel, LINK_LABELS, PHASE_LABELS, VIA_LABELS } from '../labels';
import { linkIndex } from '../links';
import type { Config, Fact, Issue, Phase, State } from '../model';
import { DATA_NOTICE } from '../notice';
import { phaseOf } from '../progress';
import { fail, ok, type Result } from '../result';
import { tagKey } from '../tags';

export interface RecallOptions {
  readonly query?: string;
  readonly tags?: readonly string[];
  /** この論点に近いもの（題・ひとこと・結論を問いにし、タグも足す。この論点自身は除く） */
  readonly issue?: string;
  readonly limit?: number;
}

export interface RecallHit {
  readonly id: string;
  readonly title: string;
  readonly phase: Phase;
  readonly score: number;
  /** match：問い・タグに当たった。link：当たった論点の関連の 1 歩先 */
  readonly via: 'match' | 'link';
}

/** recall で当たった決まり（今効いているもの） */
export interface RecallFact {
  readonly id: FactId;
  readonly text: string;
  readonly issue: IssueId | null;
  readonly score: number;
}

const DEFAULT_LIMIT = 8;
/** 題・ひとこと・結論に当たったときの上乗せ（本文全体の重なりに対して） */
const HEAD_WEIGHT = 0.5;
const PHASE_BONUS: Readonly<Partial<Record<Phase, number>>> = { settled: 0.3, review: 0.1 };
/** 置き換えられた（supersedes の先の）論点の点数に掛ける */
const SUPERSEDED_FACTOR = 0.3;
const LINK_FACTOR = 0.5;
/** 決まりが関係するとみなす点数の下限（文字の重なりの平均・タグの一致。どちらも 0〜1） */
const FACT_MIN = 0.25;
/** 質問に添える関係する決まり・食い違いの確認に並べる近い決まりの数 */
const RELATED_FACTS = 3;

/** 文字の 2-gram（NFKC・小文字・空白除き）。1 文字の文はその文字 */
function grams(text: string): Set<string> {
  const chars = [...text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')];
  if (chars.length === 1) return new Set(chars);
  const out = new Set<string>();
  for (let i = 0; i + 1 < chars.length; i += 1) out.add(`${chars[i]}${chars[i + 1]}`);
  return out;
}

/** 問いの 2-gram のうち、文にあるものの割合 */
function coverage(query: ReadonlySet<string>, doc: ReadonlySet<string>): number {
  if (query.size === 0) return 0;
  let hit = 0;
  for (const g of query) if (doc.has(g)) hit += 1;
  return hit / query.size;
}

/** 論点の文（題・ひとこと・結論・理由・わかっていること・確認事項・回答） */
function issueTexts(state: State, issue: Issue): { head: string; all: string; tags: Set<string> } {
  const head = [issue.title, issue.gist, issue.conclusion?.text ?? ''].join('\n');
  const items = itemsOf(state, issue.id);
  const answers = issueAnswers(state, issue.id);
  const all = [
    head,
    issue.conclusion?.why ?? '',
    ...issue.decided.map((d) => d.text),
    ...items.map((i) => i.text),
    ...answers.map((a) => a.text),
  ].join('\n');
  return { head, all, tags: new Set([...issue.tags, ...items.flatMap((i) => i.tags)].map(tagKey)) };
}

/** 問い：文の 2-gram・タグの鍵・近さの元の論点・数の上限 */
interface Query {
  readonly grams: ReadonlySet<string>;
  readonly wanted: ReadonlySet<string>;
  readonly base: Issue | undefined;
  readonly limit: number;
}

function queryOf(state: State, opts: RecallOptions): Result<Query, string> {
  const base = opts.issue === undefined ? undefined : state.issues[opts.issue];
  if (opts.issue !== undefined && !base) return fail(`論点 ${opts.issue} がありません`);
  const queryText = [
    opts.query?.trim() ?? '',
    base ? [base.title, base.gist, base.conclusion?.text ?? ''].join('\n') : '',
  ]
    .join('\n')
    .trim();
  const wanted = new Set([...(opts.tags ?? []), ...(base?.tags ?? [])].map(tagKey).filter((k) => k.length > 0));
  if (!queryText && wanted.size === 0) return fail('問い（query）・タグ・論点（issue）のどれかを指定してください');
  const limit = opts.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) return fail('limit は 1 以上の整数にしてください');
  return ok({ grams: grams(queryText), wanted, base, limit });
}

/** 決まりの点数：問いと決まりの文の重なり（両方向の平均。短い 1 文どうしでも長い問いでも偏らない）＋ タグの一致の割合 */
function factScore(
  query: ReadonlySet<string>,
  wanted: ReadonlySet<string>,
  doc: ReadonlySet<string>,
  tags: ReadonlySet<string>,
): number {
  let tagHits = 0;
  for (const k of wanted) if (tags.has(k)) tagHits += 1;
  return (coverage(query, doc) + coverage(doc, query)) / 2 + (wanted.size ? tagHits / wanted.size : 0);
}

interface FactDoc {
  readonly fact: Fact;
  readonly grams: ReadonlySet<string>;
  readonly tags: ReadonlySet<string>;
}

const factDocs = (facts: readonly Fact[]): FactDoc[] =>
  facts.map((fact) => ({ fact, grams: grams(fact.text), tags: new Set(fact.tags.map(tagKey)) }));

/** 点数の高い順（同点は ID の順）に、下限以上を上限まで */
function topFacts(
  docs: readonly FactDoc[],
  query: ReadonlySet<string>,
  wanted: ReadonlySet<string>,
  limit: number,
): RecallFact[] {
  return docs
    .map(({ fact, grams: doc, tags }) => ({
      id: fact.id,
      text: fact.text,
      issue: fact.issue,
      score: Math.round(factScore(query, wanted, doc, tags) * 1000) / 1000,
    }))
    .filter((h) => h.score >= FACT_MIN)
    .sort((a, b) => b.score - a.score || idNumber(a.id) - idNumber(b.id))
    .slice(0, limit);
}

/** 文とタグ → 近い決まり（点数の高い順に最大 3）。skip が true の決まりは除く */
export type NearFacts = (text: string, tags: readonly string[], skip?: (id: FactId) => boolean) => RecallFact[];

/**
 * 文とタグに近い決まりを引く関数（質問に関係する決まり・食い違いの確認の近い決まり）。live は今効いている決まり。索引は 1 度だけ作る
 */
export function nearFactsFinder(live: readonly Fact[]): NearFacts {
  const docs = factDocs(live);
  return (text, tags, skip) => {
    const pool = skip ? docs.filter((d) => !skip(d.fact.id)) : docs;
    return pool.length === 0 ? [] : topFacts(pool, grams(text), new Set(tags.map(tagKey)), RELATED_FACTS);
  };
}

/** 質問の文とタグ → 関係する決まり（点数の高い順に最大 3） */
export type RelatedFacts = (text: string, tags: readonly string[]) => FactId[];

/** 質問（文とタグ）に関係する決まりを引く関数（画面の「関係する決まり」） */
export function relatedFactsFinder(live: readonly Fact[]): RelatedFacts {
  const near = nearFactsFinder(live);
  return (text, tags) => near(text, tags).map((h) => h.id);
}

/** 問いに近い、今効いている決まり（近さの元の論点の決まりは除く） */
export function recallFacts(state: State, opts: RecallOptions): Result<RecallFact[], string> {
  const q = queryOf(state, opts);
  if (!q.ok) return q;
  const { base } = q.value;
  const docs = factDocs(liveFacts(state).filter((f) => base === undefined || f.issue !== base.id));
  return ok(topFacts(docs, q.value.grams, q.value.wanted, q.value.limit));
}

export function recall(state: State, opts: RecallOptions): Result<RecallHit[], string> {
  const q = queryOf(state, opts);
  if (!q.ok) return q;
  const { base, wanted, limit } = q.value;
  const query = q.value.grams;
  const candidates = Object.values(state.issues)
    .filter((i) => i.status !== 'closed' && i.id !== base?.id)
    .sort(byId);
  const superseded = new Set(
    Object.values(state.issues)
      .filter((i) => i.status !== 'closed')
      .flatMap((i) => i.links.filter((l) => l.type === 'supersedes').map((l) => l.to)),
  );
  const phases = new Map(candidates.map((i) => [i.id, phaseOf(state, i)] as const));
  const scores = new Map<IssueId, { score: number; via: RecallHit['via'] }>();
  for (const issue of candidates) {
    const texts = issueTexts(state, issue);
    const doc = grams(texts.all);
    // 長い論点ほど当たりやすいので、長さで少しだけ割る（割りすぎない）
    const text =
      coverage(query, doc) / (1 + Math.log10(1 + doc.size / 500)) + HEAD_WEIGHT * coverage(query, grams(texts.head));
    let tagHits = 0;
    for (const k of wanted) if (texts.tags.has(k)) tagHits += 1;
    const matched = text + (wanted.size ? tagHits / wanted.size : 0);
    if (matched <= 0) continue;
    const bonus = PHASE_BONUS[phases.get(issue.id) ?? 'fresh'] ?? 0;
    const score = (matched + bonus) * (superseded.has(issue.id) ? SUPERSEDED_FACTOR : 1);
    scores.set(issue.id, { score, via: 'match' });
  }
  // 関連の 1 歩先（保存した関連・派生・前提）
  const links = linkIndex(state);
  const linked = new Map<IssueId, number>();
  for (const [id, { score }] of scores)
    for (const link of links.get(id) ?? []) {
      if (scores.has(link.issue) || link.issue === base?.id || !phases.has(link.issue)) continue;
      const half = score * LINK_FACTOR * (superseded.has(link.issue) ? SUPERSEDED_FACTOR : 1);
      linked.set(link.issue, Math.max(linked.get(link.issue) ?? 0, half));
    }
  for (const [id, score] of linked) scores.set(id, { score, via: 'link' });

  const hits: RecallHit[] = [];
  for (const [id, { score, via }] of scores) {
    const issue = state.issues[id];
    const phase = phases.get(id);
    if (issue && phase) hits.push({ id, title: issue.title, phase, score: Math.round(score * 1000) / 1000, via });
  }
  hits.sort((a, b) => b.score - a.score || byId(a, b));
  return ok(hits.slice(0, limit));
}

/** recall の結果を、AI が読む Markdown に */
export function buildRecall(
  state: State,
  config: Config,
  opts: RecallOptions,
): Result<{ hits: RecallHit[]; facts: RecallFact[]; digest: string }, string> {
  const found = recall(state, opts);
  if (!found.ok) return found;
  const hits = found.value;
  const nearFacts = recallFacts(state, opts);
  if (!nearFacts.ok) return nearFacts;
  const live = liveFacts(state);
  const factLine = (f: Fact): string =>
    `- 決まり ${f.id}（${f.kind}・${agreedLabel(f)}${f.ext ? `・${f.ext}` : ''}）：${f.text}`;
  const asked = [
    opts.query?.trim() ? `問い「${opts.query.trim()}」` : '',
    opts.tags?.length ? `タグ ${opts.tags.map((t) => `「${t}」`).join('・')}` : '',
    opts.issue ? `${opts.issue} に近いもの` : '',
  ].filter(Boolean);
  const out: string[] = [
    `# ronten recall${config.name ? `：${config.name}` : ''}`,
    '',
    `> ${DATA_NOTICE}`,
    '',
    `引いたもの：${asked.join('・')}`,
    '',
  ];
  if (hits.length === 0) out.push('（近い論点はありません）', '');
  const links = linkIndex(state);
  for (const hit of hits) {
    const issue = state.issues[hit.id];
    if (!issue) continue;
    out.push(
      `## ${issueLabel(issue)}（${PHASE_LABELS[hit.phase]}・点数 ${hit.score}${hit.via === 'link' ? '・関連から' : ''}）`,
      '',
    );
    if (issue.tags.length) out.push(`- タグ：${issue.tags.join('・')}`);
    if (issue.gist) out.push(`- ひとこと：${issue.gist}`);
    const c = issue.conclusion;
    if (c && c.state !== 'rejected') {
      out.push(`- 結論（${c.state === 'approved' ? '確定' : '案'}）：${c.text}`);
      if (c.why) out.push(`  - 理由：${c.why}`);
      if (c.premises.length) out.push(`  - 前提：${c.premises.join('・')}`);
      for (const r of c.risks) out.push(`  - 残るリスク：${r}`);
    }
    for (const d of issue.decided) out.push(`- わかっていること：${d.text}`);
    for (const f of live) if (f.issue === issue.id) out.push(factLine(f));
    for (const item of itemsOf(state, issue.id))
      for (const a of answersOf(state, item.id))
        out.push(
          `- 回答 ${a.id}（${item.id}「${clip(item.text, 40)}」・${VIA_LABELS[a.via]}${a.from ? `・${a.from}` : ''}）：「${clip(a.text, 160)}」`,
        );
    for (const link of links.get(issue.id) ?? [])
      out.push(
        `- ${LINK_LABELS[link.type]}${link.dir === 'out' ? '→' : '←'} ${link.issue}「${clip(link.title, 30)}」${link.note ? `：${clip(link.note, 60)}` : ''}`,
      );
    out.push('');
  }
  // 当たった論点の決まりは、その論点の下に出した。ほか（論点なし・当たらなかった論点）の近い決まり
  const shown = new Set(hits.map((h) => h.id));
  const facts = nearFacts.value;
  const others = facts.flatMap((h) => {
    const f = state.facts[h.id];
    return f && (f.issue === null || !shown.has(f.issue)) ? [{ f, score: h.score }] : [];
  });
  if (others.length) {
    out.push('## 近い決まり', '');
    for (const { f, score } of others)
      out.push(`${factLine(f)}（${f.issue ? `${f.issue}・` : '論点なし・'}点数 ${score}）`);
    out.push('');
  }
  return ok({ hits, facts, digest: out.join('\n') });
}
