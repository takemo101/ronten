// 食い違いの op：AI が、有効な決まりとぶつかる新しい回答・決まりの候補・資料を見つけたら、新しい論点にして立てる。
// どちらを採るかは人が決める（決まりは書き換えない。論点が未決の間、決まりは「見直し中」＝導く）。

import { factStateOf, supersededIndex } from '../facts';
import type { IssueId } from '../ids';
import { FACT_STATE_LABELS, issueLabel } from '../labels';
import type { Fact } from '../model';
import { fail, ok } from '../result';
import { quoted } from './changes';
import { addIssue } from './issue';
import { findAnswer, findFact, mustIssue } from './refs';
import { type AiSteps, replaceTags, resolveAll, touch } from './run';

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

    const added = addIssue(run, op.ref, {
      title: op.title,
      gist: op.note,
      tags: replaceTags(s, op.tags ?? facts.flatMap((f) => f.tags)),
      due: null,
      from: null,
      conflict: {
        facts: facts.map((f) => f.id),
        answer: answer.value?.id ?? null,
        fact: candidate.value?.id ?? null,
      },
    });
    if (!added.ok) return added;
    const issue = added.value;
    // 両方の根拠は、わかっていること（何と何がぶつかっているか）に置く
    issue.decided.push({ text: op.note, evidence: evidence.value, at: ctx.now });
    issue.flags.push({ type: 'conflict', note: op.note, items: [] });
    // ぶつけたもの：回答・候補。どちらも無ければ、決まりどうし（2 つ以上）か資料
    const other = answer.value
      ? `${answer.value.id}${quoted(answer.value.text, 40)}`
      : candidate.value
        ? `候補 ${candidate.value.id}${quoted(candidate.value.text, 40)}`
        : facts.length > 1
          ? null
          : '資料';
    const listed = facts.map((f) => `${f.id}${quoted(f.text, 40)}`);
    const change = `${issueLabel(issue)}に食い違いを立てた：${other === null ? listed.join(' ↔ ') : `${listed.join('・')} ↔ ${other}`}`;
    touch(run, issue, change);
    // 決まり（と候補）の論点へ、関連「食い違い」
    const linked = new Set<IssueId>();
    for (const f of [...facts, ...(candidate.value ? [candidate.value] : [])])
      if (f.issue !== null && f.issue !== issue.id) linked.add(f.issue);
    for (const id of linked) {
      issue.links.push({ to: id, type: 'conflicts', note: op.note });
      touch(run, mustIssue(s, id), change);
    }
    return ok([change]);
  },
};
