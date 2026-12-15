// AI が作業しているかと、エージェントに言うこと。AI が実際に作業しているときだけ進行形の言葉にする。

import { isOpenAsk } from '../shared/conversation';
import type { View } from '../shared/model';
import { allMessages } from './names';

/**
 * AI が作業しているか：受信箱を AI に渡して応答を待つ間（`thinking`）だけ。AI が画面を待っているだけでは作業中にしない。
 * 渡してから長く応答が無い（`stalled`）ときも作業中にしない（止まっているかもしれない：『続けて』を出す）。
 * `issue` を渡すと、その論点（渡した受信箱が触った論点・答えていない問いのある論点）か。null は、どれかを作業しているか
 */
export function aiWorkingOn(
  view: View | null,
  thinking: { readonly issues: readonly string[]; readonly stalled: boolean } | null,
  issue: string | null,
): boolean {
  if (!view || !thinking || thinking.stalled) return false;
  if (issue === null || thinking.issues.includes(issue)) return true;
  return allMessages(view).some((m) => isOpenAsk(m) && m.issue === issue);
}

export const SAY_CONTINUE = '続けて';
/** 画面のサーバーが止まっているときに、エージェントに言うこと */
export const SAY_OPEN = '論点ボードを開いて';
