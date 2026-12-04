// メモの op：人の覚え書き・AI への問い（memo）と、AI の答え（reply_memo）。
import { memoId } from '../ids';
import { issueLabel } from '../labels';
import type { State } from '../model';
import { fail, ok } from '../result';
import { issueText, quoted } from './changes';
import { findIssue, mustIssue } from './refs';
import { type AiSteps, type HumanSteps, touch } from './run';

export const memoAiSteps: Pick<AiSteps, 'reply_memo'> = {
  reply_memo: (run, op) => {
    const { s, ctx } = run;
    const issue = Object.values(s.issues).find((i) => i.memos.some((m) => m.id === op.memo));
    const ask = issue?.memos.find((m) => m.id === op.memo);
    if (!issue || !ask) return fail(`メモ ${op.memo} がありません`);
    if (ask.kind !== 'ask') return fail(`メモ ${op.memo} は AI への問いではありません`);
    s.seq.memo += 1;
    const id = memoId(s.seq.memo);
    issue.memos.push({ id, at: ctx.now, by: 'ai', kind: 'answer', text: op.text, replyTo: ask.id });
    const change = `${issueLabel(issue)}のメモの問い ${ask.id} に答えた（${id}）：${quoted(op.text)}`;
    touch(run, issue, change);
    return ok([change]);
  },
};

/** 人が書いたメモ（適用した直後に作るので、同じ文のいちばん新しい人のメモが、いま書いたメモ） */
const humanMemo = (s: State, issue: string, text: string) =>
  mustIssue(s, issue).memos.findLast((m) => m.by === 'human' && m.text === text);

export const memoHumanSteps: Pick<HumanSteps, 'memo'> = {
  memo: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      s.seq.memo += 1;
      found.value.memos.push({
        id: memoId(s.seq.memo),
        at: ctx.now,
        by: 'human',
        kind: op.ask ? 'ask' : 'note',
        text: op.text,
        replyTo: null,
      });
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => {
      const memo = humanMemo(s, op.issue, op.text);
      const id = memo ? `（${memo.id}）` : '';
      return op.ask
        ? `${issueText(s, op.issue)}のメモで AI に聞いた${id}：${quoted(op.text, 80)}`
        : `${issueText(s, op.issue)}にメモを書いた${id}：${quoted(op.text, 80)}`;
    },
    issue: (_s, op) => op.issue,
  },
};
