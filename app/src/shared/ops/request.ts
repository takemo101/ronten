// 依頼の op：人が AI に頼む（ask_ai）と、AI が何をしたかを返す（answer_request）。
// 依頼に応えて論点を操作するのは、同じ列のほかの op。決める操作（確定・聞かない・保留・ルールの承認）は人の op にしか無い。
import { ANSWER_ID, FACT_ID, ISSUE_ID, ITEM_ID, LETTER_ID, requestId } from '../ids';
import type { State } from '../model';
import { fail, invariant, ok } from '../result';
import { issueText, quoted, quotedPlain } from './changes';
import { findIssue, findItem, itemIssueId, mustIssue, realId } from './refs';
import { type AiSteps, type HumanSteps, touch, touchByHuman } from './run';

/** 変えたもの（論点・確認事項・文・回答・決まり）が、この適用の途中の状態にあるか */
const exists = (s: State, id: string): boolean =>
  s.issues[id] !== undefined ||
  s.items[id] !== undefined ||
  s.letters[id] !== undefined ||
  s.answers[id] !== undefined ||
  s.facts[id] !== undefined;

/** 変えたものの ID（論点・確認事項・回答・文・決まり） */
const CHANGED_ID = new RegExp([ISSUE_ID, ITEM_ID, ANSWER_ID, LETTER_ID, FACT_ID].map((p) => p.source).join('|'));

export const requestAiSteps: Pick<AiSteps, 'answer_request'> = {
  answer_request: (run, op) => {
    const request = run.s.requests[op.request];
    if (!request) return fail(`依頼 ${op.request} がありません`);
    if (request.answer !== null) return fail(`依頼 ${request.id} にはもう答えています`);
    const changed: string[] = [];
    for (const id of op.changed) {
      // 同じ列で足したもの（@ref）も書ける
      const real = realId(id, run.refs, CHANGED_ID, '変えたもの');
      if (!real.ok) return real;
      if (!exists(run.s, real.value)) return fail(`変えたもの ${real.value} がありません`);
      if (!changed.includes(real.value)) changed.push(real.value);
    }
    request.answer = { text: op.text, at: run.ctx.now, changed };
    const change = `依頼 ${request.id} に答えた${changed.length ? `（変えたもの：${changed.join('・')}）` : ''}：${quotedPlain(op.text)}`;
    if (request.issue !== null) touch(run, mustIssue(run.s, request.issue), change);
    return ok([change]);
  },
};

export const requestHumanSteps: Pick<HumanSteps, 'ask_ai'> = {
  ask_ai: {
    apply: ({ s, ctx }, op) => {
      const item = op.item === null ? ok(null) : findItem(s, op.item);
      if (!item.ok) return item;
      if (item.value && op.issue !== null && item.value.issue !== op.issue)
        return fail(`${item.value.id} は ${op.issue} の確認事項ではありません`);
      // 質問だけを書けば、その質問の論点への依頼
      const issueId = op.issue ?? item.value?.issue ?? null;
      const issue = issueId === null ? ok(null) : findIssue(s, issueId, true);
      if (!issue.ok) return issue;
      s.seq.request += 1;
      const id = requestId(s.seq.request);
      s.requests[id] = {
        id,
        issue: issue.value?.id ?? null,
        item: item.value?.id ?? null,
        text: op.text,
        at: ctx.now,
        answer: null,
      };
      touchByHuman({ s, ctx }, issue.value?.id ?? null);
      return ok(null);
    },
    describe: (s, op, at) => {
      // 適用した直後に作るので、その時刻の同じ文の依頼が、いま足した依頼
      const request = Object.values(s.requests).findLast((r) => r.at === at && r.text === op.text);
      invariant(request, '足した依頼がありません');
      const target =
        request.item !== null
          ? `${request.item}（${issueText(s, request.issue)}）`
          : request.issue !== null
            ? issueText(s, request.issue)
            : '案件の全体';
      return `${target}について AI に頼んだ（${request.id}）：${quoted(op.text, 80)}`;
    },
    issue: (s, op) => op.issue ?? (op.item === null ? null : itemIssueId(s, op.item)),
  },
};
