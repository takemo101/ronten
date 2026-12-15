// AI との会話のクリア（人の op）：AI に聞く欄の会話を区切る・区切りを戻す。区切るのは問いと答えだけ（shared/conversation.ts）。
import { conversationKey, hasCurrentAsks } from '../conversation';
import type { HumanOp, State } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText, materialText, threadText } from './changes';
import { findIssue, findMaterial, findThread } from './refs';
import type { HumanSteps } from './run';

type ConversationOp = Extract<HumanOp, { op: 'clear_ai' | 'unclear_ai' }>;

/** 会話の場所を確かめる（どれか 1 つ。全部 null は全体）。鍵を返す */
function keyOf(s: State, op: ConversationOp): Result<string, string> {
  const given = [op.thread, op.issue, op.material].filter((x) => x !== null);
  if (given.length > 1) return fail('クリアする会話は、スレッド・論点・資料のどれか 1 つ（全部 null で全体）です');
  const found =
    op.thread !== null
      ? findThread(s, op.thread)
      : op.material !== null
        ? findMaterial(s, op.material)
        : op.issue !== null
          ? findIssue(s, op.issue)
          : ok(null);
  return found.ok ? ok(conversationKey(op)) : found;
}

/** 会話の名前（変更の文） */
const placeText = (s: State, op: ConversationOp): string =>
  op.thread !== null
    ? threadText(s, op.thread)
    : op.material !== null
      ? materialText(s, op.material)
      : op.issue !== null
        ? issueText(s, op.issue)
        : '案件の全体';

const issuesOf = (s: State, op: ConversationOp): (string | null)[] =>
  op.thread !== null
    ? [s.threads[op.thread]?.issue ?? null]
    : op.material !== null
      ? [...(s.materials[op.material]?.issues ?? [])]
      : [op.issue];

export const conversationHumanSteps: Pick<HumanSteps, 'clear_ai' | 'unclear_ai'> = {
  clear_ai: {
    apply: (run, op) => {
      const key = keyOf(run.s, op);
      if (!key.ok) return key;
      if (!hasCurrentAsks(run.s, key.value))
        return fail(`${placeText(run.s, op)}の AI との会話に、クリアする問いがありません`);
      run.s.aiCleared[key.value] = run.s.seq.message;
      return ok(null);
    },
    describe: (s, op) => `${placeText(s, op)}の AI との会話をクリアした（前の問いと答えは読まない）`,
    issues: issuesOf,
  },
  unclear_ai: {
    apply: (run, op) => {
      const key = keyOf(run.s, op);
      if (!key.ok) return key;
      const now = run.s.aiCleared[key.value];
      if (now === undefined) return fail(`${placeText(run.s, op)}の AI との会話は、クリアしていません`);
      if (op.through !== null && op.through >= now)
        return fail(`戻す区切り（${op.through}）は、今の区切り（${now}）より前にしてください`);
      if (op.through === null) delete run.s.aiCleared[key.value];
      else run.s.aiCleared[key.value] = op.through;
      return ok(null);
    },
    describe: (s, op) => `${placeText(s, op)}の AI との会話のクリアを元に戻した`,
    issues: issuesOf,
  },
};
