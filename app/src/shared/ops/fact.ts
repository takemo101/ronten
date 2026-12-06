// 決まりの op：AI は候補を出す（propose_fact）・自分の候補を承認の前に取り下げる（withdraw_fact。理由つき）・別の論点へ移す（move_fact）。
// 人が承認すると有効になり、直す・却下・取り消し・承認を元に戻すのは人。移すのは人もできる。
// 人が画面で書いた決まり（add_fact）は、そのまま有効（出どころと文を取り込みに残し、その全文を根拠にする）。
// 結論の案の行（propose_conclusion の facts）も、ここの addFactLine で同じ検査をして作る（確定・却下は結論の op）。

import { factStateOf, supersededIndex, writtenFactSource } from '../facts';
import { factId, type IssueId } from '../ids';
import { clip, FACT_STATE_LABELS, issueLabel } from '../labels';
import type { Evidence, Fact, FactLineInput, FactStatus, HumanOp, Issue, State } from '../model';
import { fail, ok, type Result } from '../result';
import { intakePath, parseVirtualPath, wholeTextEvidence } from '../virtual';
import { addIntake } from './answer';
import { quoted } from './changes';
import type { HumanApplyContext } from './context';
import { defineRef, findFact, findIssue, mustIssue } from './refs';
import {
  type AiRun,
  type AiSteps,
  type HumanRun,
  type HumanSteps,
  replaceTags,
  resolveAll,
  touch,
  touchByHuman,
} from './run';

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

/** 決まりの論点の表示（null は論点なし） */
const factPlace = (issue: Issue | null): string => (issue ? issueLabel(issue) : '論点なし');

/** 移せる決まり：候補・有効（置き換え済みも）。却下・無効・取り下げは移さない */
const MOVABLE: readonly FactStatus[] = ['proposed', 'active'];

/** 移した決まり：移す前にいた論点（null は論点なし）→ 決まりの ID（移した順） */
type Moved = Map<IssueId | null, string[]>;

function groupMove(out: Moved, from: IssueId | null, id: string): void {
  out.set(from, [...(out.get(from) ?? []), id]);
}

/**
 * 決まりを別の論点へ移す（AI・人で同じ）：どれか 1 つでも移せなければ、どれも移さない。今いる論点への移しも失敗。
 * 移す前にいた論点と時刻を movedFrom に残す（区分・合意・根拠・状態・supersedes は変えない）
 */
function moveFacts(
  s: State,
  ids: readonly string[],
  to: Issue | null,
  now: string,
  refs?: ReadonlyMap<string, string>,
): Result<Moved, string> {
  const facts: Fact[] = [];
  const errors: string[] = [];
  for (const id of ids) {
    const found = findFact(s, id, refs);
    if (!found.ok) {
      errors.push(...found.errors);
      continue;
    }
    const fact = found.value;
    if (facts.includes(fact)) continue;
    if (!MOVABLE.includes(fact.status))
      errors.push(
        `${fact.id} は${FACT_STATE_LABELS[fact.status]}です（移せるのは候補・有効・置き換え済みの決まりだけ）`,
      );
    else if (fact.issue === (to?.id ?? null)) errors.push(`${fact.id} は、もう${factPlace(to)}にあります`);
    else facts.push(fact);
  }
  if (errors.length) return fail(...errors);
  const moved: Moved = new Map();
  for (const fact of facts) {
    if (fact.issue !== null) mustIssue(s, fact.issue).updated = now;
    groupMove(moved, fact.issue, fact.id);
    fact.movedFrom.push({ issue: fact.issue, at: now });
    fact.issue = to?.id ?? null;
    fact.updated = now;
  }
  if (to) to.updated = now;
  return ok(moved);
}

/** 人の op が時刻 `at` に移した決まり：移した記録から引く（受信箱を往復にするまでに、また移しても取り違えない） */
function movedAt(s: State, ids: readonly string[], at: string): Moved {
  const out: Moved = new Map();
  for (const id of new Set(ids)) {
    const move = s.facts[id]?.movedFrom.findLast((m) => m.at === at);
    if (move) groupMove(out, move.issue, id);
  }
  return out;
}

/** 移した変更の文：移す前の論点ごとに「決まり D-0101・D-0102 を I-033「…」から I-099「…」へ移した」 */
const moveChange = (s: State, from: IssueId | null, ids: readonly string[], to: string | null): string =>
  `決まり ${ids.join('・')} を${factPlace(from === null ? null : mustIssue(s, from))}から${factPlace(to === null ? null : mustIssue(s, to))}へ移した`;

/**
 * 決まりの 1 行を検査して足す（propose_fact と結論の案の行で同じ）：区分・置き換える決まり（今効いているものだけ）・根拠・合意。
 * status は候補（proposed）か結論の案の行（draft）。issue は生まれた論点（null は論点なし）
 */
