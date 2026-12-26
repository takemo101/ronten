// AI が作業しているか・AI の状態の印の分類・答えを待っている問いと、エージェントに言うこと。
// AI が実際に作業しているときだけ進行形の言葉にする。部品（features/AiStatus.tsx）は描画と移動だけ。

import { isOpenAsk } from '../shared/conversation';
import type { View, ViewMessage } from '../shared/model';
import type { AgentView } from '../shared/model/agentView';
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

/** 画面から動かすエージェント（選んでいなければ null） */
export const agentOf = (agent: AgentView | null): AgentView['agents'][number] | null =>
  agent?.agents.find((a) => a.id === agent.selected) ?? null;

/** 画面から動かしたエージェントが、いま作業しているか（「AI が作業中」を出す所の決め方は、受信箱を渡した AI と同じ） */
export const agentBusy = (agent: AgentView | null) =>
  agent && (agent.status === 'working' || agent.status === 'asking') ? { issues: agent.issues, stalled: false } : null;

export const SAY_CONTINUE = '続けて';
/** 画面のサーバーが止まっているときに、エージェントに言うこと */
export const SAY_OPEN = '論点ボードを開いて';

/** AI の状態の印の種類：考え中・応答なし・待機中・未接続・画面のサーバー停止。画面から動かすエージェントは、許可待ち・止まった、も */
export type AiKind = 'busy' | 'quiet' | 'waiting' | 'off' | 'down' | 'asking' | 'failed';

/** AI の状態：種類・全文（読み上げ・title・重ね表示の 1 行目）・止まっているか（未接続・応答なし。伝えることの数と『続けて』を出す） */
export interface AiState {
  readonly kind: AiKind;
  readonly text: string;
  readonly stopped: boolean;
}

const AGENT_KINDS: Readonly<Record<AgentView['status'], AiKind>> = {
  off: 'off',
  idle: 'waiting',
  working: 'busy',
  asking: 'asking',
  failed: 'failed',
};

/** 画面から動かすエージェントの今の 1 文 */
export function agentText(agent: AgentView | null): string {
  const label = agentOf(agent)?.label ?? 'AI';
  switch (agent?.status) {
    case 'asking':
      return `${label} が、あなたの許可を待っています`;
    case 'working':
      return `${label} が作業しています`;
    case 'failed':
      return `${label} が止まりました：${agent.error?.text ?? ''}`;
    default:
      return `${label} を使えます。聞くか「${SAY_CONTINUE}」を押すと、動いて答えます`;
  }
}

/**
 * 今の AI の状態。優先の順に：画面のサーバーにつながらない → 伝えることを届けている（AI が待っているとき）→
 * 応答なし（渡してから長く応答が無い）→ 考え中 → 待機中 → 未接続。画面から動かすエージェントを選んでいれば、その状態
 */
export function aiState(
  view: View,
  thinking: { readonly stalled: boolean } | null,
  offline: boolean,
  agent: AgentView | null = null,
): AiState {
  const of = (kind: AiKind, text: string): AiState => ({ kind, text, stopped: kind === 'off' || kind === 'quiet' });
  if (offline) return of('down', '画面のサーバーにつながりません（止まっています）');
  if (agentOf(agent) && agent) return of(AGENT_KINDS[agent.status], agentText(agent));
  if (view.inbox.count > 0 && view.ai.live) return of('busy', '決めたことを AI に届けています');
  if (thinking?.stalled)
    return of('quiet', `AI から応答がありません。エージェントに『${SAY_CONTINUE}』と言ってください`);
  if (thinking) return of('busy', 'AI が考えています');
  if (view.ai.live) return of('waiting', 'AI は画面を待っています。決めると、すぐ AI が続けます');
  return of('off', 'AI は画面を待っていません');
}

/** 答えを待っている問い（状態の重ね表示の並び：スレッドの中、外の順。どれを数えるかは shared/conversation の isOpenAsk） */
export const waitingAsks = (view: View): ViewMessage[] => allMessages(view).filter(isOpenAsk);
