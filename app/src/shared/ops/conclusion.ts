// 結論の op：AI が案を出し、人が確定・却下・手直しする。
// 案は結論の行（決まったこと。決まりの draft）を持つ：人の「確定する」1 回で結論と行が一緒に有効になり、却下すると行も採らない。
// 確定の押し間違い（元に戻す）は行も案に戻し、あとから確定を取り消すと、その確定で有効になった行は無効になる（記録は残る）。
import { conflictSides, supersededIndex, takingConflict } from '../facts';
import { clip, issueLabel } from '../labels';
import type { Conclusion, Fact, Issue, State } from '../model';
import { phaseOf } from '../progress';
import { fail, ok, type Result } from '../result';
import { issueText, quotedPlain } from './changes';
import { addFactLine } from './fact';
import { findIssue, mustIssue } from './refs';
import { type AiSteps, type HumanSteps, resolveAll, touch } from './run';

/** 却下・取り消し・外したときに、結論の行に残す理由 */
const REASONS = {
  rejected: '結論の案を却下した',
  revoked: '確定を取り消した',
  dropped: '直して確定で外した',
  redone: '結論の案を出し直した',
} as const;

/** 結論の行（並びのまま。行を持たない結論は空） */
const rowsOf = (s: State, c: Conclusion | null): Fact[] =>
  (c?.facts ?? []).flatMap((id) => {
    const fact = s.facts[id];
    return fact ? [fact] : [];
  });

/** 行の状態を変える（理由は却下・無効・取り下げのときだけ。戻すときは消す） */
function setRow(fact: Fact, status: Fact['status'], now: string, reason: string | null): void {
  fact.status = status;
  fact.reason = reason;
  fact.updated = now;
  fact.decidedAt = status === 'active' ? now : null;
}

/** 結論の案の行を、結論と一緒に有効にする（案の行だけ。人が先に触った行はそのまま） */
function activateRows(s: State, c: Conclusion, now: string): void {
  for (const fact of rowsOf(s, c)) if (fact.status === 'draft') setRow(fact, 'active', now, null);
}

export const conclusionAiSteps: Pick<AiSteps, 'propose_conclusion'> = {
  propose_conclusion: (run, op) => {
    const { s, ctx } = run;
    const found = findIssue(s, op.issue, true, run.refs);
    if (!found.ok) return found;
    const issue = found.value;
    // 確定した結論は、見直しのときと、食い違いで人が新しい方を採ったときだけ置き換えられる（確定は人が決めたこと）
    const taking = takingConflict(issue);
    if (issue.conclusion?.state === 'approved' && phaseOf(s, issue) !== 'review' && taking === undefined)
      return fail(`${issue.id} の結論は確定済みです（見直しの論点でなければ置き換えられません）`);
    for (const id of op.premises) {
      if (id === issue.id) return fail('自分自身を前提にはできません');
      const premise = s.issues[id];
      if (!premise) return fail(`前提の論点 ${id} がありません`);
      if (premise.conclusion?.state !== 'approved') return fail(`前提の論点 ${id} の結論は確定していません`);
    }
    // 食い違いで新しい方を採った：今も効いている古い方は、どれかの行が置き換える
    if (taking) {
      const superseded = supersededIndex(s);
      const replaced = new Set(op.facts.flatMap((f) => f.supersedes));
      const missing = conflictSides(taking).old.filter(
        (id) => s.facts[id]?.status === 'active' && !superseded.has(id) && !replaced.has(id),
      );
      if (missing.length)
        return fail(
          `${issue.id} は食い違いで新しい方を採りました。facts の行の supersedes で ${missing.join('・')} を置き換えてください`,
        );
    }
    const evidence = resolveAll(run, op.evidence);
    if (!evidence.ok) return evidence;
    // 前の案の行（まだ案のもの）は、出し直したので取り下げる（記録は残す）
    if (issue.conclusion?.state === 'proposed')
      for (const fact of rowsOf(s, issue.conclusion))
        if (fact.status === 'draft') setRow(fact, 'withdrawn', ctx.now, REASONS.redone);
    const rows: Fact[] = [];
    for (const line of op.facts) {
      const added = addFactLine(run, line, issue, 'draft');
      if (!added.ok) return added;
      rows.push(added.value);
    }
    issue.conclusion = {
      text: op.text,
      why: op.why,
      evidence: evidence.value,
      premises: [...new Set(op.premises)],
      risks: [...op.risks],
      facts: rows.map((f) => f.id),
      state: 'proposed',
      by: 'ai',
      reason: null,
      at: ctx.now,
      decidedAt: null,
    };
    // 頼まれていた「結論を出して」は、案を出したので済み
    issue.wantConclusion = null;
    const lines = rows.length ? `（決まったこと ${rows.length} 行：${rows.map((f) => f.id).join('・')}）` : '';
    const change = `${issueLabel(issue)}の結論の案を出した：${quotedPlain(op.text)}${lines}`;
    touch(run, issue, change);
    return ok([change]);
  },
};

const conclusionText = (c: Conclusion | null | undefined): string => quotedPlain(c?.text ?? '');

