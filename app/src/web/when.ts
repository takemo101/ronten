// 日時の書き方（利用者の時刻で）。

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026/12/03 14:05`（利用者の時刻） */
export function formatAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `14:05`（時刻だけ。日の見出しの下に並べるとき） */
export function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 近い日は相対で：`今日`・`昨日`・`12/3`（今年）・`2025/12/3`（ほかの年）。日の見出しに使う。
 * 日の区切りは利用者の時刻（now と同じ暦の日か）
 */
export function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // 暦の日の差（夏時間で 1 日が 23・25 時間でも、丸めれば日数）
  const days = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) /
      86_400_000,
  );
  if (days === 0) return '今日';
  if (days === 1) return '昨日';
  const day = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? day : `${d.getFullYear()}/${day}`;
}

/** 近い日時は相対で：`今日 14:05`・`昨日 14:05`・`12/3 14:05`（今年）・`2025/12/3 14:05`（ほかの年） */
export function formatWhen(iso: string, now: Date): string {
  if (Number.isNaN(new Date(iso).getTime())) return iso;
  return `${dayLabel(iso, now)} ${formatClock(iso)}`;
}

/** 新しい順の並びを、日ごとに分ける（見出しは今日・昨日・12/3） */
export function byDay<T>(
  list: readonly T[],
  at: (t: T) => string,
  now: Date,
): { readonly day: string; readonly list: T[] }[] {
  const days: { day: string; list: T[] }[] = [];
  for (const t of list) {
    const day = dayLabel(at(t), now);
    const last = days.at(-1);
    if (last?.day === day) last.list.push(t);
    else days.push({ day, list: [t] });
  }
  return days;
}

/** `12/3`（短い日付。やり取りの一覧・「送った」の印） */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** その日の `YYYY-MM-DD`（その端末の暦で。論点の期限と比べる） */
export function dateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 論点の期限（`YYYY-MM-DD`。暦の日なので時差で動かさない）を `12/3` に。日付の形でなければそのまま */
export function formatDue(due: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/u.exec(due);
  return m ? `${Number(m[1])}/${Number(m[2])}` : due;
}
