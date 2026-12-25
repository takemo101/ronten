import { describe, expect, test } from 'vitest';
import { configSchema, instantOf, localTimeZone, toUtc, zonedDay, zonedTime } from '../../src/shared';

describe('日時をそろえる', () => {
  test('タイムゾーンの無い時刻は案件の地域の時刻、書いてあればそのまま読む', () => {
    expect(toUtc('2026-12-25T11:20', 'Asia/Tokyo')).toBe('2026-12-25T02:20:00.000Z');
    expect(toUtc('2026-12-25T11:20+09:00', 'UTC')).toBe('2026-12-25T02:20:00.000Z');
    expect(toUtc('2026-12-25T02:20Z', 'Asia/Tokyo')).toBe('2026-12-25T02:20:00.000Z');
  });

  test('夏時間の前後でも、その日の時差で読む', () => {
    // 2026-03-08 2:00 に夏時間（-5 → -4）
    expect(toUtc('2026-03-08T01:30', 'America/New_York')).toBe('2026-03-08T06:30:00.000Z');
    expect(toUtc('2026-03-08T03:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
    expect(zonedTime('2026-03-08T07:30:00.000Z', 'America/New_York')).toBe('2026-03-08T03:30-04:00');
    expect(zonedTime('2026-12-25T06:00:00.000Z', 'Asia/Kolkata')).toBe('2026-12-25T11:30+05:30');
  });

  test('日付だけは暦の日のまま。比べるときは、その日の始まり', () => {
    expect(toUtc('2026-12-25', 'Asia/Tokyo')).toBe('2026-12-25');
    expect(zonedDay('2026-12-25', 'America/New_York')).toBe('2026-12-25');
    expect(instantOf('2026-12-25', 'Asia/Tokyo')).toBe(Date.parse('2026-12-24T15:00:00.000Z'));
  });

  test('無い日時（形は合うが暦に無い）は、そのまま返す', () => {
    expect(toUtc('2026-13-45T99:99', 'Asia/Tokyo')).toBe('2026-13-45T99:99');
    expect(zonedTime('2026-13-45T99:99', 'Asia/Tokyo')).toBe('2026-13-45T99:99');
  });
});

describe('設定の timezone', () => {
  test('無ければ読んだ環境のもの。無い地域の名前はエラー', () => {
    expect(configSchema.parse({}).timezone).toBe(localTimeZone());
    expect(configSchema.parse({ timezone: 'Asia/Tokyo' }).timezone).toBe('Asia/Tokyo');
    const bad = configSchema.safeParse({ timezone: '東京' });
    expect(bad.error?.issues[0]?.message).toBe('timezone は Asia/Tokyo のような地域の名前で書いてください');
  });
});
