// 決定の op：案を出す・取り下げる（AI）、確定・元に戻す・決定ではない・取り消す・人が書く（人）。
// 根拠の発言（said）の中の文（quote）は照合してから入れる。確定で要件の番号を振り、元に戻しても番号は残す（再利用しない）。

import { normalizeForMatch } from '../evidence';
import {
  type DecisionId,
  decisionId,
  type IssueId,
  type MessageId,
  type PersonId,
  requirementLabel,
  type ThreadId,
} from '../ids';
import type { Decision, DecisionKind, Message, State, Thread } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText, quoted } from './changes';
import {
  defineRef,
  findDecision,
  findIssue,
  findMessage,
  findPerson,
  findThread,
  mustDecision,
  mustIssue,
  peopleOf,
} from './refs';
import type { AiSteps, HumanRun, HumanSteps, Step } from './run';

/** 根拠の発言：そのスレッドの、隠していない said */
function basisOf(
  s: State,
  thread: Thread,
  message: string,
  refs?: ReadonlyMap<string, string>,
): Result<Message, string> {
  const m = findMessage(s, message, refs);
  if (!m.ok) return m;
  if (m.value.thread !== thread.id) return fail(`${m.value.id} は ${thread.id} のメッセージではありません`);
  if (m.value.kind !== 'said') return fail(`${m.value.id} は発言（said）ではありません（決定の根拠は発言だけ）`);
  if (m.value.hidden) return fail(`${m.value.id} は隠れています（根拠にしない）`);
  return ok(m.value);
}

/** 決定の場所（論点・スレッド・根拠の発言）。スレッドを書けば論点はスレッドの論点 */
function placeOf(
  s: State,
  input: { issue?: string | null; thread?: string | null; message?: string | null },
  refs?: ReadonlyMap<string, string>,
): Result<{ issue: IssueId; thread: Thread | null; message: Message | null }, string> {
  if (input.thread === undefined || input.thread === null) {
    if (input.message !== undefined && input.message !== null)
      return fail('message を書くときは thread も書いてください');
    if (input.issue === undefined || input.issue === null) return fail('thread か issue を書いてください');
    const issue = findIssue(s, input.issue, refs);
    return issue.ok ? ok({ issue: issue.value.id, thread: null, message: null }) : issue;
  }
  const thread = findThread(s, input.thread, refs);
  if (!thread.ok) return thread;
  const t = thread.value;
  if (t.issue === null) return fail(`${t.id} は未分類のスレッドです（先に論点に振り分ける）`);
  if (input.issue !== undefined && input.issue !== null) {
    const issue = findIssue(s, input.issue, refs);
    if (!issue.ok) return issue;
    if (issue.value.id !== t.issue) return fail(`${t.id} は ${issue.value.id} ではなく ${t.issue} のスレッドです`);
  }
  const issue = findIssue(s, t.issue);
  if (!issue.ok) return issue;
  if (input.message === undefined || input.message === null)
    return ok({ issue: issue.value.id, thread: t, message: null });
  const m = basisOf(s, t, input.message, refs);
  return m.ok ? ok({ issue: issue.value.id, thread: t, message: m.value }) : m;
}

interface NewDecision {
  readonly issue: IssueId;
  readonly thread: ThreadId | null;
  readonly message: MessageId | null;
  readonly quote: string | null;
  readonly text: string;
  readonly kind: DecisionKind;
  readonly agreed: PersonId[];
  readonly replaces: DecisionId[];
  readonly by: Decision['by'];
}

function addDecision(s: State, d: NewDecision, now: string): Decision {
  s.seq.decision += 1;
  const decision: Decision = {
    ...d,
    id: decisionId(s.seq.decision),
    status: 'proposed',
    number: null,
    reason: null,
    created: now,
    updated: now,
    decidedAt: null,
  };
  s.decisions[decision.id] = decision;
  mustIssue(s, d.issue).updated = now;
  return decision;
}

