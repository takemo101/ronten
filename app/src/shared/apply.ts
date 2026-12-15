// op の適用（純粋）：状態の写しを直して返す。資料の照合・今の版・時刻は ctx から受ける。
// 1 つでも失敗したら、状態は返さない（呼び出し元は何も書かない）。
// 領域ごとの適用は ops/*.ts。ここは op の種類 → 適用の表を組み、列と受信箱を回す。
import { byId, type IssueId, type MaterialId } from './ids';
import type { AiOp, ApplyInput, HumanOp, RoundRecord, State } from './model';
import { conclusionAiSteps, conclusionHumanSteps } from './ops/conclusion';
import type { AiApplyContext, Applied, HumanApplyContext } from './ops/context';
import { conversationHumanSteps } from './ops/conversation';
import { decisionAiSteps, decisionHumanSteps } from './ops/decision';
import { issueAiSteps, issueHumanSteps } from './ops/issue';
import { linkAiSteps, linkHumanSteps } from './ops/link';
import { materialAiSteps, materialHumanSteps } from './ops/material';
import { messageAiSteps, messageHumanSteps } from './ops/message';
import { personAiSteps, personHumanSteps } from './ops/person';
import { projectAiSteps } from './ops/project';
import type { AiRun, AiSteps, HumanStep, HumanSteps, Step } from './ops/run';
import { threadAiSteps, threadHumanSteps } from './ops/thread';
import { trashAiSteps, trashHumanSteps } from './ops/trash';
import { fail, ok, type Result } from './result';

// 種類 → 適用の表。op を足して適用を忘れると、型エラーになる
const aiSteps: AiSteps = {
  ...personAiSteps,
  ...issueAiSteps,
  ...linkAiSteps,
  ...threadAiSteps,
  ...messageAiSteps,
  ...decisionAiSteps,
  ...conclusionAiSteps,
  ...projectAiSteps,
  ...materialAiSteps,
  ...trashAiSteps,
};

const humanSteps: HumanSteps = {
  ...decisionHumanSteps,
  ...conclusionHumanSteps,
  ...messageHumanSteps,
  ...personHumanSteps,
  ...issueHumanSteps,
  ...linkHumanSteps,
  ...threadHumanSteps,
  ...materialHumanSteps,
  ...trashHumanSteps,
  ...conversationHumanSteps,
};

// 表は種類ごとに型を絞っているので、引くときだけ op の和で受ける
const aiStepOf = (op: AiOp) => aiSteps[op.op] as (run: AiRun, op: AiOp) => Step;
const humanStepOf = (op: HumanOp) => humanSteps[op.op] as HumanStep<HumanOp>;

// ---------- AI の op ----------

/** AI の op の列を順に適用する（`@ref` は同じ列で付けた ref）。往復の番号（`seq.round`）を 1 進める */
export function applyAiOps(state: State, ops: readonly AiOp[], ctx: AiApplyContext): Result<Applied, string> {
  const s = structuredClone(state);
  s.seq.round += 1;
  const run: AiRun = { s, ctx, round: s.seq.round, refs: new Map(), writes: new Map() };
  const errors: string[] = [];
  const changes: string[] = [];
  ops.forEach((op, i) => {
    const r = aiStepOf(op)(run, op);
    if (r.ok) changes.push(...r.value);
    else errors.push(...r.errors.map((e) => `ops[${i}]（${op.op}）：${e}`));
  });
  return errors.length ? fail(...errors) : ok({ state: s, changes, materialWrites: run.writes });
}

/** `apply` の標準入力。往復に添える一言は、往復の記録に書く（store） */
export const applyAiInput = (state: State, input: ApplyInput, ctx: AiApplyContext): Result<Applied, string> =>
  applyAiOps(state, input.ops, ctx);

// ---------- 人の op ----------

/** 人の op の変更の文。`at` は適用した時刻（適用した直後の状態で作る） */
const describeHumanOp = (state: State, op: HumanOp, at: string): string => humanStepOf(op).describe(state, op, at);

/**
 * 人の op を 1 つ適用する。すぐ状態に反映し、受信箱（inbox）にも積む。変更の文は適用した直後に作って一緒に積む
 * （あとの op で状態が変わっても、画面と往復の記録の文は、適用したときの文のまま）。
 * by はホストで受けた op のだれ（`host pull` が渡す。受信箱の 1 件に付く）
 */
export function applyHumanOp(state: State, op: HumanOp, ctx: HumanApplyContext, by?: string): Result<Applied, string> {
  const s = structuredClone(state);
  const writes = new Map<MaterialId, string | null>();
  const r = humanStepOf(op).apply({ s, ctx, writes }, op);
  if (!r.ok) return r;
  const change = describeHumanOp(s, op, ctx.now);
  s.inbox.push(by === undefined ? { at: ctx.now, op, change } : { at: ctx.now, op, change, by });
  return ok({ state: s, changes: [change], materialWrites: writes });
}

/** 受信箱の変更の文 */
export const inboxChanges = (state: State): string[] => state.inbox.map((e) => e.change);

/** 受信箱の op が触った論点（op の論点・スレッドの論点・決定の論点。開いている・削除していない論点を ID の順に、重ねない） */
export function inboxIssues(state: State): IssueId[] {
  const ids = new Set(state.inbox.flatMap((e) => humanStepOf(e.op).issues(state, e.op, e.at)));
  return Object.values(state.issues)
    .filter((issue) => ids.has(issue.id) && issue.status === 'open' && issue.deleted === null)
    .sort(byId)
    .map((issue) => issue.id);
}

/** 受信箱を 1 つの往復にして空にする（エージェントの `pull` が呼ぶ）。送るものが何も無ければエラー */
export function sendInbox(
  state: State,
  message: string | undefined,
  now: string,
): Result<{ state: State; round: RoundRecord }, string> {
  const text = message?.trim() ?? '';
  if (state.inbox.length === 0 && !text) return fail('送る変更も一言もありません');
  const s = structuredClone(state);
  s.seq.round += 1;
  const hosted = s.inbox.some((e) => e.by !== undefined);
  const round: RoundRecord = {
    n: s.seq.round,
    by: 'human',
    at: now,
    ops: s.inbox.map((e) => e.op),
    message: text || null,
    changes: inboxChanges(s),
    ...(hosted ? { hostBy: s.inbox.map((e) => e.by ?? null) } : {}),
  };
  s.inbox = [];
  return ok({ state: s, round });
}
