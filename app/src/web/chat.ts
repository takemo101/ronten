// スレッドのやり取り（チャット）の判断：チャットに出すメッセージ・同じ人の続けての発言のまとまり・発言ごとの決定。
// view から導くだけで、保存しない。部品（features/Messages.tsx・ThreadPane.tsx）は表示とイベントだけ。
import type { View, ViewDecision, ViewMessage, ViewThread } from '../shared/model';
import { decisionOf } from './names';

/** チャットに出すメッセージ（AI への問いと、その答えは AI に聞く欄に出す） */
export const chatMessages = (t: ViewThread): ViewMessage[] =>
  t.messages.filter((m) => m.kind !== 'ask' && !(m.kind === 'note' && m.replyTo !== null));

/** 並びの 1 つ：同じ人の続けての発言のまとまり、か、ほかのメッセージ（解説・下書き・メモ・隠した発言） */
export type Run =
  | { readonly kind: 'said'; readonly speaker: string; readonly list: readonly ViewMessage[] }
  | { readonly kind: 'other'; readonly message: ViewMessage };

/** 続けて同じ人（名簿の人か、名簿に無い名前）の隠していない発言を 1 つのまとまりに。ほかのメッセージは 1 つずつ */
export function runsOf(list: readonly ViewMessage[]): Run[] {
  const runs: Run[] = [];
  /** 続いているまとまり（最後に積んだのが発言のまとまりのときだけ） */
  let speaker: string | null = null;
  let group: ViewMessage[] = [];
  for (const m of list) {
    if (m.kind !== 'said' || m.hidden) {
      speaker = null;
      runs.push({ kind: 'other', message: m });
      continue;
    }
    const by = m.by ?? `name:${m.name ?? ''}`;
    if (by === speaker) {
      group.push(m);
      continue;
    }
    speaker = by;
    group = [m];
    runs.push({ kind: 'said', speaker, list: group });
  }
  return runs;
}

/**
 * スレッドの決定の置き場：根拠の発言がこのスレッドにある決定は、その発言の下（発言の ID ごと）。
 * 根拠の発言がこのスレッドに無い決定（人が書いた決定など）は、ログの末尾（loose）
 */
export function threadDecisions(
  view: View,
  t: ViewThread,
): { readonly byMessage: ReadonlyMap<string, readonly ViewDecision[]>; readonly loose: readonly ViewDecision[] } {
  const inThread = new Set<string>(t.messages.map((m) => m.id));
  const byMessage = new Map<string, ViewDecision[]>();
  const loose: ViewDecision[] = [];
  for (const id of t.decisions) {
    const d = decisionOf(view, id);
    if (!d) continue;
    if (d.message === null || !inThread.has(d.message)) {
      loose.push(d);
      continue;
    }
    const list = byMessage.get(d.message);
    if (list) list.push(d);
    else byMessage.set(d.message, [d]);
  }
  return { byMessage, loose };
}
