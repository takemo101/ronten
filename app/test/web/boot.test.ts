// @vitest-environment jsdom
// 起動データ（`#ronten-boot`）を読む：見本の view は通り、形の違いは最初の問題の場所を添えて「始められない」理由になる。内容はすべて作り物。
import { afterEach, describe, expect, test } from 'vitest';
import { readBoot } from '../../src/web/boot';
import { sampleView } from './sample';

function embed(text: string): void {
  document.body.innerHTML = '';
  const script = document.createElement('script');
  script.id = 'ronten-boot';
  script.type = 'application/json';
  script.textContent = text;
  document.body.append(script);
}

describe('起動データを読む', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('見本の view を埋め込んだ static は、その view で始まる', () => {
    const view = sampleView('static');
    embed(JSON.stringify({ mode: 'static', view, materialTexts: { 'A-001': '# 資料' } }));
    expect(readBoot(document)).toEqual({
      kind: 'ok',
      boot: { mode: 'static', view, materialTexts: { 'A-001': '# 資料' } },
    });
  });

  test('live は view が null でよい（最初の view をサーバーから読む）', () => {
    embed(JSON.stringify({ mode: 'live', view: null }));
    expect(readBoot(document)).toEqual({ kind: 'ok', boot: { mode: 'live', view: null } });
  });

  test('置換前の雛形は placeholder、無い・壊れた JSON は broken', () => {
    embed('__BOOT_JSON__');
    expect(readBoot(document)).toEqual({ kind: 'placeholder' });
    embed('{');
    expect(readBoot(document)).toMatchObject({
      kind: 'broken',
      reason: expect.stringContaining('JSON が壊れています'),
    });
    document.body.innerHTML = '';
    expect(readBoot(document)).toEqual({ kind: 'broken', reason: '#ronten-boot がありません' });
  });

  test('view の形が違えば、最初の問題の場所を添えて broken', () => {
    const view = sampleView('static');
    embed(JSON.stringify({ mode: 'static', view: { ...view, issues: [{ ...view.issues[0], counts: null }] } }));
    expect(readBoot(document)).toMatchObject({
      kind: 'broken',
      reason: expect.stringContaining('起動データの形が違います（view.issues.0.counts：'),
    });
    embed(JSON.stringify({ mode: 'static', view: null }));
    expect(readBoot(document)).toMatchObject({ kind: 'broken', reason: expect.stringContaining('（view：') });
  });
});
