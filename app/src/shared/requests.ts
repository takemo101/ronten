// 人から AI への依頼（画面の「頼む」）：まだ答えていない依頼は、AI の番。
import { byId } from './ids';
import type { AiRequest, State } from './model';

/**
 * まだ答えていない依頼（ID の順）。issue を渡すとその論点の依頼だけ、null は案件の全体への依頼だけ、
 * 省くとすべて
 */
export function openRequests(state: State, issue?: string | null): AiRequest[] {
  return Object.values(state.requests)
    .filter((r) => r.answer === null && (issue === undefined || r.issue === issue))
    .sort(byId);
}
