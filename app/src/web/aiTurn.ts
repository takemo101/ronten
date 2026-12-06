// だれの番・AI のすることの言い方（判断 16：言葉は少なく）。AI が実際に作業しているときだけ進行形にする。

import { TURN_LABELS } from '../shared/labels';
import type { Turn, View } from '../shared/model';
import { issueOfId } from './idText';

/**
 * だれの番の表示（「あなたの番」「AI の番」「返事待ち」「やることなし」）。
 * AI の番は、AI がその論点を実際に作業している（`working`）ときだけ「AI が作業中」
 */
export const turnText = (turn: Turn, working: boolean): string =>
  turn === 'ai' && working ? 'AI が作業中' : TURN_LABELS[turn];

/**
 * AI が作業しているか：受信箱を AI に渡して応答を待つ間（`thinking`）だけ。AI が画面を待っているだけでは作業中にしない。
 * 渡してから長く応答が無い（`stalled`）ときも作業中にしない（止まっているかもしれない：『続けて』を出す）。
 * `issue` を渡すと、その論点（渡した受信箱が触った論点・答えていない依頼のある論点）か。null は、どれかを作業しているか
 */
export function aiWorkingOn(
  view: View | null,
  thinking: { readonly issues: readonly string[]; readonly stalled: boolean } | null,
  issue: string | null,
): boolean {
  if (!view || !thinking || thinking.stalled) return false;
  if (issue === null) return true;
  if (thinking.issues.includes(issue)) return true;
  return view.requests.some(
    (r) => r.answer === null && (r.issue === issue || (r.item !== null && issueOfId(view, r.item)?.issue === issue)),
  );
}

export const SAY_CONTINUE = '続けて';
/** 画面のサーバーが止まっているときに、エージェントに言うこと */
export const SAY_OPEN = '論点ボードを開いて';

/** AI の番のとき、AI を進める言い方（「続けて」） */
export const AI_GO = `エージェントに『${SAY_CONTINUE}』と言うと進みます`;

/**
 * AI のすること：AI が動いている（`active`：画面を待っている・受け取って考えている）ときだけ進行形（「AI が書き直し中」）。
 * 動いていなければ「AI の番：〈task〉（エージェントに『続けて』と言うと進みます）」
 */
export const aiDoing = (active: boolean, doing: string, task: string): string =>
  active ? doing : `AI の番：${task}（${AI_GO}）`;