/** 変更の文に添える、行の数（確定・却下・取り消しで変わった行） */
const rowsNote = (s: State, issue: Issue, status: Fact['status'], at: string, label: string): string => {
  const ids = rowsOf(s, issue.conclusion)
    .filter((f) => f.status === status && f.updated === at)
    .map((f) => f.id);
  return ids.length ? `（${label}：${ids.join('・')}）` : '';
};

/** 直して確定：残す行（文を直せる）と外す行。書かなかった行は外す。案の行でないものはエラー */
function editRows(
  s: State,
  c: Conclusion | null,
  edits: readonly { readonly id: string; readonly text: string }[] | undefined,
  now: string,
): Result<null, string> {
  if (edits === undefined) return ok(null);
  const rows = rowsOf(s, c).filter((f) => f.status === 'draft');
  if (c?.state !== 'proposed' || rows.length === 0) return fail('直せる結論の案の行がありません');
  const byId = new Map(rows.map((f) => [f.id as string, f]));
  const errors = edits.flatMap((e) => (byId.has(e.id) ? [] : [`${e.id} はこの結論の案の行ではありません`]));
  if (errors.length) return fail(...errors);
  const kept = new Map(edits.map((e) => [e.id, e.text]));
  for (const fact of rows) {
    const text = kept.get(fact.id);
    if (text === undefined) setRow(fact, 'rejected', now, REASONS.dropped);
    else if (text !== fact.text) {
      fact.text = text;
      fact.by = 'human';
    }
  }
  return ok(null);
}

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
  // 確定する：結論と、案の行（決まったこと）が一度に有効になる
  approve_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state !== 'proposed') return fail(`${op.issue} に確かめる結論の案がありません`);
      found.value.conclusion = { ...c, state: 'approved', reason: null, decidedAt: ctx.now };
      activateRows(s, c, ctx.now);
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op, at) => {
      const issue = mustIssue(s, op.issue);
      return `${issueText(s, op.issue)}の結論を確定した：${conclusionText(issue.conclusion)}${rowsNote(s, issue, 'active', at, '決まったこと')}`;
    },
    issue: (_s, op) => op.issue,
  },
  // 確定の押し間違い：案に戻す（確定した時刻を消す。その確定で有効になった行・外した行も案の行に。前提にしていた論点は見直しになる）
  undo_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state !== 'approved') return fail(`${op.issue} に確定した結論がありません`);
      for (const fact of rowsOf(s, c))
        if (fact.status === 'active' || (fact.status === 'rejected' && fact.updated === c.decidedAt))
          setRow(fact, 'draft', ctx.now, null);
      found.value.conclusion = { ...c, state: 'proposed', reason: null, decidedAt: null };
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}の結論の確定を元に戻した（案に戻した）`,
    issue: (_s, op) => op.issue,
  },
  // 案の却下（行も採らない）と、確定した結論の取り消し（間違っていた。その確定で有効になった行は無効）。取り消すと、前提にしていた論点は見直しになる
  reject_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      if (c?.state !== 'proposed' && c?.state !== 'approved')
        return fail(`${op.issue} に却下・取り消しできる結論がありません`);
      for (const fact of rowsOf(s, c)) {
        if (c.state === 'proposed' && fact.status === 'draft') setRow(fact, 'rejected', ctx.now, REASONS.rejected);
        if (c.state === 'approved' && fact.status === 'active') setRow(fact, 'retired', ctx.now, REASONS.revoked);
      }
      found.value.conclusion = { ...c, state: 'rejected', reason: op.reason?.trim() || null, decidedAt: ctx.now };
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op, at) => {
      const issue = mustIssue(s, op.issue);
      const rows = `${rowsNote(s, issue, 'rejected', at, '採らなかった行')}${rowsNote(s, issue, 'retired', at, '無効にした決まり')}`;
      return `${issueText(s, op.issue)}の結論を却下・取り消しした${op.reason?.trim() ? `（理由：${clip(op.reason, 60)}）` : ''}${rows}`;
    },
    issue: (_s, op) => op.issue,
  },
  // 直して確定：案なら、行の文を直す・行を外す（区分・合意は確定のあと決まりの「直す」で）。確定した結論は確定し直す（行はそのまま）。
  // 案が無い（却下のあと・人が書く）結論は、行を持たない
  edit_conclusion: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const c = found.value.conclusion;
      const rows = editRows(s, c, op.facts, ctx.now);
      if (!rows.ok) return rows;
      const keep = c?.state === 'proposed' || c?.state === 'approved';
      if (c?.state === 'proposed') activateRows(s, c, ctx.now);
      found.value.conclusion = {
        text: op.text,
        why: op.why ?? c?.why ?? '',
        evidence: c?.evidence ?? [],
        premises: c?.premises ?? [],
        risks: op.risks ?? c?.risks ?? [],
        facts: keep ? (c?.facts ?? null) : [],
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
    describe: (s, op, at) => {
      const issue = mustIssue(s, op.issue);
      const rows = `${rowsNote(s, issue, 'active', at, '決まったこと')}${rowsNote(s, issue, 'rejected', at, '外した行')}`;
      return `${issueText(s, op.issue)}の結論を直して確定した：${quotedPlain(op.text)}${rows}`;
    },
    issue: (_s, op) => op.issue,
  },
};
