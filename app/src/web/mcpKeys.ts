// MCP の API キー（host の画面）：作るときの期限の選び方と、一覧の期限・使った日の書き方。
// 期限は、選んだ日数（今から）か、選んだ日の終わり（利用者の時刻の 23:59:59.999）。無期限は null。
import type { HostKey } from '../shared/host/wire';
import { dateKey, formatWhen } from './when';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** 日付で選べる先（CLI の --days の上限と同じ 10 年） */
const MAX_DAYS = 3650;

export const EXPIRY_CHOICES = [
  { value: '7', label: '7 日', days: 7 },
  { value: '30', label: '30 日', days: 30 },
  { value: '90', label: '90 日', days: 90 },
  { value: '365', label: '1 年', days: 365 },
  { value: 'none', label: '無期限', days: null },
  { value: 'date', label: '日付を選ぶ', days: null },
] as const;
export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number]['value'];
export const DEFAULT_EXPIRY: ExpiryChoice = '90';

/** 日付の欄で選べる範囲（`YYYY-MM-DD`。きょうから 10 年） */
export function dateRange(now: Date): { readonly min: string; readonly max: string } {
  return { min: dateKey(now), max: dateKey(new Date(now.getTime() + MAX_DAYS * DAY_MS)) };
}

/** 選んだ期限の時刻（ISO 8601。null＝無期限）。日付を選ぶときは `date`（`YYYY-MM-DD`）が要る */
export function expiresAtOf(
  choice: ExpiryChoice,
  date: string,
  now: Date,
): { readonly ok: true; readonly value: string | null } | { readonly ok: false; readonly error: string } {
  if (choice === 'none') return { ok: true, value: null };
  if (choice !== 'date') return { ok: true, value: new Date(now.getTime() + Number(choice) * DAY_MS).toISOString() };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (!m) return { ok: false, error: '期限の日付を選んでください' };
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
  const { min, max } = dateRange(now);
  if (date < min || date > max || Number.isNaN(end.getTime()))
    return { ok: false, error: '期限の日付は、きょうから 10 年のあいだで選んでください' };
  return { ok: true, value: end.toISOString() };
}

/** 一覧の期限：無期限・期限切れ・あと何日（1 日を切ったら何時間）と、その日時 */
export function expiryText(key: HostKey, now: Date): string {
  if (key.expiresAt === null) return '無期限';
  const left = Date.parse(key.expiresAt) - now.getTime();
  const when = formatWhen(key.expiresAt, now);
  if (isExpired(key, now)) return `期限切れ（${when}）`;
  const rest = left < DAY_MS ? `${Math.ceil(left / HOUR_MS)} 時間` : `${Math.ceil(left / DAY_MS)} 日`;
  return `あと ${rest}（${when} まで）`;
}

/** 期限切れか（ホストが一覧を返したあとに切れたものも） */
export function isExpired(key: HostKey, now: Date): boolean {
  return key.status === 'expired' || (key.expiresAt !== null && Date.parse(key.expiresAt) <= now.getTime());
}
