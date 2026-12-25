// 日時をそろえる規則：発言の日時（取り込んだ `YYYY-MM-DD`・`YYYY-MM-DDTHH:mm`、画面で押した UTC の時刻）は書いたまま保存し、
// 比べる・見せるときに、案件のタイムゾーン（設定の timezone）でここを通す。
// 日付だけの日時は暦の日のまま（時差で動かさない。並べるときは、その日の始まり）。

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/u;
/** タイムゾーンの無い時刻（`YYYY-MM-DDTHH:mm`。秒も可） */
const WALL_CLOCK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/u;

const formats = new Map<string, Intl.DateTimeFormat>();

function formatOf(zone: string): Intl.DateTimeFormat {
  const known = formats.get(zone);
  if (known) return known;
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  formats.set(zone, format);
  return format;
}

/** 動かしている環境のタイムゾーン（設定に無いときの既定） */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function isTimeZone(zone: string): boolean {
  try {
    formatOf(zone);
    return true;
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
}

/** その時刻の、UTC との差（ミリ秒。日本は +9 時間） */
function offsetAt(ms: number, zone: string): number {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const p of formatOf(zone).formatToParts(ms)) parts[p.type] = Number(p.value);
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = parts;
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(ms / 1000) * 1000;
}

/** 比べるための時刻（ミリ秒）。タイムゾーンの無いものは zone の時刻として読む。読めなければ NaN */
export function instantOf(at: string, zone: string): number {
  const day = DAY_ONLY.test(at);
  if (!day && !WALL_CLOCK.test(at)) return Date.parse(at);
  const wall = Date.parse(day ? `${at}T00:00Z` : `${at}Z`);
  if (Number.isNaN(wall)) return wall;
  // 差は、その時刻の差で引く（夏時間の切り替わりの前後のため、引いた時刻でもう一度）
  return wall - offsetAt(wall - offsetAt(wall, zone), zone);
}

/** 時刻つきは UTC の ISO 8601 に。日付だけ・読めないものはそのまま */
export function toUtc(at: string, zone: string): string {
  if (DAY_ONLY.test(at)) return at;
  const ms = instantOf(at, zone);
  return Number.isNaN(ms) ? at : new Date(ms).toISOString();
}

/** AI に見せる日時：時刻つきは zone の時刻（`2026-12-25T18:42+09:00`）。日付だけ・読めないものはそのまま */
export function zonedTime(at: string, zone: string): string {
  if (DAY_ONLY.test(at)) return at;
  const ms = instantOf(at, zone);
  if (Number.isNaN(ms)) return at;
  const offset = offsetAt(ms, zone);
  const minutes = Math.round(Math.abs(offset) / 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const sign = offset < 0 ? '-' : '+';
  return `${new Date(ms + offset).toISOString().slice(0, 16)}${sign}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** zone の暦の日（`YYYY-MM-DD`） */
export const zonedDay = (at: string, zone: string): string => zonedTime(at, zone).slice(0, 10);
