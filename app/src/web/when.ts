// 日時の書き方（利用者の時刻で）。

const pad = (n: number) => String(n).padStart(2, '0');

/** `14:05`（時刻だけ） */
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

/** `12/3`（短い日付。確定日） */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 利用者の暦の日 `YYYY-MM-DD`（発言の日付の既定） */
export const dateKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 発言の日時の、利用者の暦の日（日付だけのものはそのまま） */
export const dayKey = (at: string): string => (/^\d{4}-\d{2}-\d{2}$/u.test(at) ? at : dateKey(new Date(at)));

/** 並びを日ごとにまとめる（並びの順のまま。日の見出しは dayLabel。日時の無いものは前の日に続ける） */
export function byDay<T>(
  list: readonly T[],
  at: (item: T) => string | null,
  now: Date,
): { readonly day: string; readonly list: T[] }[] {
  const days: { day: string; list: T[] }[] = [];
  for (const item of list) {
    const when = at(item);
    const day = when === null ? (days.at(-1)?.day ?? '') : dayOf(when, now);
    const last = days.at(-1);
    if (last && last.day === day) last.list.push(item);
    else days.push({ day, list: [item] });
  }
  return days;
}

/** 日の見出し：`YYYY-MM-DD` だけの日時は暦の日のまま（時差で動かさない） */
function dayOf(at: string, now: Date): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(at);
  return m ? dayLabel(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toISOString(), now) : dayLabel(at, now);
}

/** 発言の日時（`YYYY-MM-DD` だけなら日付だけ。暦の日なので時差で動かさない。時刻つきは近い日を相対で） */
export function formatSaid(at: string, now: Date): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/u.exec(at);
  return m ? `${Number(m[1])}/${Number(m[2])}` : formatWhen(at, now);
}