export function addFactLine(
  run: AiRun,
  line: FactLineInput,
  issue: Issue | null,
  status: 'proposed' | 'draft',
  ref?: string,
): Result<Fact, string> {
  const { s, ctx } = run;
  const kind = kindOf(line.kind, ctx);
  if (!kind.ok) return kind;
  const superseded = supersededIndex(s);
  for (const id of line.supersedes) {
    const old = s.facts[id];
    if (!old) return fail(`置き換える決まり ${id} がありません`);
    const state = factStateOf(old, superseded);
    if (state !== 'active')
      return fail(`置き換えられるのは有効な決まりだけです（${id} は${FACT_STATE_LABELS[state]}）`);
  }
  const evidence = resolveAll(run, line.evidence);
  if (!evidence.ok) return evidence;
  const agreed =
    line.agreedWith === undefined ? ok(agreedFromEvidence(s, evidence.value, ctx)) : agreedOf(line.agreedWith, ctx);
  if (!agreed.ok) return agreed;
  const id = factId(s.seq.fact + 1);
  const defined = defineRef(run.refs, ref, id);
  if (!defined.ok) return defined;
  s.seq.fact += 1;
  const fact: Fact = {
    id,
    text: line.text,
    ext: line.ext ?? null,
    kind: kind.value,
    agreedWith: agreed.value,
    agreedAt: line.agreedAt ?? null,
    issue: issue?.id ?? null,
    movedFrom: [],
    tags: replaceTags(s, line.tags ?? []),
    evidence: evidence.value,
    supersedes: [...new Set(line.supersedes)],
    status,
    by: 'ai',
    reason: null,
    created: ctx.now,
    updated: ctx.now,
    decidedAt: null,
  };
  s.facts[id] = fact;
  return ok(fact);
}

export const factAiSteps: Pick<AiSteps, 'propose_fact' | 'move_fact' | 'withdraw_fact'> = {
  propose_fact: (run, op) => {
    const issue = op.issue ? findIssue(run.s, op.issue, true, run.refs) : ok(null);
    if (!issue.ok) return issue;
    const added = addFactLine(run, op, issue.value, 'proposed', op.ref);
    if (!added.ok) return added;
    const change = `${issue.value ? issueLabel(issue.value) : '論点なし'}に決まりの候補 ${added.value.id} を出した：${quoted(op.text)}`;
    if (issue.value) touch(run, issue.value, change);
    return ok([change]);
  },

  // 論点を分けたとき：決まりを出し直さずに移す。移す前の論点と移した先の、両方の経緯に書く
  move_fact: (run, op) => {
    const to = op.issue === null ? ok(null) : findIssue(run.s, op.issue, true, run.refs);
    if (!to.ok) return to;
    const moved = moveFacts(run.s, op.facts, to.value, run.ctx.now, run.refs);
    if (!moved.ok) return moved;
    const changes: string[] = [];
    for (const [from, ids] of moved.value) {
      const change = moveChange(run.s, from, ids, to.value?.id ?? null);
      if (from !== null) touch(run, mustIssue(run.s, from), change);
      if (to.value) touch(run, to.value, change);
      changes.push(change);
    }
    return ok(changes);
  },

  // 承認の前に、自分の候補を取り下げる（重複・出し直し・誤り）。どれか 1 つでも候補でなければ、どれも取り下げない
  withdraw_fact: (run, op) => {
    const facts: Fact[] = [];
    const errors: string[] = [];
    for (const id of op.facts) {
      const found = findFact(run.s, id, run.refs);
      if (!found.ok) errors.push(...found.errors);
      else if (found.value.status !== 'proposed')
        errors.push(
          `${found.value.id} は${FACT_STATE_LABELS[found.value.status]}です（取り下げられるのは、承認の前の候補だけ。人が却下した候補・有効な決まりは取り下げない）`,
        );
      else if (!facts.includes(found.value)) facts.push(found.value);
    }
    if (errors.length) return fail(...errors);
    return ok(facts.map((fact) => withdraw(run, fact, op.reason)));
  },
};

/** 候補に「取り下げた」の印を付ける（消さない。理由と時刻）。変更の文を返し、決まりの論点の経緯にも書く */
function withdraw(run: AiRun, fact: Fact, reason: string): string {
  fact.status = 'withdrawn';
  fact.reason = reason;
  fact.updated = run.ctx.now;
  const change = `AI が候補 ${fact.id}${quoted(fact.text, 40)}を取り下げた：${clip(reason, 80)}`;
  if (fact.issue !== null) touch(run, mustIssue(run.s, fact.issue), change);
  return change;
}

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
  'add_fact' | 'approve_facts' | 'undo_facts' | 'edit_fact' | 'reject_fact' | 'retire_fact' | 'move_fact'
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
        movedFrom: [],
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
  move_fact: {
    apply: ({ s, ctx }, op) => {
      const to = op.issue === null ? ok(null) : findIssue(s, op.issue, true);
      if (!to.ok) return to;
      const moved = moveFacts(s, op.facts, to.value, ctx.now);
      return moved.ok ? ok(null) : moved;
    },
    // 移した時刻（at）の記録から引く（受信箱を往復にするまでに、また移しても取り違えない）
    describe: (s, op, at) =>
      [...movedAt(s, op.facts, at)].map(([from, ids]) => moveChange(s, from, ids, op.issue)).join('。'),
    // 経緯は、移す前の論点と移した先の両方に書く
    issue: (s, op, at) => [...new Set([...movedAt(s, op.facts, at).keys(), op.issue])],
  },
};
