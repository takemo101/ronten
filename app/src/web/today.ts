// きょう（ホーム）に並べるもの：送る文の下書き（送っていないもの）・返事が遅れているスレッド・最近動いたスレッド。
import type { View, ViewMessage, ViewThread } from '../shared/model';

/** 送る文の下書き（隠していない・送ったとみなしていない。スレッドの ID の順、スレッドの中は発言の順） */
export const pendingDrafts = (view: View): { readonly thread: ViewThread; readonly message: ViewMessage }[] =>
  view.threads.flatMap((thread) =>
    thread.messages.flatMap((message) =>
      message.kind === 'draft' && !message.done && !message.hidden ? [{ thread, message }] : [],
    ),
  );

/** 返事が遅れているスレッド（待っている長い順） */
export const lateThreads = (view: View): ViewThread[] =>
  view.threads
    .filter((t) => t.late)
    .sort((a, b) => (a.waitingSince ?? a.created).localeCompare(b.waitingSince ?? b.created));

/** 最近動いたスレッド（新しい順に n 件） */
export const RECENT_THREADS = 5;
export const recentThreads = (view: View): ViewThread[] =>
  [...view.threads].sort((a, b) => b.activity.localeCompare(a.activity)).slice(0, RECENT_THREADS);

/** その時刻から今まで、何日たったか（切り捨て） */
export const daysSince = (iso: string, now: Date): number =>
  Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000));
