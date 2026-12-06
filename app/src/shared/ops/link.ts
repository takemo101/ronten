// 関連の op：AI が付け（同じ向き・種類なら理由を直す）、自分の付けたものを理由つきで外す（記録は残す）。人も外せる（記録は残さない）。
import { clip, issueLabel, LINK_LABELS } from '../labels';
import { fail, ok } from '../result';
import { issueText, quoted } from './changes';
import { findIssue } from './refs';
import { type AiSteps, type HumanSteps, touch } from './run';

export const linkAiSteps: Pick<AiSteps, 'link' | 'unlink'> = {
  link: (run, op) => {
    const from = findIssue(run.s, op.issue, true, run.refs);
    if (!from.ok) return from;
    const to = findIssue(run.s, op.to, true, run.refs);
    if (!to.ok) return to;
    if (from.value.id === to.value.id) return fail('自分自身への関連は付けられません');
    const same = from.value.links.find((l) => l.to === to.value.id && l.type === op.type);
    if (same) same.note = op.note;
    else from.value.links.push({ to: to.value.id, type: op.type, note: op.note });
    const change = `${issueLabel(from.value)} → ${issueLabel(to.value)}に${LINK_LABELS[op.type]}を${same ? '付け直した' : '付けた'}：${quoted(op.note, 40)}`;
    touch(run, from.value, change);
    touch(run, to.value, change);
    return ok([change]);
  },

  // 自分の付けた関連を外す（理由つき）。消さずに論点の withdrawn.links へ。食い違いが付いた論点の「食い違い」の関連は外さない
  unlink: (run, op) => {
    const from = findIssue(run.s, op.issue, true, run.refs);
    if (!from.ok) return from;
    const to = findIssue(run.s, op.to, false, run.refs);
    if (!to.ok) return to;
    const issue = from.value;
    const hits = issue.links.filter((l) => l.to === to.value.id && (op.type === undefined || l.type === op.type));
    const [link] = hits;
    if (link === undefined)
      return fail(`${issue.id} から ${to.value.id} への${op.type ? LINK_LABELS[op.type] : '関連'}はありません`);
    if (hits.length > 1)
      return fail(
        `${issue.id} から ${to.value.id} への関連が ${hits.length} つあります（type で選ぶ：${hits.map((l) => l.type).join('・')}）`,
      );
    if (issue.conflicts.length > 0 && link.type === 'conflicts')
      return fail(`${issue.id} の「${LINK_LABELS.conflicts}」は食い違いが付けた関連です（外さない）`);
    issue.links = issue.links.filter((l) => l !== link);
    issue.withdrawn.links.push({ ...link, withdrawn: { at: run.ctx.now, reason: op.reason } });
    const change = `AI が${issueLabel(issue)} → ${issueLabel(to.value)}の${LINK_LABELS[link.type]}を外した：${clip(op.reason, 80)}`;
    touch(run, issue, change);
    touch(run, to.value, change);
    return ok([change]);
  },
};

export const linkHumanSteps: Pick<HumanSteps, 'unlink'> = {
  unlink: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, false);
      if (!found.ok) return found;
      const issue = found.value;
      if (!issue.links.some((l) => l.to === op.to && l.type === op.type))
        return fail(`${op.issue} から ${op.to} への${LINK_LABELS[op.type]}はありません`);
      issue.links = issue.links.filter((l) => !(l.to === op.to && l.type === op.type));
      issue.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)} → ${issueText(s, op.to)}の${LINK_LABELS[op.type]}を外した`,
    issue: (_s, op) => op.issue,
  },
};
