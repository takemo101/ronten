// 確認事項を相手に送る状態の規則：未決・送った・答えが来た・承認済みでまだ送っていない・社外か、と、確認先ごとに今送るもの。
// op（mark_sent ほか）・段階（progress）・書き出し（export）・画面の形（view）・やり取り（timeline）が、ここを通す。
import { byId } from './ids';
import type { Item, ItemStatus, Letter, State } from './model';

type SendState = Pick<Item, 'status' | 'askedAt' | 'letter' | 'draft'>;

/** 未決の状態 */
export const isPending = (s: ItemStatus): boolean => s === 'open' || s === 'asking';

/** 相手に送った（送った時刻がある・返事待ち）。答えが来たあとも真のまま（未決かどうかは見ない） */
export const wasSent = (item: Pick<Item, 'status' | 'askedAt'>): boolean =>
  item.askedAt !== null || item.status === 'asking';

/** 返事待ち：相手に送って、まだ未決 */
export const isAwaiting = (item: Pick<Item, 'status' | 'askedAt'>): boolean => isPending(item.status) && wasSent(item);

/** 答えが来た（答えあり・決着）。答えになっていない回答だけなら、未決のまま */
export const isAnswered = (s: ItemStatus): boolean => s === 'answered' || s === 'resolved';

/** 未決で、まだ相手に送っていない */
export const isNotSent = (item: Pick<Item, 'status' | 'askedAt'>): boolean =>
  item.status === 'open' && item.askedAt === null;

/** 承認済みで、まだ相手に送っていない 1 点の質問（相手に出す文に入れた質問は、文で送るので除く） */
export const isUnsent = (item: SendState): boolean =>
  isNotSent(item) && item.letter === null && item.draft?.state === 'approved';

/** 相手（社外）の確認先か。確認先が無い・社内は、相手に送らない */
export const isOutside = (party: string | null, internalParty: string | undefined): party is string =>
  party !== null && party !== internalParty;

/** 確認先に今送るもの（ID の順） */
export interface Unsent {
  /** 承認済みでまだ送っていない 1 点の質問 */
  readonly items: readonly Item[];
  /** OK 済みでまだ送っていない、相手に出す文 */
  readonly letters: readonly Letter[];
}

/** 開いた論点か未分類（保留・閉じた論点のものは送らない） */
const sendable = (state: State, issue: string | null): boolean =>
  issue === null || state.issues[issue]?.status === 'open';

/**
 * `party` はそろえた（正式な）名前。社内は相手に送らない（社内で決める）ので、何も無い。
 * mark_sent・export・画面の outbox が送るものは、すべてここで決める
 */
export function unsentFor(state: State, party: string, internalParty: string): Unsent {
  if (!isOutside(party, internalParty)) return { items: [], letters: [] };
  return {
    items: Object.values(state.items)
      .filter((i) => i.withdrawn === null && i.party === party && isUnsent(i) && sendable(state, i.issue))
      .sort(byId),
    letters: Object.values(state.letters)
      .filter((l) => l.party === party && l.state === 'approved' && sendable(state, l.issue))
      .sort(byId),
  };
}
