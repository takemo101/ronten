// 純 JS の sha256 が、store の materialHash（node の sha256 の 16 進）と同じ値を返す（資料の本文のハッシュを、ホストと手元で同じにする）。
import { describe, expect, test } from 'vitest';
import { sha256Hex } from '../../src/shared';
import { materialHash } from '../../src/store/materials';

describe('sha256（純 JS）', () => {
  test.each([
    ['空文字', ''],
    ['短い英字', 'abc'],
    ['日本語', '予約の連絡はメールで送ってください。SMS は不要です。'],
    ['絵文字（サロゲートの対）', '確認😀済み🎉'],
    ['塊の境目（55・56・63・64・65 バイト）', 'a'.repeat(55)],
    ['塊の境目 56', 'a'.repeat(56)],
    ['塊の境目 63', 'a'.repeat(63)],
    ['塊の境目 64', 'a'.repeat(64)],
    ['塊の境目 65', 'a'.repeat(65)],
    ['長い文', '# 見積の条件\n\n- 予約の通知はメールだけ\n'.repeat(40_000)],
  ])('%s', (_label, text) => {
    expect(sha256Hex(text)).toBe(materialHash(text));
  });
});
