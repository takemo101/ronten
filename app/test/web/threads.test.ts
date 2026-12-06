// 質問のカードの「ねらい」を出すか：元の問いが質問の文とほぼ同じ（言い直しただけ）なら出さない。
import { describe, expect, it } from 'vitest';
import { sameGist } from '../../src/web/threads';

describe('ねらいと質問の文がほぼ同じか', () => {
  it('どちらかがもう一方を含む・言い直しただけなら同じ（ねらいを出さない）', () => {
    expect(sameGist('科目を増やす予定はあるか', '来年度に科目を増やす予定はありますか。')).toBe(true);
    expect(sameGist('キャンセルの締め切り時刻を確かめる', 'キャンセルの締め切りは何時ですか？')).toBe(true);
  });

  it('聞いていることが違えば別（ねらいを出す）', () => {
    expect(sameGist('予約の上限の人数', '当日のキャンセルは受け付けますか。')).toBe(false);
  });
});
