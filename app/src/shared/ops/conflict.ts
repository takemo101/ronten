// 食い違いの op：AI が、有効な決まりとぶつかる新しい回答・決まりの候補・資料・人が書いた決まりを見つけたら、新しい情報が入った論点に
// 食い違いを付ける（回答の質問の論点 → 候補の論点 → 古い決まりの論点。どれにも無ければ新しい論点を立てる）。
// どちらを採るかは人が決める（resolve_conflict。決まりは書き換えない。決着するまで、決まりは「見直し中」＝導く）。
// 新しい方を採ると、AI が古い決まりを置き換える結論の案を出し、人が確定すると古い決まりは置き換え済みになる。

import { conflictSides, factStateOf, pendingConflict, supersededIndex } from '../facts';
import type { IssueId } from '../ids';
import { FACT_STATE_LABELS, issueLabel } from '../labels';
import type { Conflict, Fact, Issue, State } from '../model';
import { fail, ok } from '../result';
import { issueText, quoted } from './changes';
import { addIssue } from './issue';
import { defineRef, findAnswer, findFact, findIssue, mustIssue } from './refs';
import { type AiSteps, type HumanSteps, replaceTags, resolveAll, touch } from './run';

/** 今の決まりのままにしたとき、新しい方（候補・新しい決まり）に残す理由 */
const KEPT = '食い違いで今の決まりのままにした';

export const conflictAiSteps: Pick<AiSteps, 'raise_conflict'> = {
  raise_conflict: (run, op) => {
    const { s, ctx } = run;
    const errors: string[] = [];
    const superseded = supersededIndex(s);
    const facts: Fact[] = [];
    for (const id of new Set(op.facts)) {
      const found = findFact(s, id);
      if (!found.ok) {
        errors.push(...found.errors);
        continue;
      }
      const state = factStateOf(found.value, superseded);
      if (state === 'active') facts.push(found.value);
      else errors.push(`食い違いを立てられるのは有効な決まりとだけです（${id} は${FACT_STATE_LABELS[state]}）`);
    }
    // ぶつけたもの：新しい回答（取り消した返事の回答は引けない）か、決まりの候補（候補のまま残す）
    const answer = op.with?.answer === undefined ? ok(null) : findAnswer(s, op.with.answer, run.refs);
    if (!answer.ok) errors.push(...answer.errors);
    const candidate = op.with?.fact === undefined ? ok(null) : findFact(s, op.with.fact, run.refs);
    if (!candidate.ok) errors.push(...candidate.errors);
    else if (candidate.value && candidate.value.status !== 'proposed')
      errors.push(
        `with.fact は決まりの候補だけです（${candidate.value.id} は${FACT_STATE_LABELS[candidate.value.status]}。有効な決まりどうしなら facts に入れる）`,
      );
    const evidence = resolveAll(run, op.evidence);
    if (!evidence.ok) errors.push(...evidence.errors);
    if (errors.length || !answer.ok || !candidate.ok || !evidence.ok) return fail(...errors);

    const conflict: Conflict = {
      facts: facts.map((f) => f.id),
      answer: answer.value?.id ?? null,
      fact: candidate.value?.id ?? null,
      note: op.note,
      evidence: evidence.value,
      at: ctx.now,
      resolved: null,
    };
    // 付ける論点：新しい情報が入った論点（回答の質問の論点 → 候補の論点）→ 古い決まりの論点。どれにも無ければ新しい論点
    const answerIssue = answer.value ? (s.items[answer.value.item]?.issue ?? null) : null;
    const place = [answerIssue, candidate.value?.issue ?? null, ...facts.map((f) => f.issue)].find(
      (id): id is IssueId => id !== null,
    );
    let issue: Issue;
    if (place !== undefined) {
      issue = mustIssue(s, place);
      const defined = defineRef(run.refs, op.ref, issue.id);
      if (!defined.ok) return defined;
      issue.conflicts.push(conflict);
    } else {
      if (op.title === undefined)
        return fail(
          '付ける論点がありません（回答・候補・決まりのどれにも論点が無い）。新しい論点の title を書いてください',
        );
      const added = addIssue(run, op.ref, {
        title: op.title,
        gist: op.note,
        tags: replaceTags(s, op.tags ?? facts.flatMap((f) => f.tags)),
        due: null,
        from: null,
        conflicts: [conflict],
      });
      if (!added.ok) return added;
      issue = added.value;
    }
    // ぶつけたもの：回答・候補。どちらも無ければ、決まりどうし（2 つ以上）か資料
    const other = answer.value
      ? `${answer.value.id}${quoted(answer.value.text, 40)}`
      : candidate.value
        ? `候補 ${candidate.value.id}${quoted(candidate.value.text, 40)}`
        : facts.length > 1
          ? null
          : '資料';
    const listed = facts.map((f) => `${f.id}${quoted(f.text, 40)}`);
    const verb = place === undefined ? '立てた' : '付けた';
    const change = `${issueLabel(issue)}に食い違いを${verb}：${other === null ? listed.join(' ↔ ') : `${listed.join('・')} ↔ ${other}`}`;
    touch(run, issue, change);
    // 決まり（と候補・回答の質問）の論点へ、関連「食い違い」（同じものがあれば足さない）
    const linked = new Set<IssueId>(
      [...facts, ...(candidate.value ? [candidate.value] : [])].flatMap((f) => (f.issue === null ? [] : [f.issue])),
    );
    if (answerIssue !== null) linked.add(answerIssue);
    linked.delete(issue.id);
    for (const id of linked) {
      if (!issue.links.some((l) => l.to === id && l.type === 'conflicts'))
        issue.links.push({ to: id, type: 'conflicts', note: op.note });
      touch(run, mustIssue(s, id), change);
    }
    return ok([change]);
  },
};