/** 確定する：有効にし、番号が無ければ振る（元に戻したあとの確定は同じ番号） */
function activate(s: State, d: Decision, now: string): void {
  d.status = 'active';
  d.decidedAt = now;
  d.updated = now;
  d.reason = null;
  if (d.number === null) {
    s.seq.requirement += 1;
    d.number = s.seq.requirement;
  }
  const issue = s.issues[d.issue];
  if (issue) issue.updated = now;
}

/** 状態を変える（人の op）。from に無い状態はエラー */
function transition(
  run: HumanRun,
  id: DecisionId,
  from: readonly Decision['status'][],
  change: (d: Decision) => void,
): Result<null, string> {
  const d = findDecision(run.s, id);
  if (!d.ok) return d;
  if (!from.includes(d.value.status)) return fail(`${d.value.id} は${STATUS_WORDS[d.value.status]}です`);
  change(d.value);
  d.value.updated = run.ctx.now;
  const issue = run.s.issues[d.value.issue];
  if (issue) issue.updated = run.ctx.now;
  return ok(null);
}

const STATUS_WORDS: Readonly<Record<Decision['status'], string>> = {
  proposed: '案',
  active: 'もう確定しています',
  rejected: '「決定ではない」にしたもの',
  retired: '取り消したもの',
  withdrawn: 'AI が取り下げたもの',
};

const decisionText = (s: State, id: string): string => {
  const d = mustDecision(s, id);
  return `${d.id}${quoted(d.text)}`;
};

const sameArray = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

export const decisionAiSteps: Pick<AiSteps, 'propose_decision' | 'withdraw_decision'> = {
  propose_decision(run, op): Step {
    const { s } = run;
    const place = placeOf(s, op, run.refs);
    const agreed = peopleOf(s, op.agreed, run.refs);
    const replaces = op.replaces.map((ref) => findDecision(s, ref, run.refs));
    const errors = [
      ...(place.ok ? [] : place.errors),
      ...(agreed.ok ? [] : agreed.errors),
      ...replaces.flatMap((r) =>
        r.ok ? (r.value.status === 'active' ? [] : [`replaces の ${r.value.id} は有効な決定ではありません`]) : r.errors,
      ),
    ];
    if (!place.ok || !agreed.ok || errors.length) return fail(...errors);
    const { issue, thread, message } = place.value;
    if (op.quote !== undefined) {
      if (message === null) return fail('quote を書くときは message（根拠の発言）も書いてください');
      if (!normalizeForMatch(message.text).includes(normalizeForMatch(op.quote)))
        return fail(`quote${quoted(op.quote)}が ${message.id} の本文にありません`);
    }
    // 同じ論点に、同じ文の案・「決定ではない」とされた決定があれば出し直さない
    const key = normalizeForMatch(op.text);
    const same = Object.values(s.decisions).find(
      (d) =>
        d.issue === issue && (d.status === 'proposed' || d.status === 'rejected') && normalizeForMatch(d.text) === key,
    );
    if (same?.status === 'proposed') return fail(`同じ文の決定の案 ${same.id} が、もうあります（出し直さない）`);
    if (same?.status === 'rejected')
      return fail(
        `同じ文の決定 ${same.id} は人が「決定ではない」としました${same.reason ? `（理由：${same.reason}）` : ''}。理由を読んで、別の文にしてください`,
      );
    const d = addDecision(
      s,
      {
        issue,
        thread: thread?.id ?? null,
        message: message?.id ?? null,
        quote: op.quote ?? null,
        text: op.text,
        kind: op.kind ?? '今回対応',
        agreed: agreed.value,
        replaces: [...new Set(replaces.flatMap((r) => (r.ok ? [r.value.id] : [])))],
        by: 'ai',
      },
      run.ctx.now,
    );
    const ref = defineRef(run.refs, op.ref, d.id);
    return ref.ok ? ok([`${issueText(s, issue)}に決定の案 ${decisionText(s, d.id)}を出した`]) : ref;
  },
  withdraw_decision(run, op): Step {
    const d = findDecision(run.s, op.decision);
    if (!d.ok) return d;
    if (d.value.status !== 'proposed' || d.value.by !== 'ai')
      return fail(`${d.value.id} は AI の決定の案ではありません（取り下げられるのは確定の前の AI の案だけ）`);
    d.value.status = 'withdrawn';
    d.value.reason = op.reason;
    d.value.updated = run.ctx.now;
    return ok([`決定の案 ${decisionText(run.s, d.value.id)}を取り下げた`]);
  },
};

