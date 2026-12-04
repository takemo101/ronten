import { describe, expect, test } from 'vitest';
import { indexLines, locateQuote, parseLineHint } from '../../src/shared';

const doc = indexLines([
  '# 見本の仕様',
  '',
  '月末締めの請求は、翌月 10 日までに送る。',
  '振込手数料は 受け取る側 が持つ。',
  '解約は 30 日前までに書面で申し出る。',
  '請求書の様式は別紙のとおり。',
]);

describe('根拠の照合', () => {
  test('資料に無い引用はエラー', () => {
    const r = locateQuote(doc, '請求は毎週送る');
    expect(r.ok).toBe(false);
  });

  test('行がずれていても、資料のどこかにあれば近い位置に直る', () => {
    const r = locateQuote(doc, '解約は 30 日前までに書面で申し出る', [2, 2]);
    expect(r).toEqual({ ok: true, value: { lines: [5, 5], relocated: true } });
  });

  test('書いた範囲に引用があれば、その範囲のまま', () => {
    const r = locateQuote(doc, '振込手数料は', [3, 5]);
    expect(r).toEqual({ ok: true, value: { lines: [3, 5], relocated: false } });
  });

  test('空白・全角半角の違いがあっても当たる', () => {
    const r = locateQuote(doc, '振込手数料は受け取る側が持つ');
    expect(r.ok && r.value.lines).toEqual([4, 4]);
    const wide = locateQuote(doc, '翌月１０日までに送る'); // 全角の数字
    expect(wide.ok && wide.value.lines).toEqual([3, 3]);
  });

  test('行をまたぐ引用は、またいだ範囲になる', () => {
    const r = locateQuote(doc, '書面で申し出る。請求書の様式');
    expect(r.ok && r.value.lines).toEqual([5, 6]);
  });

  test('正規化して 4 文字未満の引用はエラー（どこにでも当たる）。ただし全文がそれだけの短い返事は、全文なら引ける', () => {
    expect(locateQuote(doc, ' 請 求 ').ok).toBe(false);
    expect(locateQuote(doc, '請求書の').ok).toBe(true);
    const reply = indexLines(['含める']);
    expect(locateQuote(reply, '含める')).toEqual({ ok: true, value: { lines: [1, 1], relocated: false } });
    expect(locateQuote(reply, '含め').ok).toBe(false);
  });

  test('lines は [a, b]・数・"a-b" で書ける', () => {
    expect(parseLineHint([3, 4])).toEqual({ ok: true, value: [3, 4] });
    expect(parseLineHint(7)).toEqual({ ok: true, value: [7, 7] });
    expect(parseLineHint('12-15')).toEqual({ ok: true, value: [12, 15] });
    expect(parseLineHint('abc').ok).toBe(false);
    expect(parseLineHint([5, 2]).ok).toBe(false);
  });
});
