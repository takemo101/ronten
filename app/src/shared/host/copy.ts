// ホストに写す状態（純粋）：AI との会話（人の問いと、その AI の答え）を外す。AI に聞くのは手元の画面だけで、チームの写しには見せない
// （ホストの画面のベル・MCP の digest・find・show にも出ない）。受信箱の AI との会話の op と、会話のクリアの区切りも外す。
// 外した問い・答えを指す欄（資料のもとにしたもの・添付・ほかの文の replyTo）からも外す（写しの参照をそろえる）。
// 資料のもとにしたものから外した数は conversationBasis に残す（ホストの画面と MCP の show で「AI との会話 n 件（ホストには出さない）」）。
// 採番（seq）は変えない：ホストで新しくできる ID は手元と同じ番号から進む（sync.ts の付け替え）。
import type { MessageId } from '../ids';
import type { State } from '../model';
import type { ConversationBasis } from '../view';
import { HOST_HUMAN_OPS } from './sync';

export interface HostCopyOf {
  readonly state: State;
  /** 資料 ID → もとにしたもののうち、写しから外した AI との会話の数（1 以上のものだけ） */
  readonly conversationBasis: ConversationBasis;
}

export function hostCopyOf(state: State): HostCopyOf {
  const all = Object.values(state.messages);
  const asks = new Set<string>(all.filter((m) => m.kind === 'ask').map((m) => m.id));
  const removed = new Set<string>(asks);
  for (const m of all) if (m.kind === 'note' && m.replyTo !== null && asks.has(m.replyTo)) removed.add(m.id);
  const kept = (id: MessageId) => !removed.has(id);
  const conversationBasis: Record<string, number> = {};
  const messages = Object.fromEntries(
    all
      .filter((m) => !removed.has(m.id))
      .map((m) => [m.id, m.replyTo !== null && removed.has(m.replyTo) ? { ...m, replyTo: null } : m] as const),
  );
  const materials = Object.fromEntries(
    Object.values(state.materials).map((m) => {
      const basis = m.basis.messages.filter(kept);
      const gone = m.basis.messages.length - basis.length;
      if (gone > 0) conversationBasis[m.id] = gone;
      return [m.id, { ...m, basis: { ...m.basis, messages: basis }, attached: m.attached.filter(kept) }] as const;
    }),
  );
  return {
    state: {
      ...state,
      messages,
      materials,
      // ホストで受けない op（AI との会話）は受信箱から外す
      inbox: state.inbox.filter((e) => HOST_HUMAN_OPS.has(e.op.op)),
      aiCleared: {},
    },
    conversationBasis,
  };
}
