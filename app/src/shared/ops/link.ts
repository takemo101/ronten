// 論点の関連の op：付ける・外す（AI。外す理由は変更の文に残す）、外す（人）。
// 関連は論点から論点への向きを持ち、同じ相手・同じ種類は 1 つ。どちらの論点も開いていること（閉じた論点への関連は持たない）。
// 論点をまとめたときの付け替えも、ここに置く（moveLinks）。
import { idNumber } from '../ids';
import { type Issue, LINK_LABELS, LINK_TYPES, type Link, type LinkType, type State } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText, quoted } from './changes';
import { findIssue } from './refs';
import type { AiSteps, HumanSteps, Step } from './run';

/** 関連の並び：相手の ID の順、同じ相手は種類の順 */
const linkOrder = (a: Link, b: Link): number =>
  idNumber(a.to) - idNumber(b.to) || LINK_TYPES.indexOf(a.type) - LINK_TYPES.indexOf(b.type);

/** 関連を足す（同じ相手・同じ種類が無ければ。あれば何もしない）。足したか */
function addLink(issue: Issue, link: Link): boolean {
  if (link.to === issue.id || issue.links.some((l) => l.to === link.to && l.type === link.type)) return false;
  issue.links.push(link);
  issue.links.sort(linkOrder);
  return true;
}

/** 関連を付ける両端の論点を引く（どちらも開いていること。自分自身はエラー） */
function pairOf(
  s: State,
  from: string,
  to: string,
  refs?: ReadonlyMap<string, string>,
): Result<{ from: Issue; to: Issue }, string> {
  const a = findIssue(s, from, refs);
  const b = findIssue(s, to, refs);
  if (!a.ok || !b.ok) return fail(...(a.ok ? [] : a.errors), ...(b.ok ? [] : b.errors));
  if (a.value.id === b.value.id) return fail(`${a.value.id} から自分自身へは関連を付けられません`);
  return ok({ from: a.value, to: b.value });
}

/** from から to への関連（すべての種類）を外す。外した種類。無ければエラー（向きの逆があれば、そう案内する） */
function removeLinks(from: Issue, to: Issue, now: string): Result<LinkType[], string> {
  const removed = from.links.filter((l) => l.to === to.id).map((l) => l.type);
  if (removed.length === 0) {
    const reverse = to.links.some((l) => l.to === from.id) ? `（${to.id} から ${from.id} への関連はあります）` : '';
    return fail(`${from.id} から ${to.id} への関連はありません${reverse}`);
  }
  from.links = from.links.filter((l) => l.to !== to.id);
  from.updated = now;
  return ok(removed);
}

/**
 * 論点 from を into にまとめるときの関連の付け替え：from の関連は into へ移し（into 自身への関連は捨てる）、
 * ほかの論点から from への関連は into への関連にする（into から into への関連は捨てる）。同じ相手・同じ種類は 1 つ（先にあった方を残す）
 */
export function moveLinks(s: State, from: Issue, into: Issue): void {
  for (const l of from.links) addLink(into, l);
  from.links = [];
  for (const issue of Object.values(s.issues)) {
    const moved = issue.links.filter((l) => l.to === from.id);
    if (moved.length === 0) continue;
    issue.links = issue.links.filter((l) => l.to !== from.id);
    for (const l of moved) addLink(issue, { ...l, to: into.id });
  }
}

export const linkAiSteps: Pick<AiSteps, 'link' | 'unlink'> = {
  link(run, op): Step {
    const { s, ctx } = run;
    const pair = pairOf(s, op.issue, op.to, run.refs);
    if (!pair.ok) return pair;
    const { from, to } = pair.value;
    const what = `${issueText(s, from.id)}から ${issueText(s, to.id)}への関連（${LINK_LABELS[op.type]}）`;
    const found = from.links.find((l) => l.to === to.id && l.type === op.type);
    if (found) {
      found.note = op.note;
      found.at = ctx.now;
    } else addLink(from, { to: to.id, type: op.type, note: op.note, at: ctx.now });
    from.updated = ctx.now;
    return ok([`${what}${found ? 'の理由を直した' : 'を付けた'}：${quoted(op.note)}`]);
  },
  unlink(run, op): Step {
    const { s, ctx } = run;
    const pair = pairOf(s, op.issue, op.to, run.refs);
    if (!pair.ok) return pair;
    const { from, to } = pair.value;
    const removed = removeLinks(from, to, ctx.now);
    if (!removed.ok) return removed;
    const types = removed.value.map((t) => LINK_LABELS[t]).join('・');
    return ok([
      `${issueText(s, from.id)}から ${issueText(s, to.id)}への関連（${types}）を外した（理由：${op.reason}）`,
    ]);
  },
};

export const linkHumanSteps: Pick<HumanSteps, 'unlink'> = {
  unlink: {
    apply: (run, op) => {
      const pair = pairOf(run.s, op.issue, op.to);
      if (!pair.ok) return pair;
      const removed = removeLinks(pair.value.from, pair.value.to, run.ctx.now);
      return removed.ok ? ok(null) : removed;
    },
    describe: (s, op) => `${issueText(s, op.issue)}から ${issueText(s, op.to)}への関連を外した`,
    issues: (_s, op) => [op.issue, op.to],
  },
};
