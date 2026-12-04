// 日時の書き方（web/when.ts）。
import { describe, expect, it } from 'vitest';
import { formatWhen } from '../../src/web/when';

describe('formatWhen', () => {
  it('日時は近いものを相対で（今日・昨日・今年は月日・ほかの年は年から）', () => {
    const now = new Date(2026, 11, 5, 9, 0);
    const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo, d, h, mi).toISOString();
    expect(formatWhen(at(2026, 11, 5, 0, 3), now)).toBe('今日 00:03');
    expect(formatWhen(at(2026, 11, 4, 23, 59), now)).toBe('昨日 23:59');
    expect(formatWhen(at(2026, 10, 29, 14, 2), now)).toBe('11/29 14:02');
    expect(formatWhen(at(2025, 11, 31, 8, 30), now)).toBe('2025/12/31 08:30');
  });
});
