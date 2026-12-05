// 回答と取り込みの op。AI：取り込みを残す・回答を抜き出す（照合する）・深掘り済みにする。
// 人：その確認事項の場所で返事を書く（write_reply）。長い文・複数の確認事項にまたがる文は、会話に貼って AI が add_intake で残す。

import { addAnswer, answersOf, latestAnswer } from '../answers';
import { answerId, intakeId } from '../ids';
import type { Intake, State } from '../model';
import { fail, ok } from '../result';
import { intakePath, textLines, wholeTextEvidence } from '../virtual';
import { quoted } from './changes';
import { defineRef, findAnswer, findItem, itemIssueId, mustItem } from './refs';
import { type AiSteps, type HumanSteps, resolveEvidence, touchByHuman, touchItem } from './run';

/** 取り込みを残す（採番する） */
export function addIntake(s: State, fields: Omit<Intake, 'id'>): Intake {
  s.seq.intake += 1;
  const intake: Intake = {
    id: intakeId(s.seq.intake),
    label: fields.label,
    text: fields.text,
    at: fields.at,
    read: fields.read,
    letter: fields.letter,
  };
  s.intakes[intake.id] = intake;
  return intake;
}

export const answerHumanSteps: Pick<HumanSteps, 'write_reply'> = {
  write_reply: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      const item = found.value;
      // 返事は何度でも足せる（答えありの質問への追加の返事も）。決着した・やめた質問には書かない
      if (item.status === 'resolved' || item.status === 'dropped')
        return fail(`${op.item} は決着した・やめた質問です（返事は、まだ閉じていない質問に書く）`);
      // 原文は取り込みに残し、回答はその全文を引く（AI の抜き出しと同じ形で、answer:・intake: として引用できる）
      const intake = addIntake(s, {
        label: `${op.item} への返事（${item.party ?? '相手'}・画面で書いた）`,
        text: op.text,
        at: ctx.now,
        read: true,
        letter: null,
      });
      addAnswer(s, {
        item: item.id,
        text: op.text,
        from: item.party,
        at: ctx.now.slice(0, 10),
        via: 'reply',
        evidence: wholeTextEvidence(intakePath(intake.id), op.text),
        ext: item.ext,
        recorded: ctx.now,
      });
      touchByHuman({ s, ctx }, item.issue);
      return ok(null);
    },
    describe: (s, op) => {
      const answer = latestAnswer(answersOf(s, op.item), 'reply');
      return `${op.item} に返事を書いた（${answer?.id ?? '回答'}）：${quoted(op.text)}`;
    },
    issue: (s, op) => itemIssueId(s, op.item),
  },
};

export const answerAiSteps: Pick<AiSteps, 'add_intake' | 'record_answer' | 'explore'> = {
  add_intake: (run, op) => {
    const { s, ctx } = run;
    const ref = defineRef(run.refs, op.ref, intakeId(s.seq.intake + 1));
    if (!ref.ok) return ref;
    // AI が中身を持っているので、最初から読み終えたものとして入れる
    const { id } = addIntake(s, { label: op.label.trim(), text: op.text, at: ctx.now, read: true, letter: null });
    const lines = textLines(op.text).length;
    return ok([`取り込み ${id}${op.label.trim() ? `「${op.label.trim()}」` : ''}を残した（${lines} 行）`]);
  },

  record_answer: (run, op) => {
    const { s, ctx } = run;
    const found = findItem(s, op.item, run.refs);
    if (!found.ok) return found;
    // 相手の答えは言い換えない：引用を照合し、通った引用がそのまま原文になる
    const evidence = resolveEvidence(run, {
      path: op.path,
      quote: op.quote,
      ...(op.lines === undefined ? {} : { lines: op.lines }),
    });
    if (!evidence.ok) return evidence;
    const item = found.value;
    const ext = op.ext?.trim() || null;
    const ref = defineRef(run.refs, op.ref, answerId(s.seq.answer + 1));
    if (!ref.ok) return ref;
    const answer = addAnswer(
      s,
      {
        item: item.id,
        text: op.quote,
        from: op.from?.trim() || null,
        at: op.at?.trim() || null,
        via: 'extract',
        evidence: evidence.value,
        ext: ext ?? item.ext,
        recorded: ctx.now,
      },
      op.settles,
    );
    if (item.ext === null && ext !== null) item.ext = ext;
    const change = `${item.id} に${op.settles ? '' : '（答えになっていない）'}回答を記録した（${answer.id}・${evidence.value.path}）：${quoted(op.quote)}`;
    touchItem(run, item, change);
    return ok([change]);
  },

  explore: (run, op) => {
    const found = findAnswer(run.s, op.answer, run.refs);
    if (!found.ok) return found;
    const answer = found.value;
    answer.explored = true;
    answer.exploredNote = op.note;
    const change = `${answer.item} への返事（${answer.id}）を深掘り済みにした：${quoted(op.note, 40)}`;
    touchItem(run, mustItem(run.s, answer.item), change);
    return ok([change]);
  },
};
