// メモの op：人の覚え書き（memo）。AI に頼むことは、依頼（ops/request.ts の ask_ai）。
import { memoId } from '../ids';
import { invariant, ok } from '../result';
import { issueText, quotedPlain } from './changes';
import { findIssue, mustIssue } from './refs';
import type { HumanSteps } from './run';

export const memoHumanSteps: Pick<HumanSteps, 'memo'> = {
  memo: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      s.seq.memo += 1;
      found.value.memos.push({ id: memoId(s.seq.memo), at: ctx.now, text: op.text });
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op, at) => {
      // 適用した直後に作るので、その時刻の同じ文のメモが、いま書いたメモ
      const memo = mustIssue(s, op.issue).memos.findLast((m) => m.at === at && m.text === op.text);
      invariant(memo, `${op.issue} に書いたメモがありません`);
      return `${issueText(s, op.issue)}にメモを書いた（${memo.id}）：${quotedPlain(op.text, 80)}`;
    },
    issue: (_s, op) => op.issue,
  },
};
