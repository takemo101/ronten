// AI との会話（AI に聞く欄の対象ごとの、人の問いと AI の答え）。会話の鍵と、クリアで区切った「前の会話」を導く（保存するのは区切りの番号だけ）。
// 区切るのは問い（ask）と、その答え（問いへの note）だけ。メモは区切らない（論点の欄にも出る覚え書き）。
import { idNumber } from './ids';
import type { Message, State, ViewMessage } from './model';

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

/** 区切れる問いがあるか（その会話の、区切りより後の問い。メモは数えない） */
export function hasCurrentAsks(state: State, key: string): boolean {
  const from = state.aiCleared[key] ?? 0;
  return Object.values(state.messages).some(
    (m) => m.kind === 'ask' && m.deleted === null && conversationKey(m) === key && idNumber(m.id) > from,
  );
}

/** AI がまだ答えていない問い（クリアで区切った問いは除く。AI はもう答えない） */
export const isOpenAsk = (m: ViewMessage): boolean => m.kind === 'ask' && !m.answered && !m.cleared;
