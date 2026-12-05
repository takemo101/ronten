// 決まりの op：AI は候補を出すだけ（propose_fact）。人が承認すると有効になり、直す・却下・取り消し・承認を元に戻すのも人。
// 人が画面で書いた決まり（add_fact）は、そのまま有効（出どころと文を取り込みに残し、その全文を根拠にする）。

import { factStateOf, supersededIndex, writtenFactSource } from '../facts';
import { factId } from '../ids';
import { clip, FACT_STATE_LABELS, issueLabel } from '../labels';
import type { Evidence, Fact, FactStatus, HumanOp, State } from '../model';
import { fail, ok, type Result } from '../result';
import { intakePath, parseVirtualPath, wholeTextEvidence } from '../virtual';
import { addIntake } from './answer';
import { quoted } from './changes';
import type { HumanApplyContext } from './context';
import { defineRef, findFact, findIssue } from './refs';
import { type AiSteps, type HumanRun, type HumanSteps, replaceTags, resolveAll, touch, touchByHuman } from './run';

/** 合意した相手をそろえる：確認先の名前（別名は名前に）。社内の確認先と null は社内だけ（null） */
function agreedOf(v: string | null, ctx: HumanApplyContext): Result<string | null, string> {
  if (v === null) return ok(null);
  const party = ctx.normalizeParty(v);
  if (!party.ok) return party;
  return ok(party.value === ctx.internalParty ? null : party.value);
}

function kindOf(v: string | undefined, ctx: HumanApplyContext): Result<string, string> {
  const kind = v ?? ctx.factKinds[0] ?? '';
  return ctx.factKinds.includes(kind)
    ? ok(kind)
    : fail(`区分「${kind}」は設定の factKinds にありません（使える区分：${ctx.factKinds.join('・')}）`);
}

/** 根拠に回答（answer:A-…）があれば、その確認事項の確認先（最初の回答の）。無ければ null（社内だけ） */
function agreedFromEvidence(s: State, evidence: readonly Evidence[], ctx: HumanApplyContext): string | null {
  for (const e of evidence) {
    const target = parseVirtualPath(e.path);
    if (target?.kind !== 'answer') continue;
    const party = s.items[s.answers[target.id]?.item ?? '']?.party ?? null;
    return party === ctx.internalParty ? null : party;
  }
  return null;
}

export const factAiSteps: Pick<AiSteps, 'propose_fact'> = {
  propose_fact: (run, op) => {
    const { s, ctx } = run;
    const issue = op.issue ? findIssue(s, op.issue, true, run.refs) : ok(null);
    if (!issue.ok) return issue;
    const kind = kindOf(op.kind, ctx);
    if (!kind.ok) return kind;
    const superseded = supersededIndex(s);
    for (const id of op.supersedes) {
      const old = s.facts[id];
      if (!old) return fail(`置き換える決まり ${id} がありません`);
      const state = factStateOf(old, superseded);
      if (state !== 'active')
        return fail(`置き換えられるのは有効な決まりだけです（${id} は${FACT_STATE_LABELS[state]}）`);
    }
    const evidence = resolveAll(run, op.evidence);
    if (!evidence.ok) return evidence;
    const agreed =
      op.agreedWith === undefined ? ok(agreedFromEvidence(s, evidence.value, ctx)) : agreedOf(op.agreedWith, ctx);
    if (!agreed.ok) return agreed;
    const id = factId(s.seq.fact + 1);
    const ref = defineRef(run.refs, op.ref, id);
    if (!ref.ok) return ref;
    s.seq.fact += 1;
    s.facts[id] = {
      id,
      text: op.text,
      ext: op.ext ?? null,
      kind: kind.value,
      agreedWith: agreed.value,
      agreedAt: op.agreedAt ?? null,
      issue: issue.value?.id ?? null,
      tags: replaceTags(s, op.tags ?? []),
      evidence: evidence.value,
      supersedes: [...new Set(op.supersedes)],
      status: 'proposed',
      by: 'ai',
      reason: null,
      created: ctx.now,
      updated: ctx.now,
      decidedAt: null,
    };
    const change = `${issue.value ? issueLabel(issue.value) : '論点なし'}に決まりの候補 ${id} を出した：${quoted(op.text)}`;
    if (issue.value) touch(run, issue.value, change);
    return ok([change]);
  },
};

type BatchOp = Extract<HumanOp, { op: 'approve_facts' | 'undo_facts' }>;
type OneOp = Extract<HumanOp, { op: 'reject_fact' | 'retire_fact' }>;

/** 状態を変える人の op：前の状態 → 次の状態 */
const MOVES: Readonly<Record<(BatchOp | OneOp)['op'], { readonly need: FactStatus; readonly to: FactStatus }>> = {
  approve_facts: { need: 'proposed', to: 'active' },
  undo_facts: { need: 'active', to: 'proposed' },
  reject_fact: { need: 'proposed', to: 'rejected' },
  retire_fact: { need: 'active', to: 'retired' },
};

/** その状態の決まりか（違えば、何の op にどの状態が要るかのエラー） */
function factIn(s: State, id: string, op: (BatchOp | OneOp)['op']): Result<Fact, string> {
  const found = findFact(s, id);
  if (!found.ok) return found;
  const { need } = MOVES[op];
  return found.value.status === need
    ? found
    : fail(`${id} は${FACT_STATE_LABELS[found.value.status]}です（${op} は${FACT_STATE_LABELS[need]}の決まりだけ）`);
}

