// ルームのやり取り（view の timeline）：質問の案のまとまり・残りの案・送る文・送る前の AI の注意。

import { questionLine } from '../shared/export';
import type { ViewIssue, ViewMessage } from '../shared/model';
import { isPending } from '../shared/sending';
import { splitIds } from './idText';

/** やり取りの文（相手に出す文） */
export type LetterMessage = Extract<ViewMessage, { kind: 'letter' }>;

/** やり取りの質問 */
export type QuestionMessage = Extract<ViewMessage, { kind: 'question' }>;

/** やり取りの並び：1 件ずつか、同じ確認先の質問の案のまとまり（n 点。選んで文を作ってもらう） */
export type TimelineEntry =
  | { readonly kind: 'one'; readonly m: ViewMessage }
  | { readonly kind: 'drafts'; readonly party: string | null; readonly qs: readonly QuestionMessage[] };

/** まとめる鍵：案のまま・未決の質問（確認先ごと） */
const draftKey = (m: ViewMessage): string | null =>
  m.kind === 'question' && m.state === 'proposed' && isPending(m.itemStatus) ? `d:${m.party ?? ''}` : null;

/** 同じ確認先の案が 2 つ以上なら、1 つのまとまりにする（置く場所は、いちばん新しい点の位置） */
export function groupTimeline(list: readonly ViewMessage[]): TimelineEntry[] {
  const members = new Map<string, QuestionMessage[]>();
  for (const m of list) {
    const key = draftKey(m);
    if (key === null || m.kind !== 'question') continue;
    const qs = members.get(key);
    if (qs) qs.push(m);
    else members.set(key, [m]);
  }
  const out: TimelineEntry[] = [];
  for (const m of list) {
    const key = draftKey(m);
    const qs = key === null ? undefined : members.get(key);
    if (!qs || qs.length < 2 || m.kind !== 'question') {
      out.push({ kind: 'one', m });
      continue;
    }
    if (qs.at(-1) === m) out.push({ kind: 'drafts', party: m.party, qs });
  }
  return out;
}

/**
 * 残りの案：同じ確認先に、この案より新しい文がある（前に何点かを選んで文にした。選ばなかった点は案のまま残る）
 */
export const leftoverDrafts = (issue: ViewIssue, party: string | null, qs: readonly QuestionMessage[]): boolean => {
  // 案はやり取りの順（古い順）：最後がいちばん新しい
  const last = qs.at(-1)?.at ?? '';
  return issue.timeline.some((m) => m.kind === 'letter' && m.party === party && m.at >= last);
};

/** 単独の質問を送る文（1 件ならその行、何件かなら番号を付けて並べる。相手に出す形） */
export const letterText = (qs: readonly QuestionMessage[]): string =>
  qs.length === 1 && qs[0]
    ? questionLine(qs[0].text, qs[0].item, qs[0].ext)
    : qs.map((q, i) => `${i + 1}. ${questionLine(q.text, q.item, q.ext)}`).join('\n');

/**
 * 送る前の AI の注意：まだ送っていない質問（items）について、そのどれかが対象（item がそれ、か item が無く本文にその ID）で、
 * at より新しい AI のメッセージの最新。無ければ null
 */
export function sendNote(issue: ViewIssue, items: readonly string[], at: string): string | null {
  let note: string | null = null;
  for (const m of issue.timeline) {
    if (m.kind !== 'message' || m.at < at) continue;
    const about =
      (m.item !== null && items.includes(m.item)) ||
      (m.item === null && splitIds(m.text).some((p) => p.kind === 'id' && items.includes(p.id)));
    if (about) note = m.text;
  }
  return note;
}