const issueOfDecision = (s: State, id: string): IssueId | null => s.decisions[id]?.issue ?? null;

export const decisionHumanSteps: Pick<
  HumanSteps,
  'confirm_decision' | 'unconfirm_decision' | 'reject_decision' | 'retire_decision' | 'add_decision'
> = {
  confirm_decision: {
    apply: (run, op) => {
      const agreed = (op.agreed ?? []).map((id) => findPerson(run.s, id));
      const errors = agreed.flatMap((r) => (r.ok ? [] : r.errors));
      if (errors.length) return fail(...errors);
      return transition(run, op.decision, ['proposed', 'rejected'], (d) => {
        const edited =
          (op.text !== undefined && op.text !== d.text) ||
          (op.kind !== undefined && op.kind !== d.kind) ||
          (op.agreed !== undefined && !sameArray(op.agreed, d.agreed));
        if (op.text !== undefined) d.text = op.text;
        if (op.kind !== undefined) d.kind = op.kind;
        if (op.agreed !== undefined) d.agreed = [...new Set(op.agreed)];
        if (edited) d.by = 'human';
        activate(run.s, d, run.ctx.now);
      });
    },
    describe: (s, op) => {
      const d = mustDecision(s, op.decision);
      return `${decisionText(s, d.id)}を確定した${d.number === null ? '' : `（${requirementLabel(d.number)}）`}`;
    },
    issues: (s, op) => [issueOfDecision(s, op.decision)],
  },
  unconfirm_decision: {
    apply: (run, op) =>
      transition(run, op.decision, ['active'], (d) => {
        d.status = 'proposed';
        d.decidedAt = null;
      }),
    describe: (s, op) => `${decisionText(s, op.decision)}の確定を元に戻した（案に戻した）`,
    issues: (s, op) => [issueOfDecision(s, op.decision)],
  },
  reject_decision: {
    apply: (run, op) =>
      transition(run, op.decision, ['proposed'], (d) => {
        d.status = 'rejected';
        d.reason = op.reason;
      }),
    describe: (s, op) =>
      `${decisionText(s, op.decision)}を「決定ではない」とした${op.reason ? `（理由：${op.reason}）` : ''}`,
    issues: (s, op) => [issueOfDecision(s, op.decision)],
  },
  retire_decision: {
    apply: (run, op) =>
      transition(run, op.decision, ['active'], (d) => {
        d.status = 'retired';
        d.reason = op.reason;
      }),
    describe: (s, op) =>
      `${decisionText(s, op.decision)}の確定を取り消した${op.reason ? `（理由：${op.reason}）` : ''}`,
    issues: (s, op) => [issueOfDecision(s, op.decision)],
  },
  add_decision: {
    apply: (run, op) => {
      const { s } = run;
      const place = placeOf(s, op);
      const agreed = op.agreed.map((id) => findPerson(s, id));
      const errors = [...(place.ok ? [] : place.errors), ...agreed.flatMap((r) => (r.ok ? [] : r.errors))];
      if (!place.ok || errors.length) return fail(...errors);
      const d = addDecision(
        s,
        {
          issue: place.value.issue,
          thread: place.value.thread?.id ?? null,
          message: place.value.message?.id ?? null,
          quote: null,
          text: op.text,
          kind: op.kind,
          agreed: [...new Set(op.agreed)],
          replaces: [],
          by: 'human',
        },
        run.ctx.now,
      );
      activate(s, d, run.ctx.now);
      return ok(null);
    },
    // 足した決定は、いちばん新しい ID
    describe: (s, op) => `${issueText(s, op.issue)}に決定 ${decisionText(s, decisionId(s.seq.decision))}を書いた`,
    issues: (_s, op) => [op.issue],
  },
};
