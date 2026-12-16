// 削除したもの（ゴミ箱）の見え方：一覧・検索・digest・まとめから外すものの判定と、画面の「削除したもの」の並び。
// 削除の op は ops/trash.ts。
import type { IssueId, ThreadId } from './ids';
import { clip } from './labels';
import { plainOf } from './markdown';
import type { Deletion, Message, State, ViewTrash } from './model';

/**
 * メッセージが見えない理由：入れたもの（スレッドか、スレッドの外のメッセージの論点）ごと削除された・自分が削除された。
 * スレッド・論点の削除は、中のメッセージに印を付けずに一緒に隠す。両方なら入れたもの（先に戻すもの）
 */
export type MessageGone =
  | { readonly by: 'thread'; readonly thread: ThreadId }
  | { readonly by: 'issue'; readonly issue: IssueId }
  | { readonly by: 'message'; readonly deleted: Deletion };

/** メッセージが見えない理由（見えるなら null）。表示・参照の引き方・会話の判定が、これ 1 つで決める */
export function whyGone(state: State, m: Message): MessageGone | null {
  if (m.thread !== null) {
    if (state.threads[m.thread]?.deleted != null) return { by: 'thread', thread: m.thread };
  } else if (m.issue !== null && state.issues[m.issue]?.deleted != null) return { by: 'issue', issue: m.issue };
  return m.deleted === null ? null : { by: 'message', deleted: m.deleted };
}

/** メッセージが見えないか（一覧・検索・digest・まとめから外す） */
export const messageGone = (state: State, m: Message): boolean => whyGone(state, m) !== null;

/** 削除したもの（削除の新しい順、同じなら種類と ID の順）。一緒に隠れたメッセージは入れない（入っているものは、どれも戻せる） */
export function trashItems(state: State): ViewTrash[] {
  const out: ViewTrash[] = [];
  for (const i of Object.values(state.issues))
    if (i.deleted)
      out.push({
        kind: 'issue',
        id: i.id,
        title: i.title,
        deleted: { at: i.deleted.at, by: i.deleted.by, reason: i.deleted.reason },
        issue: null,
        thread: null,
        threads: i.deleted.threads.length,
      });
  for (const t of Object.values(state.threads))
    if (t.deleted)
      out.push({
        kind: 'thread',
        id: t.id,
        title: t.about,
        deleted: t.deleted,
        issue: t.issue,
        thread: null,
        threads: 0,
      });
  for (const m of Object.values(state.messages)) {
    const gone = whyGone(state, m);
    if (gone?.by !== 'message') continue;
    out.push({
      kind: 'message',
      id: m.id,
      title: clip(plainOf(m.text), 60),
      deleted: gone.deleted,
      issue: m.thread === null ? m.issue : (state.threads[m.thread]?.issue ?? null),
      thread: m.thread,
      threads: 0,
    });
  }
  for (const m of Object.values(state.materials))
    if (m.deleted)
      out.push({
        kind: 'material',
        id: m.id,
        title: m.title,
        deleted: m.deleted,
        issue: m.issues[0] ?? null,
        thread: null,
        threads: 0,
      });
  return out.sort((a, b) =>
    a.deleted.at !== b.deleted.at
      ? a.deleted.at < b.deleted.at
        ? 1
        : -1
      : a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id),
  );
}
