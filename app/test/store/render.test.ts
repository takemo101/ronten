import { deflateSync, strToU8 } from 'fflate';
import { describe, expect, test } from 'vitest';
import { decodeText, kindOf, type Rendered, renderFile } from '../../src/store/render';
import { makeDocx, makePptx, makeXlsx } from '../support/office';

const lines = (r: Rendered): readonly string[] => {
  if (!r.readable) throw new Error(r.reason);
  return r.lines;
};

describe('資料の描画', () => {
  test('Excel：シート名と行番号つきで 1 行 1 行。空の行は出さない。共有文字列・インライン文字列・数値', () => {
    const data = makeXlsx({
      確認一覧: [['ID', '内容', '件数'], null, ['Q-1', { inline: '締め日 & 支払日' }, 3], ['Q-2', null, 1.5]],
      メモ: [[null], ['補足']],
    });
    expect(lines(renderFile('x.xlsx', 'xlsx', data))).toEqual([
      '確認一覧!R1: ID | 内容 | 件数',
      '確認一覧!R3: Q-1 | 締め日 & 支払日 | 3',
      '確認一覧!R4: Q-2 |  | 1.5',
      'メモ!R2: 補足',
    ]);
  });

  test('Word：1 段落 1 行（段落の設定のタブ位置は文字にしない）', () => {
    const data = makeDocx(['第 1 条 目的', '', '本書は\t見本の契約である。']);
    expect(lines(renderFile('x.docx', 'docx', data))).toEqual(['第 1 条 目的', '本書は\t見本の契約である。']);
  });

  test('PowerPoint：[slide N] の見出しと段落。並びは presentation.xml の順', () => {
    const data = makePptx([['一枚目の題', '一枚目の本文'], ['二枚目の題']]);
    expect(lines(renderFile('x.pptx', 'pptx', data))).toEqual([
      '[slide 1]',
      '二枚目の題',
      '[slide 2]',
      '一枚目の題',
      '一枚目の本文',
    ]);
  });

  test('draw.io：[page N] の見出しと、図形の文字の表示の行。HTML のタグを外し、圧縮されたページも読む', () => {
    const page2 =
      '<mxGraphModel><root><mxCell id="a" value="圧縮された&lt;br&gt;ページの文字" vertex="1"/></root></mxGraphModel>';
    const packed = btoa(String.fromCharCode(...deflateSync(strToU8(encodeURIComponent(page2)))));
    const xml =
      '<mxfile><diagram id="p1" name="申込 &amp; 開始"><mxGraphModel><root><mxCell id="0"/>' +
      '<UserObject label="&lt;div&gt;止めたことを&lt;/div&gt;&lt;div&gt;知らせる&amp;nbsp;方向&lt;/div&gt;" id="u"><mxCell vertex="1"/></UserObject>' +
      '<mxCell id="e" value="はい" edge="1"/><mxCell id="s" value="" vertex="1"/></root></mxGraphModel></diagram>' +
      `<diagram id="p2" name="二枚目">${packed}</diagram></mxfile>`;
    expect(kindOf('図/要件マップ.drawio')).toBe('drawio');
    expect(lines(renderFile('x.drawio', 'drawio', new TextEncoder().encode(xml)))).toEqual([
      '[page 1] 申込 & 開始',
      '止めたことを',
      '知らせる 方向',
      'はい',
      '[page 2] 二枚目',
      '圧縮された',
      'ページの文字',
    ]);
  });

  test('テキストは UTF-8、だめなら Shift_JIS', () => {
    expect(decodeText(new TextEncoder().encode('日本語'))).toBe('日本語');
    expect(decodeText(new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]))).toBe('日本語');
  });

  test('壊れた zip・知らない種類は読めない（理由つき）', () => {
    expect(renderFile('x.xlsx', 'xlsx', new Uint8Array([1, 2, 3]))).toEqual({
      readable: false,
      reason: expect.stringContaining('zip として開けません'),
    });
    // zip としては開けるが、Word の本文が無い（別の形のファイル）
    expect(renderFile('x.docx', 'docx', makeXlsx({ 表: [['a']] }))).toEqual({
      readable: false,
      reason: expect.stringContaining('word/document.xml がありません'),
    });
    // 圧縮されたページがほどけない draw.io
    const drawio = new TextEncoder().encode('<mxfile><diagram id="p" name="壊れた">!!!</diagram></mxfile>');
    expect(renderFile('x.drawio', 'drawio', drawio)).toEqual({
      readable: false,
      reason: expect.stringContaining('圧縮されたページを展開できません'),
    });
    expect(kindOf('a.png')).toBe('binary');
    expect(renderFile('a.png', 'binary').readable).toBe(false);
    expect(kindOf('資料/a.MD')).toBe('text');
  });

  test('壊れた文字参照（文字の範囲の外）は、読めない資料にせず書いた文字のまま', () => {
    const xml =
      '<mxfile><diagram id="p" name="図"><mxGraphModel><mxCell id="a" value="参照 &#99999999; の文"/></mxGraphModel></diagram></mxfile>';
    expect(lines(renderFile('x.drawio', 'drawio', new TextEncoder().encode(xml)))).toEqual([
      '[page 1] 図',
      '参照 &#99999999; の文',
    ]);
  });
});