/** 人がいちばん新しく決めた食い違い（決めた時刻 `at` のもの。省くと、いちばん新しく決めたもの） */
function decidedConflict(issue: Issue, at?: string): Conflict | undefined {
  let last: Conflict | undefined;
  for (const c of issue.conflicts) {
    if (c.resolved === null || (at !== undefined && c.resolved.at !== at)) continue;
    if (!last?.resolved || Date.parse(c.resolved.at) >= Date.parse(last.resolved.at)) last = c;
  }
  return last;
}

/**
 * 今の決まりのままにしたとき、採らなかった新しい方：決まりの候補（却下）と、有効な決まりどうしの新しい方（無効にする）。
 * 回答は記録のまま（AI が読む）
 */
function notTaken(s: State, c: Conflict): Fact | undefined {
  const { fact } = conflictSides(c);
  return fact === null ? undefined : s.facts[fact];
}

/** 変更の文の、古い方（ぶつかった有効な決まり）と新しい方 */
function sidesText(s: State, c: Conflict): { readonly old: string; readonly fresh: string } {
  const sides = conflictSides(c);
  const old = sides.old.map((id) => `${id}${quoted(s.facts[id]?.text ?? '', 40)}`).join('・');
  const answer = c.answer === null ? undefined : s.answers[c.answer];
  const fact = sides.fact === null ? undefined : s.facts[sides.fact];
  const fresh = answer
    ? `${answer.id}${quoted(answer.text, 40)}`
    : fact
      ? `${fact.id}${quoted(fact.text, 40)}`
      : '資料';
  return { old, fresh };
}

export const conflictHumanSteps: Pick<HumanSteps, 'resolve_conflict' | 'undo_conflict'> = {
  // どちらを採るか：新しい方（AI が置き換える結論の案を出す）か、今の決まりのまま（食い違いを閉じ、見直し中が外れる）
  resolve_conflict: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = pendingConflict(found.value);
      if (c === undefined) return fail(`${op.issue} に決める食い違いがありません`);
      c.resolved = { at: ctx.now, take: op.take };
      const other = op.take === 'keep' ? notTaken(s, c) : undefined;
      if (other?.status === 'proposed' || other?.status === 'active') {
        other.status = other.status === 'proposed' ? 'rejected' : 'retired';
        other.reason = KEPT;
        other.updated = ctx.now;
      }
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op, at) => {
      const c = decidedConflict(mustIssue(s, op.issue), at);
      if (!c) return `${issueText(s, op.issue)}の食い違いを決めた`;
      const { old, fresh } = sidesText(s, c);
      if (op.take === 'new')
        return `${issueText(s, op.issue)}の食い違いで新しい方を採った：${fresh}（AI が ${conflictSides(c).old.join('・')} を置き換える結論の案を出す）`;
      const other = notTaken(s, c);
      const dropped =
        other && other.updated === at && other.reason === KEPT
          ? `。${other.id} は${other.status === 'rejected' ? '却下' : '無効'}にした`
          : '';
      return `${issueText(s, op.issue)}の食い違いで今の決まりのままにした：${old}（${fresh} は記録に残る${dropped}）`;
    },
    issue: (_s, op) => op.issue,
  },
  // 決めの押し間違い：いちばん新しく決めた食い違いを未決に戻す（今の決まりのままで却下・無効にした新しい方も戻す）
  undo_conflict: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = decidedConflict(found.value);
      if (c === undefined || c.resolved === null) return fail(`${op.issue} に決めた食い違いがありません`);
      const other = c.resolved.take === 'keep' ? notTaken(s, c) : undefined;
      if (other && other.reason === KEPT && other.updated === c.resolved.at) {
        other.status = other.status === 'rejected' ? 'proposed' : 'active';
        other.reason = null;
        other.updated = ctx.now;
      }
      c.resolved = null;
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}の食い違いの決めを元に戻した（どちらを採るか、もう一度決める）`,
    issue: (_s, op) => op.issue,
  },
};
