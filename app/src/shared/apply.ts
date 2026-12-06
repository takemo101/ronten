// op の適用（純粋）：状態の写しを直して返す。資料の照合・確認先・今のハッシュ・時刻は ctx から受ける。
// 1 つでも失敗したら、状態は返さない（呼び出し元は何も書かない）。
// 領域ごとの適用は ops/*.ts。ここは op の種類 → 適用の表を組み、列と受信箱を回す。

import { byId, type IssueId } from './ids';
import type { AiOp, ApplyInput, HumanOp, RoundRecord, State } from './model';
import { answerAiSteps, answerHumanSteps } from './ops/answer';
import { conclusionAiSteps, conclusionHumanSteps } from './ops/conclusion';
import { conflictAiSteps, conflictHumanSteps } from './ops/conflict';
import type { AiApplyContext, Applied, HumanApplyContext } from './ops/context';
import { factAiSteps, factHumanSteps } from './ops/fact';
import { issueAiSteps, issueHumanSteps } from './ops/issue';
import { itemAiSteps, itemHumanSteps } from './ops/item';
import { letterAiSteps, letterHumanSteps } from './ops/letter';
import { linkAiSteps, linkHumanSteps } from './ops/link';
import { memoHumanSteps } from './ops/memo';
import { projectAiSteps, projectHumanSteps } from './ops/project';
import { mustIssue } from './ops/refs';
import { requestAiSteps, requestHumanSteps } from './ops/request';
import { ruleAiSteps, ruleHumanSteps } from './ops/rule';
import type { AiRun, AiSteps, HumanStep, HumanSteps, Step } from './ops/run';
import { tagHumanSteps } from './ops/tag';
import { fail, ok, type Result } from './result';

// 種類 → 適用の表。op を足して適用を忘れると、型エラーになる
const aiSteps: AiSteps = {
  ...issueAiSteps,
  ...itemAiSteps,
  ...answerAiSteps,
  ...conclusionAiSteps,
  ...linkAiSteps,
  ...requestAiSteps,
  ...ruleAiSteps,
  ...projectAiSteps,
  ...letterAiSteps,
  ...factAiSteps,
  ...conflictAiSteps,
};

const humanSteps: HumanSteps = {
  ...issueHumanSteps,
  ...itemHumanSteps,
  ...conclusionHumanSteps,
  ...tagHumanSteps,
  ...answerHumanSteps,
  ...linkHumanSteps,
  ...memoHumanSteps,
  ...requestHumanSteps,
  ...ruleHumanSteps,
  ...projectHumanSteps,
  ...letterHumanSteps,
  ...factHumanSteps,
  ...conflictHumanSteps,
};

// 表は種類ごとに型を絞っているので、引くときだけ op の和で受ける
const aiStepOf = (op: AiOp) => aiSteps[op.op] as (run: AiRun, op: AiOp) => Step;
const humanStepOf = (op: HumanOp) => humanSteps[op.op] as HumanStep<HumanOp>;

/** 受信箱の 1 件の op が経緯を書く論点（null は除く） */
function entryIssues(state: State, entry: State['inbox'][number]): string[] {
  const r = humanStepOf(entry.op).issue(state, entry.op, entry.at);
  return (typeof r === 'string' || r === null ? [r] : r).filter((id): id is string => id !== null);
}

// ---------- AI の op ----------

/** AI の op の列を適用する。往復の番号（`seq.round`）を 1 進める */
export function applyAiOps(state: State, ops: readonly AiOp[], ctx: AiApplyContext): Result<Applied, string> {
  const s = structuredClone(state);
  s.seq.round += 1;
  const run: AiRun = { s, ctx, round: s.seq.round, refs: new Map() };
  const errors: string[] = [];
  const changes: string[] = [];
  ops.forEach((op, i) => {
    const r = aiStepOf(op)(run, op);
    if (r.ok) changes.push(...r.value);
    else errors.push(...r.errors.map((e) => `ops[${i}]（${op.op}）：${e}`));
  });
  return errors.length ? fail(...errors) : ok({ state: s, changes });
}

/** `apply` の標準入力：op の列と、人への一言（ベルのメッセージにする） */
export function applyAiInput(state: State, input: ApplyInput, ctx: AiApplyContext): Result<Applied, string> {
  const ops: AiOp[] = input.message?.trim() ? [...input.ops, { op: 'message', text: input.message.trim() }] : input.ops;
  return applyAiOps(state, ops, ctx);
}

// ---------- 人の op ----------

/** 人の op の変更の文。`at` は適用した時刻（適用した直後の状態で作る） */
export const describeHumanOp = (state: State, op: HumanOp, at: string): string =>
  humanStepOf(op).describe(state, op, at);

/**
 * 人の op を 1 つ適用する。すぐ状態に反映し、受信箱（inbox）にも積む。変更の文は適用した直後に作って一緒に積む
 * （あとの op で状態が変わっても、画面と往復の記録の文は、適用したときの文のまま）。
 * `read_messages`（ベルを既読にするだけ）は、AI に伝えることがないので、受信箱に積まない。
 */
export function applyHumanOp(state: State, op: HumanOp, ctx: HumanApplyContext): Result<Applied, string> {
  const s = structuredClone(state);
  const r = humanStepOf(op).apply({ s, ctx }, op);
  if (!r.ok) return r;
  if (op.op === 'read_messages') return ok({ state: s, changes: [] });
  const change = describeHumanOp(s, op, ctx.now);
  s.inbox.push({ at: ctx.now, op, change });
  return ok({ state: s, changes: [change] });
}

/** 受信箱の変更の文 */
export const inboxChanges = (state: State): string[] => state.inbox.map((e) => e.change);

/** 受信箱の op が触った論点（ID の順・重ねない）。未分類の質問だけの op は入らない */
export function inboxIssues(state: State): IssueId[] {
  const ids = new Set(state.inbox.flatMap((e) => entryIssues(state, e)));
  return Object.values(state.issues)
    .filter((issue) => ids.has(issue.id))
    .sort(byId)
    .map((issue) => issue.id);
}

/** 受信箱を 1 つの往復にして空にする（エージェントの `pull` が呼ぶ）。関わる論点の経緯にも書く */
export function sendInbox(
  state: State,
  message: string | undefined,
  now: string,
): Result<{ state: State; round: RoundRecord }, string> {
  const text = message?.trim() ?? '';
  if (state.inbox.length === 0 && !text) return fail('送る変更も一言もありません');
  const s = structuredClone(state);
  s.seq.round += 1;
  const n = s.seq.round;
  const changes = inboxChanges(s);
  for (const entry of s.inbox)
    for (const id of entryIssues(s, entry))
      mustIssue(s, id).log.push({ at: entry.at, by: 'human', text: entry.change, round: n });
  const round: RoundRecord = {
    n,
    by: 'human',
    at: now,
    ops: s.inbox.map((e) => e.op),
    message: text || null,
    changes,
  };
  s.inbox = [];
  return ok({ state: s, round });
}
