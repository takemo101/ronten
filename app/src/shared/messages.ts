// メッセージの規則（op・view・画面が同じものを使う）：自分の側（あなた・社内）か。
// 送った下書きの導き方（sentDrafts）もここに置く（op の実装からは呼ぶだけ）。
import type { MessageId } from './ids';
import type { Message, PersonSide } from './model';

/** 自分の側（あなた・社内）か：返事待ち・下書きを送った人・送った下書きの判定で同じ */
export const isOwnSide = (side: PersonSide | undefined): boolean => side === 'me' || side === 'us';

/**
 * 送った下書き → 送った発言（人が下書きを「送った」にして足した、削除していない発言の draft）。
 * 送った下書きは、並びによらず送ったとみなし（view）、AI は直さない（人が送ったものは人のもの。削除は理由つきでできる）
 */
export function sentDrafts(messages: Iterable<Message>): Map<MessageId, MessageId> {
  const sent = new Map<MessageId, MessageId>();
  for (const m of messages) if (m.kind === 'said' && m.deleted === null && m.draft !== null) sent.set(m.draft, m.id);
  return sent;
}
