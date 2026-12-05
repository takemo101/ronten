// op の適用の 1 回分（AI の op の列・人の op 1 つ）の形と、領域のモジュールが使う照合・値・書き込み。
// 領域ごとの適用は、op の種類 → 適用の表（AiSteps・HumanSteps）にし、型で網羅させる。
// 参照の引き方は refs.ts、変更の文の部品は changes.ts。
import { withdrawnReplyOf } from '../answers';
import { ANSWER_ID, INTAKE_ID } from '../ids';
import type { AiOp, Evidence, EvidenceInput, HumanOp, Issue, Item, Letter, State } from '../model';
import { fail, ok, type Result } from '../result';
import { knownTags, mergeTags } from '../tags';
import { answerPath, intakePath, parseVirtualPath, resolveVirtual } from '../virtual';
import type { AiApplyContext, HumanApplyContext } from './context';
import { issueOfItem, mustIssue, mustItem, realId } from './refs';

/** 1 つの op の結果：変更の文 */
export type Step = Result<string[], string>;

export interface AiRun {
  readonly s: State;
  readonly ctx: AiApplyContext;
  /** この適用の往復の番号 */
  readonly round: number;
  /** `@ref` → 採番した ID（論点・確認事項・回答で 1 つの名前空間） */
  readonly refs: Map<string, string>;
}

export interface HumanRun {
  readonly s: State;
  readonly ctx: HumanApplyContext;
}

export type AiSteps = {
  readonly [K in AiOp['op']]: (run: AiRun, op: Extract<AiOp, { op: K }>) => Step;
};

/**
 * 人の op 1 種類の扱い：適用・変更の文（適用したあとの状態で作る）・経緯を書く論点（null は書かない。移すときは移す前と先の両方）。
 * `at` は適用した時刻
 */
export interface HumanStep<O extends HumanOp> {
  readonly apply: (run: HumanRun, op: O) => Result<null, string>;
  readonly describe: (state: State, op: O, at: string) => string;
  readonly issue: (state: State, op: O, at: string) => string | null | readonly (string | null)[];
}

export type HumanSteps = {
  readonly [K in HumanOp['op']]: HumanStep<Extract<HumanOp, { op: K }>>;
};

// ---------- 値 ----------

export function partyOf(
  v: string | null | undefined,
  ctx: HumanApplyContext,
): Result<string | null | undefined, string> {
  if (v === undefined || v === null) return ok(v);
  return ctx.normalizeParty(v);
}

/** タグを置き換える（案件にある表示形にそろえる） */
export const replaceTags = (s: State, tags: readonly string[]): string[] => mergeTags([], tags, knownTags(s));

/**
 * 根拠を照合する。ronten の中の文（`intake:`・`answer:`）は、この適用の途中の状態で照合する
 * （同じ op の列で足した取り込み・記録した回答も `intake:@ref`・`answer:@ref` で引ける）。資料のファイルは ctx（store）が照合する。
 */
export function resolveEvidence(run: AiRun, input: EvidenceInput): Result<Evidence, string> {
  const target = parseVirtualPath(input.path);
  if (target === undefined) return run.ctx.resolveEvidence(input);
  if (!target.id.startsWith('@')) {
    // 人が取り消した返事（とその回答）は、根拠にしない
    const withdrawn = withdrawnReplyOf(run.s, input.path);
    if (withdrawn) return fail(`${input.path} は、人が取り消した返事 ${withdrawn.id} です（根拠に引かない）`);
    return resolveVirtual(run.s, input);
  }
  if (target.kind === 'intake') {
    const real = realId(target.id, run.refs, INTAKE_ID, '取り込み');
    return real.ok ? resolveVirtual(run.s, { ...input, path: intakePath(real.value) }) : real;
  }
  const real = realId(target.id, run.refs, ANSWER_ID, '回答');
  return real.ok ? resolveVirtual(run.s, { ...input, path: answerPath(real.value) }) : real;
}

export function resolveAll(run: AiRun, inputs: readonly EvidenceInput[]): Result<Evidence[], string> {
  const out: Evidence[] = [];
  const errors: string[] = [];
  for (const input of inputs) {
    const r = resolveEvidence(run, input);
    if (r.ok) out.push(r.value);
    else errors.push(...r.errors);
  }
  return errors.length ? fail(...errors) : ok(out);
}

// ---------- 書き込み ----------

/** AI の op が論点に触れた：更新の時刻と、経緯への記録 */
export function touch(run: AiRun, issue: Issue, text: string): void {
  issue.updated = run.ctx.now;
  issue.log.push({ at: run.ctx.now, by: 'ai', text, round: run.round });
}

/** AI の op が確認事項に触れた：論点があれば経緯に書く */
export function touchItem(run: AiRun, item: Item, text: string): void {
  item.updated = run.ctx.now;
  const issue = issueOfItem(run.s, item);
  if (issue) touch(run, issue, text);
}

/**
 * 人の op が触れた：変えた確認事項・文と、その論点（null は未分類）の更新の時刻を進める（論点の「放置」の札に効く）。
 * 経緯は、受信箱を往復にするときに書く
 */
export function touchByHuman(run: HumanRun, issue: string | null, ...touched: readonly { updated: string }[]): void {
  for (const t of touched) t.updated = run.ctx.now;
  if (issue !== null) mustIssue(run.s, issue).updated = run.ctx.now;
}

/** 人が質問を相手に送った：送った時刻を付けて「返事待ち」にする */
export function markAsked(run: HumanRun, item: Item): void {
  item.askedAt = run.ctx.now;
  item.status = 'asking';
  touchByHuman(run, item.issue, item);
}

/** 送り済みを戻した：まだ送っていない案に戻す */
export function unmarkAsked(run: HumanRun, item: Item): void {
  item.askedAt = null;
  item.status = 'open';
  touchByHuman(run, item.issue, item);
}

/** 人が相手に出す文を送った：入れた質問のうち、未決の案だけを返事待ちにする */
export function sendLetter(run: HumanRun, letter: Letter): void {
  letter.state = 'sent';
  letter.askedAt = run.ctx.now;
  touchByHuman(run, letter.issue, letter);
  for (const id of letter.items) {
    const item = mustItem(run.s, id);
    if (item.status === 'open') markAsked(run, item);
  }
}

export function moveItem(s: State, item: Item, to: Issue | null, now: string): void {
  const from = issueOfItem(s, item);
  if (from) from.updated = now;
  if (to) to.updated = now;
  item.issue = to ? to.id : null;
  item.updated = now;
}
