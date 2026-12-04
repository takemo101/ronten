// 結論の op：AI が案を出し、人が確定・却下・手直しする。
import { clip, issueLabel } from '../labels';
import type { Conclusion } from '../model';
import { phaseOf } from '../progress';
import { fail, ok } from '../result';
import { issueText, quotedPlain } from './changes';
import { findIssue, mustIssue } from './refs';
import { type AiSteps, type HumanSteps, resolveAll, touch } from './run';

export const conclusionAiSteps: Pick<AiSteps, 'propose_conclusion'> = {
  propose_conclusion: (run, op) => {
    const { s, ctx } = run;
    const found = findIssue(s, op.issue, true, run.refs);
    if (!found.ok) return found;
    const issue = found.value;
    // 確定した結論は、見直しのときだけ置き換えられる（確定は人が決めたこと）
    if (issue.conclusion?.state === 'approved' && phaseOf(s, issue) !== 'review')
      return fail(`${issue.id} の結論は確定済みです（見直しの論点でなければ置き換えられません）`);
    for (const id of op.premises) {
      if (id === issue.id) return fail('自分自身を前提にはできません');
      const premise = s.issues[id];
      if (!premise) return fail(`前提の論点 ${id} がありません`);
      if (premise.conclusion?.state !== 'approved') return fail(`前提の論点 ${id} の結論は確定していません`);
    }
    const evidence = resolveAll(run, op.evidence);
    if (!evidence.ok) return evidence;
    issue.conclusion = {
      text: op.text,
      why: op.why,
      evidence: evidence.value,
      premises: [...new Set(op.premises)],
      risks: [...op.risks],
      state: 'proposed',
      by: 'ai',
      reason: null,
      at: ctx.now,
      decidedAt: null,
    };
    // 頼まれていた「結論を出して」は、案を出したので済み
    issue.wantConclusion = null;
    const change = `${issueLabel(issue)}の結論の案を出した：${quotedPlain(op.text)}`;
    touch(run, issue, change);
    return ok([change]);
  },
};

const conclusionText = (c: Conclusion | null | undefined): string => quotedPlain(c?.text ?? '');

export const conclusionHumanSteps: Pick<
  HumanSteps,
  'request_conclusion' | 'approve_conclusion' | 'undo_conclusion' | 'reject_conclusion' | 'edit_conclusion'
> = {
  // 結論を出して：質問が残っていても、今ある情報で案を出すよう AI に頼む
  request_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state === 'proposed') return fail(`${op.issue} にはもう結論の案があります（確定・却下してください）`);
      found.value.wantConclusion = ctx.now;
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}の結論を出すよう頼んだ（今ある情報で案を出す）`,
    issue: (_s, op) => op.issue,
  },
  approve_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state !== 'proposed') return fail(`${op.issue} に確かめる結論の案がありません`);
      found.value.conclusion = { ...c, state: 'approved', reason: null, decidedAt: ctx.now };
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) =>
      `${issueText(s, op.issue)}の結論を確定した：${conclusionText(mustIssue(s, op.issue).conclusion)}`,
    issue: (_s, op) => op.issue,
  },
  // 確定の押し間違い：案に戻す（確定した時刻を消す。前提にしていた論点は、確定でなくなるので見直しになる）
  undo_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state !== 'approved') return fail(`${op.issue} に確定した結論がありません`);
      found.value.conclusion = { ...c, state: 'proposed', reason: null, decidedAt: null };
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}の結論の確定を元に戻した（案に戻した）`,
    issue: (_s, op) => op.issue,
  },
  // 案の却下と、確定した結論の取り消し（間違っていた）。取り消すと、前提にしていた論点は見直しになる
  reject_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state !== 'proposed' && c?.state !== 'approved')
        return fail(`${op.issue} に却下・取り消しできる結論がありません`);
      found.value.conclusion = { ...c, state: 'rejected', reason: op.reason?.trim() || null, decidedAt: ctx.now };
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) =>
      `${issueText(s, op.issue)}の結論を却下・取り消しした${op.reason?.trim() ? `（理由：${clip(op.reason, 60)}）` : ''}`,
    issue: (_s, op) => op.issue,
  },
  edit_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      found.value.conclusion = {
        text: op.text,
        why: op.why ?? c?.why ?? '',
        evidence: c?.evidence ?? [],
        premises: c?.premises ?? [],
        risks: op.risks ?? c?.risks ?? [],
        state: 'approved',
        by: 'human',
        reason: null,
        at: ctx.now,
        decidedAt: ctx.now,
      };
      found.value.wantConclusion = null;
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}の結論を直して確定した：${quotedPlain(op.text)}`,
    issue: (_s, op) => op.issue,
  },
};
