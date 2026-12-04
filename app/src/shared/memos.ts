// 論点のメモ：人の覚え書き・AI への問い・AI の答え。
import type { Memo } from './model';

/** AI がまだ答えていない、人から AI への問い（書いた順） */
export function unansweredAsks(memos: readonly Memo[]): Memo[] {
  const answered = new Set(memos.flatMap((m) => (m.kind === 'answer' && m.replyTo !== null ? [m.replyTo] : [])));
  return memos.filter((m) => m.kind === 'ask' && !answered.has(m.id));
}
