// 回答と取り込みの op。AI：取り込みを残す・回答を抜き出す（照合する）・深掘り済みにする。
// 人：その確認事項の場所で返事を書く（write_reply）・画面で書いた返事を取り消す（withdraw_reply）・その取り消しを戻す（restore_reply）。
// 長い文・複数の確認事項にまたがる文は、会話に貼って AI が add_intake で残す。

import { addAnswer, answersOf, isWrittenReply, latestAnswer, withdrawnReplyOf } from '../answers';
import { answerId, byId, intakeId } from '../ids';
import { clip } from '../labels';
import type { Answer, Intake, Item, State } from '../model';
import { fail, invariant, ok, type Result } from '../result';
import { isPending } from '../sending';
import { intakePath, textLines, wholeTextEvidence } from '../virtual';
import { quoted } from './changes';
import { defineRef, findAnswer, findItem, itemIssueId, mustItem } from './refs';
import { type AiSteps, type HumanRun, type HumanSteps, resolveEvidence, touchByHuman, touchItem } from './run';

/** 取り込みを残す（採番する）。取り消していない */
export function addIntake(s: State, fields: Omit<Intake, 'id' | 'withdrawn'>): Intake {
  s.seq.intake += 1;
  const intake: Intake = {
    id: intakeId(s.seq.intake),
    label: fields.label,
    text: fields.text,
    at: fields.at,
    read: fields.read,
    letter: fields.letter,
    withdrawn: null,
  };
  s.intakes[intake.id] = intake;
  return intake;
}

function findIntake(s: State, id: string): Result<Intake, string> {
  const intake = s.intakes[id];
  return intake ? ok(intake) : fail(`取り込み ${id} がありません`);
}

/** この返事（取り込み）を引用した回答（引用した回答を引いた回答も。ID の順）。返事は取り消してあること */
const answersFrom = (s: State, intake: Intake): Answer[] =>
  Object.values(s.answers)
    .filter((a) => a.evidence !== null && withdrawnReplyOf(s, a.evidence.path)?.id === intake.id)
    .sort(byId);

/** 回答の質問（重ならない。ID の順） */
const itemsOfAnswers = (s: State, answers: readonly Answer[]): Item[] =>
  [...new Set(answers.map((a) => a.item))].sort().map((id) => mustItem(s, id));

/** 返事が触れた論点：相手に出した文への返事は文の論点、質問への返事はその質問の論点（未分類は null） */
function replyIssue(s: State, intake: Intake): string | null {
  if (intake.letter !== null) return s.letters[intake.letter]?.issue ?? null;
  const path = intakePath(intake.id);
  const answer = Object.values(s.answers).find((a) => a.evidence?.path === path);
  return answer ? itemIssueId(s, answer.item) : null;
}

/** 人が取り消した・戻した返事が触れたもの（質問と論点）の更新の時刻を進める */
function touchReply(run: HumanRun, intake: Intake, items: readonly Item[]): void {
  for (const item of items) touchByHuman(run, item.issue, item);
  touchByHuman(run, replyIssue(run.s, intake));
}

const replyLabel = (intake: Intake): string =>
  `返事 ${intake.id}${intake.label ? `「${clip(intake.label, 40)}」` : ''}`;

export const answerHumanSteps: Pick<HumanSteps, 'write_reply' | 'withdraw_reply' | 'restore_reply'> = {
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
  withdraw_reply: {
    apply: (run, op) => {
      const { s, ctx } = run;
      const found = findIntake(s, op.intake);
      if (!found.ok) return found;
      const intake = found.value;
      if (!isWrittenReply(s, intake))
        return fail(`${intake.id} は画面で書いた返事ではありません（取り消せるのは、画面で書いた返事だけ）`);
      if (intake.withdrawn) return fail(`${intake.id} はもう取り消しています`);
      const withdrawn = { at: ctx.now, reason: op.reason?.trim() || null, reopened: [] as Item['id'][] };
      intake.withdrawn = withdrawn;
      // 答えとして数えなくなった回答の質問：ほかに答えが無ければ、答えありから未決（送っていれば返事待ち）に戻す
      const items = itemsOfAnswers(s, answersFrom(s, intake));
      for (const item of items)
        if (item.status === 'answered' && answersOf(s, item.id).length === 0) {
          item.status = item.askedAt !== null ? 'asking' : 'open';
          withdrawn.reopened.push(item.id);
        }
      touchReply(run, intake, items);
      return ok(null);
    },
    describe: (s, op) => {
      // 適用した直後に作る：取り込みは取り消してある
      const intake = s.intakes[op.intake];
      const w = intake?.withdrawn;
      invariant(intake && w, `${op.intake} を取り消していません`);
      const answers = answersFrom(s, intake).map((a) => a.id);
      return [
        `${replyLabel(intake)}を取り消した${w.reason ? `（理由：${quoted(w.reason)}）` : ''}`,
        ...(answers.length ? [`回答 ${answers.join('・')} は答えとして数えない`] : []),
        ...w.reopened.map((id) => `${id} を${s.items[id]?.status === 'asking' ? '返事待ち' : '未決'}に戻した`),
      ].join('。');
    },
    issue: (s, op) => {
      const intake = s.intakes[op.intake];
      return intake ? replyIssue(s, intake) : null;
    },
  },
  restore_reply: {
    apply: (run, op) => {
      const found = findIntake(run.s, op.intake);
      if (!found.ok) return found;
      const intake = found.value;
      if (!intake.withdrawn) return fail(`${intake.id} は取り消していません`);
      // 引用した回答は、戻す前（取り消してある間）に引く
      const items = itemsOfAnswers(run.s, answersFrom(run.s, intake));
      const { reopened } = intake.withdrawn;
      intake.withdrawn = null;
      // 取り消しで未決に戻した質問だけを、答えありに戻す（そのあと人が決着・やめたなどにしたものは触らない）
      for (const id of reopened) {
        const item = run.s.items[id];
        if (item && isPending(item.status)) item.status = 'answered';
      }
      touchReply(run, intake, items);
      return ok(null);
    },
    describe: (s, op) => {
      const intake = s.intakes[op.intake];
      return `${intake ? replyLabel(intake) : `返事 ${op.intake}`}の取り消しを戻した（引用した回答を、また答えとして数える）`;
    },
    issue: (s, op) => {
      const intake = s.intakes[op.intake];
      return intake ? replyIssue(s, intake) : null;
    },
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
