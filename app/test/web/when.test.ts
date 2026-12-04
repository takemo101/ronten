// 日時の書き方（web/when.ts）。
import { describe, expect, it } from 'vitest';
import { dayLabel, formatWhen } from '../../src/web/when';

const now = new Date(2026, 11, 5, 9, 0);
const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo, d, h, mi).toISOString();

describe('formatWhen', () => {
  it('日時は近いものを相対で（今日・昨日・今年は月日・ほかの年は年から）', () => {
    expect(formatWhen(at(2026, 11, 5, 0, 3), now)).toBe('今日 00:03');
    expect(formatWhen(at(2026, 11, 4, 23, 59), now)).toBe('昨日 23:59');
    expect(formatWhen(at(2026, 10, 29, 14, 2), now)).toBe('11/29 14:02');
    expect(formatWhen(at(2025, 11, 31, 8, 30), now)).toBe('2025/12/31 08:30');
  });
});

describe('dayLabel', () => {
  it('日の見出しは暦の日で（夜中をまたげば昨日）', () => {
    expect(dayLabel(at(2026, 11, 5, 0, 0), now)).toBe('今日');
    expect(dayLabel(at(2026, 11, 4, 23, 59), now)).toBe('昨日');
    expect(dayLabel(at(2026, 11, 3, 23, 59), now)).toBe('12/3');
    expect(dayLabel(at(2025, 11, 31, 8, 30), now)).toBe('2025/12/31');
  });
});
