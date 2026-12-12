// 削除したもの（ゴミ箱）の見え方：一覧・検索・digest・まとめから外すものの判定と、画面の「削除したもの」の並び。
// 削除の op は ops/trash.ts。
import { clip } from './labels';
import { plainOf } from './markdown';
import type { Message, State, ViewTrash } from './model';

/**
 * メッセージが見えないか：自分が削除された・スレッドが削除された・スレッドの外のメッセージの論点が削除された
 * （スレッド・論点の削除は、中のメッセージに印を付けずに一緒に隠す）
 */
export function messageGone(state: State, m: Message): boolean {
  return m.deleted !== null || containerGone(state, m);
}

/** メッセージを入れたもの（スレッドか、スレッドの外のメッセージの論点）が削除されたか */
function containerGone(state: State, m: Message): boolean {
  if (m.thread !== null) return state.threads[m.thread]?.deleted != null;
  return m.issue !== null && state.issues[m.issue]?.deleted != null;
}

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
    if (m.deleted === null || containerGone(state, m)) continue;
    out.push({
      kind: 'message',
      id: m.id,
      title: clip(plainOf(m.text), 60),
      deleted: m.deleted,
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