/** 承認・承認を元に戻す：どれか 1 つでも状態が違えば、どれも変えない */
function moveBatch(run: HumanRun, op: BatchOp): Result<null, string> {
  const facts: Fact[] = [];
  const errors: string[] = [];
  for (const id of new Set(op.facts)) {
    const r = factIn(run.s, id, op.op);
    if (r.ok) facts.push(r.value);
    else errors.push(...r.errors);
  }
  if (errors.length) return fail(...errors);
  for (const fact of facts) {
    fact.status = MOVES[op.op].to;
    fact.decidedAt = op.op === 'approve_facts' ? run.ctx.now : null;
    touchByHuman(run, fact.issue, fact);
  }
  return ok(null);
}

function moveOne(run: HumanRun, op: OneOp): Result<null, string> {
  const found = factIn(run.s, op.fact, op.op);
  if (!found.ok) return found;
  const fact = found.value;
  fact.status = MOVES[op.op].to;
  fact.reason = op.reason?.trim() || null;
  touchByHuman(run, fact.issue, fact);
  return ok(null);
}

const factText = (s: State, id: string): string => quoted(s.facts[id]?.text ?? '');
const reasonText = (reason: string | undefined): string => (reason?.trim() ? `（理由：${clip(reason, 60)}）` : '');
/** 経緯を書く論点：最初の決まりの論点（論点なしは null） */
const factIssue = (s: State, id: string | undefined): string | null =>
  id === undefined ? null : (s.facts[id]?.issue ?? null);

export const factHumanSteps: Pick<
  HumanSteps,
  'add_fact' | 'approve_facts' | 'undo_facts' | 'edit_fact' | 'reject_fact' | 'retire_fact'
> = {
  add_fact: {
    apply: ({ s, ctx }, op) => {
      const kind = kindOf(op.kind, ctx);
      if (!kind.ok) return kind;
      const agreed = agreedOf(op.agreedWith ?? null, ctx);
      if (!agreed.ok) return agreed;
      const id = factId(s.seq.fact + 1);
      // 出どころと文を、書いたとおりに取り込みに残す（だれが・いつ・どこで、をたどれる）。AI が振り分けるものではないので読み終えた扱い
      const source = writtenFactSource(op);
      const intake = addIntake(s, {
        label: `決まり ${id} の出どころ（人が画面で書いた）`,
        text: source,
        at: ctx.now,
        read: true,
        letter: null,
      });
      s.seq.fact += 1;
      s.facts[id] = {
        id,
        text: op.text,
        ext: null,
        kind: kind.value,
        agreedWith: agreed.value,
        agreedAt: op.agreedAt ?? null,
        issue: null,
        tags: [],
        evidence: [wholeTextEvidence(intakePath(intake.id), source)],
        supersedes: [],
        status: 'active',
        by: 'human',
        reason: null,
        created: ctx.now,
        updated: ctx.now,
        decidedAt: ctx.now,
      };
      return ok(null);
    },
    describe: (s, op) =>
      `人が決まり ${factId(s.seq.fact)} を書いた：${factText(s, factId(s.seq.fact))}（出どころ：${clip(op.source, 60)}）`,
    issue: () => null,
  },
  approve_facts: {
    apply: moveBatch,
    describe: (s, op) => {
      const ids = [...new Set(op.facts)];
      return ids.length === 1
        ? `${ids[0]} を決まりにした：${factText(s, ids[0] ?? '')}`
        : `決まりの候補 ${ids.length} 件を承認した（${ids.join('・')}）`;
    },
    issue: (s, op) => factIssue(s, op.facts[0]),
  },
  // 承認の押し間違い：候補に戻す（承認した時刻を消す）
  undo_facts: {
    apply: moveBatch,
    describe: (_s, op) => `${[...new Set(op.facts)].join('・')} の承認を元に戻した（候補に戻した）`,
    issue: (s, op) => factIssue(s, op.facts[0]),
  },
  edit_fact: {
    apply: (run, op) => {
      const found = findFact(run.s, op.fact);
      if (!found.ok) return found;
      const fact = found.value;
      if (fact.status !== 'proposed' && fact.status !== 'active')
        return fail(`${fact.id} は${FACT_STATE_LABELS[fact.status]}です（直せるのは候補・有効な決まりだけ）`);
      const kind = op.kind === undefined ? ok(fact.kind) : kindOf(op.kind, run.ctx);
      if (!kind.ok) return kind;
      const agreed = op.agreedWith === undefined ? ok(fact.agreedWith) : agreedOf(op.agreedWith, run.ctx);
      if (!agreed.ok) return agreed;
      fact.text = op.text;
      fact.kind = kind.value;
      fact.agreedWith = agreed.value;
      fact.by = 'human';
      touchByHuman(run, fact.issue, fact);
      return ok(null);
    },
    describe: (s, op) => `${op.fact} を直した：${factText(s, op.fact)}`,
    issue: (s, op) => factIssue(s, op.fact),
  },
  reject_fact: {
    apply: moveOne,
    describe: (s, op) => `決まりの候補 ${op.fact} を却下した：${factText(s, op.fact)}${reasonText(op.reason)}`,
    issue: (s, op) => factIssue(s, op.fact),
  },
  // 有効だったものが間違っていた：無効にする（置き換えていた古い決まりは、また有効になる）
  retire_fact: {
    apply: moveOne,
    describe: (s, op) => `決まり ${op.fact} を無効にした：${factText(s, op.fact)}${reasonText(op.reason)}`,
    issue: (s, op) => factIssue(s, op.fact),
  },
};
