// 論点の結論の op：案を出す（AI）、確定・元に戻す・却下（人）。
// 結論は論点に 1 つ。確定した論点にも案を出せる（見直し）：前の結論は残らず、確定するまで案になる。
import type { Conclusion, Issue, State } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText, quotedPlain } from './changes';
import { findDecision, findIssue, mustIssue, peopleOf } from './refs';
import type { AiSteps, HumanRun, HumanSteps, Step } from './run';

/** 結論を変える（人の op）。from に無い状態（か結論が無い）はエラー */
function transition(
  run: HumanRun,
  id: string,
  from: Conclusion['state'],
  change: (c: Conclusion, issue: Issue) => void,
): Result<null, string> {
  const issue = findIssue(run.s, id);
  if (!issue.ok) return issue;
  const c = issue.value.conclusion;
  if (c === null) return fail(`${issue.value.id} には結論がありません`);
  if (c.state !== from) return fail(`${issue.value.id} の結論は${STATE_WORDS[c.state]}`);
  change(c, issue.value);
  issue.value.updated = run.ctx.now;
  return ok(null);
}

const STATE_WORDS: Readonly<Record<Conclusion['state'], string>> = {
  proposed: '案です（まだ確定していません）',
  approved: 'もう確定しています',
  rejected: '却下されています',
};

const conclusionText = (s: State, id: string): string => {
  const c = mustIssue(s, id).conclusion;
  return `${issueText(s, id)}の結論${c ? quotedPlain(c.text) : ''}`;
};

export const conclusionAiSteps: Pick<AiSteps, 'propose_conclusion'> = {
  propose_conclusion(run, op): Step {
    const { s } = run;
    const issue = findIssue(s, op.issue, run.refs);
    if (!issue.ok) return issue;
    const agreed = peopleOf(s, op.agreed, run.refs);
    const decisions = op.decisions.map((ref) => findDecision(s, ref, run.refs));
    const errors = [
      ...(agreed.ok ? [] : agreed.errors),
      ...decisions.flatMap((r) => {
        if (!r.ok) return r.errors;
        if (r.value.issue !== issue.value.id) return [`${r.value.id} は ${issue.value.id} の決定ではありません`];
        return r.value.status === 'active' || r.value.status === 'proposed'
          ? []
          : [`${r.value.id} は有効な決定でも案でもありません`];
      }),
    ];
    if (!agreed.ok || errors.length) return fail(...errors);
    const review = issue.value.conclusion?.state === 'approved';
    issue.value.conclusion = {
      text: op.text,
      agreed: agreed.value,
      decisions: [...new Set(decisions.flatMap((r) => (r.ok ? [r.value.id] : [])))],
      state: 'proposed',
      by: 'ai',
      at: run.ctx.now,
      decidedAt: null,
      reason: null,
    };
    issue.value.updated = run.ctx.now;
    return ok([`${issueText(s, issue.value.id)}に結論の${review ? '見直しの' : ''}案${quotedPlain(op.text)}を出した`]);
  },
};

export const conclusionHumanSteps: Pick<
  HumanSteps,
  'confirm_conclusion' | 'unconfirm_conclusion' | 'reject_conclusion'
> = {
  confirm_conclusion: {
    apply: (run, op) =>
      transition(run, op.issue, 'proposed', (c) => {
        if (op.text !== undefined && op.text !== c.text) {
          c.text = op.text;
          c.by = 'human';
          c.at = run.ctx.now;
        }
        c.state = 'approved';
        c.decidedAt = run.ctx.now;
        c.reason = null;
      }),
    describe: (s, op) => `${conclusionText(s, op.issue)}を確定した`,
    issues: (_s, op) => [op.issue],
  },
  unconfirm_conclusion: {
    apply: (run, op) =>
      transition(run, op.issue, 'approved', (c) => {
        c.state = 'proposed';
        c.decidedAt = null;
      }),
    describe: (s, op) => `${conclusionText(s, op.issue)}の確定を元に戻した（案に戻した）`,
    issues: (_s, op) => [op.issue],
  },
  reject_conclusion: {
    apply: (run, op) =>
      transition(run, op.issue, 'proposed', (c) => {
        c.state = 'rejected';
        c.reason = op.reason;
      }),
    describe: (s, op) => `${conclusionText(s, op.issue)}を却下した${op.reason ? `（理由：${op.reason}）` : ''}`,
    issues: (_s, op) => [op.issue],
  },
};
