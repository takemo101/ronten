// AI との会話（AI に聞く欄の対象ごとの、人の問いと AI の答え）。会話の鍵と、クリアで区切った「前の会話」を導く（保存するのは区切りの番号だけ）。
// 区切るのは問い（ask）と、その答え（問いへの note）だけ。メモは区切らない（論点の欄にも出る覚え書き）。
import { byId, idNumber } from './ids';
import type { Message, State, View, ViewMessage } from './model';
import { whyGone } from './trash';

/** 会話の場所（問い・メモと同じ欄）：スレッド → 資料 → 論点 → 全体の順に、最初にあるもの */
export interface ConversationPlace {
  readonly thread: string | null;
  readonly issue: string | null;
  readonly material: string | null;
}

/** 会話の鍵（`thread:S-001`・`material:A-001`・`issue:I-001`・`all`） */
export function conversationKey(place: ConversationPlace): string {
  if (place.thread !== null) return `thread:${place.thread}`;
  if (place.material !== null) return `material:${place.material}`;
  if (place.issue !== null) return `issue:${place.issue}`;
  return 'all';
}

/** 区切りより前の問い（その会話をクリアしたときのメッセージの採番以下） */
const clearedAsk = (cleared: State['aiCleared'], m: Message): boolean =>
  m.kind === 'ask' && idNumber(m.id) <= (cleared[conversationKey(m)] ?? 0);

/** クリアで区切った問いと、その答えの ID（「前の会話」。AI は読まない・ホストに写さない） */
export function clearedMessages(state: State): ReadonlySet<string> {
  const messages = Object.values(state.messages);
  const ids = new Set(messages.filter((m) => clearedAsk(state.aiCleared, m)).map((m) => m.id));
  for (const m of messages) if (m.kind === 'note' && m.replyTo !== null && ids.has(m.replyTo)) ids.add(m.id);
  return ids;
}

/** 区切れる問いがあるか（その会話の、区切りより後の、見えている問い。メモは数えない） */
export function hasCurrentAsks(state: State, key: string): boolean {
  const from = state.aiCleared[key] ?? 0;
  return Object.values(state.messages).some(
    (m) => m.kind === 'ask' && conversationKey(m) === key && idNumber(m.id) > from && whyGone(state, m) === null,
  );
}

/** AI がまだ答えていない問い（クリアで区切った問いは除く。AI はもう答えない） */
export const isOpenAsk = (m: ViewMessage): boolean => m.kind === 'ask' && !m.answered && !m.cleared;

/** AI がまだ答えていない問い（スレッドの中と外。ID の順）。digest の問いと status の数で同じ */
export function openAsks(view: View): ViewMessage[] {
  return [...view.asks, ...view.threads.flatMap((t) => t.messages)].filter(isOpenAsk).sort(byId);
}
