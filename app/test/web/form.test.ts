// 画面のフォームの検査（web/form.ts。zod）：欄ごとの最初のエラー文・省ける欄は null・URL と日付の書き方・字数の上限。
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  checkForm,
  chosen,
  optionalDate,
  optionalText,
  optionalUrl,
  pickedAtLeastOne,
  requiredText,
} from '../../src/web/form';

const form = z.object({
  title: requiredText('題', 5),
  note: optionalText,
  url: optionalUrl,
  at: optionalDate,
  by: chosen('だれの発言か'),
  agreed: pickedAtLeastOne<string>('合意した人', '人'),
});

describe('checkForm', () => {
  it('通れば、前後の空白を除き、空の省ける欄は null にした値', () => {
    expect(checkForm(form, { title: ' 予約 ', note: '  ', url: '', at: '', by: 'P-002', agreed: ['P-002'] })).toEqual({
      ok: true,
      value: { title: '予約', note: null, url: null, at: null, by: 'P-002', agreed: ['P-002'] },
    });
  });

  it('だめなら欄ごとに最初のエラー文（日本語）', () => {
    expect(checkForm(form, { title: '   ', note: '', url: 'example.com', at: '12/1', by: '', agreed: [] })).toEqual({
      ok: false,
      errors: {
        title: '題を書いてください',
        url: 'URL は http:// か https:// から書いてください',
        at: '日付を YYYY-MM-DD で選んでください',
        by: 'だれの発言かを選んでください',
        agreed: '合意した人を 1 人以上選んでください',
      },
    });
    expect(checkForm(form, { title: '長すぎる題です', note: '', url: '', at: '', by: 'P-1', agreed: ['x'] })).toEqual({
      ok: false,
      errors: { title: '題は 5 字までです' },
    });
  });
});
