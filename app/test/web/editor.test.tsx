// @vitest-environment jsdom
// 資料を直す画面：エディタとプレビューの対応（塊の頭の行・スクロールの写し方）・並べ方（広い幅は 2 列・中くらいは 3 つの切り替え）・
// 塊を押すとその行へ・カーソルのある塊の印・Tab の字下げ・⌘S で保存・「やめる」の確かめ・境の幅を覚える。
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lexMarkdown } from '../../src/shared/markdown';
import { indent } from '../../src/web/editor';
import { blockOfLine, blockStarts, lineOf, mapScroll, offsetOfLine } from '../../src/web/markdown/sourceMap';
import { A_FEE, sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

/** 作り物の資料（見出し・段落・表・図・箇条書き・数式・脚注） */
const DOC = [
  '# 延滞の扱い',
  '',
  '延滞が 2 日目から、',
  '新しい予約を止める。',
  '',
  '| 日数 | 予約 |',
  '|--|--|',
  '| 1 日目 | できる |',
  '',
  '```mermaid',
  'graph LR',
  'A-->B',
  '```',
  '',
  '- 窓口で伝える',
  '- メールで知らせる',
  '',
  '$$',
  'x = 1',
  '$$',
  '',
  '[^1]: 佐藤さんのメモ',
  '',
].join('\n');

beforeEach(() => {
  installBrowserFakes();
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

/** 画面の幅を決める（高さは 900px。matchMedia の min-・max-width と max-height を and と , で組んだものを見る） */
function viewport(width: number) {
  const height = 900;
  window.matchMedia = vi.fn((query: string) => {
    const matches = query.split(',').some((part) => {
      const conditions = [...part.matchAll(/\((min|max)-(width|height):\s*(\d+)px\)/gu)];
      return (
        conditions.length > 0 &&
        conditions.every(([, side, axis, px]) => {
          const size = axis === 'width' ? width : height;
          return side === 'min' ? size >= Number(px) : size <= Number(px);
        })
      );
    });
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    };
  }) as unknown as typeof window.matchMedia;
}

/** 資料（DOC）を開いて「直す」 */
async function openEditor(width: number) {
  viewport(width);
  const user = userEvent.setup();
  const view = sampleView();
  const server = fakeServer(view);
  server.materialTexts[A_FEE] = DOC;
  const rendered = renderApp({ view, server });
  act(() => rendered.store.getState().openMaterial(A_FEE));
  const reader = screen.getByRole('region', { name: '資料を読む' });
  await within(reader).findByRole('table');
  await user.click(within(reader).getByRole('button', { name: '直す' }));
  const editor = screen.getByRole('region', { name: '資料を直す' });
  const box = within(editor).getByRole<HTMLTextAreaElement>('textbox', { name: '本文（Markdown）' });
  const preview = editor.querySelector<HTMLElement>('.med-preview');
  if (!preview) throw new Error('プレビューの欄が無い');
  return { user, server, editor, box, preview, ...rendered };
}

describe('エディタとプレビューの対応（markdown/sourceMap.ts）', () => {
  it('頭の段の塊が始まる行は、トークンの元の文字の行', () => {
    const tokens = lexMarkdown(DOC);
    expect(tokens.map((t) => t.raw).join('')).toBe(DOC);
    const starts = blockStarts(tokens);
    const at = (type: string) => starts[tokens.findIndex((t) => t.type === type)];
    expect([
      at('heading'),
      at('paragraph'),
      at('table'),
      at('code'),
      at('list'),
      at('mathBlock'),
      at('footnote'),
    ]).toEqual([0, 2, 5, 9, 14, 17, 21]);
    expect(blockOfLine([0, 2, 5, 9], 7)).toBe(5);
    expect(blockOfLine([2, 5], 0)).toBeNull();
    expect(lineOf(DOC, offsetOfLine(DOC, 9))).toBe(9);
    expect(DOC.slice(offsetOfLine(DOC, 9)).startsWith('```mermaid')).toBe(true);
  });

  it('スクロールの位置は、対応の点の間を比で写す（増えない点は除く・頭より上と終わりより下はそのまま動かす）', () => {
    const anchors = [
      { from: 0, to: 0 },
      { from: 100, to: 300 },
      { from: 100, to: 320 },
      { from: 200, to: 250 },
      { from: 400, to: 500 },
    ];
    expect(mapScroll(anchors, 50)).toBe(150);
    expect(mapScroll(anchors, 250)).toBe(400);
    expect(mapScroll(anchors, 450)).toBe(550);
    expect(mapScroll([], 80)).toBe(80);
  });

  it('Tab は字下げ・選んだ行はまとめて・Shift+Tab で戻す', () => {
    expect(indent('ab', 1, 1, false)).toEqual({ text: 'a  b', start: 3, end: 3 });
    const two = indent('- 一\n- 二', 0, 7, false);
    expect(two.text).toBe('  - 一\n  - 二');
    expect(indent(two.text, two.start, two.end, true).text).toBe('- 一\n- 二');
  });
});

describe('資料を直す画面', () => {
  it('広い幅は 2 列（切り替えなし）。境の幅はキーで変えて、このブラウザに覚える', async () => {
    const { editor } = await openEditor(1440);
    expect(editor).toHaveAttribute('data-layout', 'split');
    expect(within(editor).queryByRole('group', { name: '見せ方' })).toBeNull();
    const handle = within(editor).getByRole('separator', { name: 'エディタの幅' });
    handle.focus();
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(Number(localStorage.getItem('ronten:material-editor-width'))).toBeGreaterThanOrEqual(280);
  });

  it('中くらいの幅は「書く｜プレビュー｜並べる」。並べると 2 列', async () => {
    const { user, editor } = await openEditor(900);
    const group = within(editor).getByRole('group', { name: '見せ方' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['書く', 'プレビュー', '並べる']);
    expect(editor).toHaveAttribute('data-layout', 'write');
    await user.click(within(group).getByRole('button', { name: '並べる' }));
    expect(editor).toHaveAttribute('data-layout', 'split');
  });

  it('打つとプレビューが変わる。カーソルのある塊に印、プレビューの塊を押すとエディタのその行へ', async () => {
    const { user, box, preview } = await openEditor(1440);
    await user.click(box);
    box.setSelectionRange(offsetOfLine(DOC, 6), offsetOfLine(DOC, 6));
    fireEvent.select(box);
    expect(preview.querySelector('.md-block[data-current]')).toHaveAttribute('data-line', '5');

    const list = preview.querySelector<HTMLElement>('.md-block[data-line="14"]');
    if (!list) throw new Error('箇条書きの塊が無い');
    await user.click(within(list).getByText('窓口で伝える'));
    expect(box.selectionStart).toBe(offsetOfLine(DOC, 14));
    expect(box).toHaveFocus();
    expect(preview.querySelector('.md-block[data-current]')).toHaveAttribute('data-line', '14');

    await user.type(box, '- 電話で知らせる{Enter}');
    await waitFor(() => expect(preview).toHaveTextContent('電話で知らせる'));
  });

  it('スクロールは触っている側からもう片方へ写す（塊の頭どうしが同じ高さ）', async () => {
    const { editor, preview } = await openEditor(1440);
    const pane = editor.querySelector<HTMLElement>('.med-editor');
    if (!pane) throw new Error('エディタの欄が無い');
    // 行は 20px ずつ・プレビューの塊は行の 3 倍の高さ（jsdom には配置が無いので、測る値を決める）
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('ed-line')) return Number(this.dataset.n) * 20 - 20;
      if (this.classList.contains('md-block')) return Number(this.dataset.line) * 60;
      return 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this === pane ? 2000 : 6000;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
    fireEvent.pointerEnter(pane);
    pane.scrollTop = 5 * 20 + 40; // 表の頭（5 行目）から 2 行下
    fireEvent.scroll(pane);
    await waitFor(() => expect(preview.scrollTop).toBeCloseTo(5 * 60 + (40 / 80) * 240, 0));
  });

  it('⌘S（Ctrl+S）で保存＝edit_material。直していなければ送らない', async () => {
    const { user, server, box } = await openEditor(1440);
    fireEvent.keyDown(document, { key: 's', metaKey: true });
    expect(server.ops).toEqual([]);
    await user.type(box, '追記');
    fireEvent.keyDown(document, { key: 's', ctrlKey: true });
    await waitFor(() => expect(server.ops).toEqual([{ op: 'edit_material', material: A_FEE, text: `${DOC}追記` }]));
    expect(screen.queryByRole('region', { name: '資料を直す' })).toBeNull();
  });

  it('やめる：直していれば確かめる（いいえなら残る）。直していなければすぐ閉じる', async () => {
    const { user, box, editor } = await openEditor(1440);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.type(box, 'x');
    await user.click(within(editor).getByRole('button', { name: 'やめる' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('region', { name: '資料を直す' })).toBeInTheDocument();
    confirm.mockReturnValue(true);
    await user.click(within(editor).getByRole('button', { name: '直すのをやめて戻る' }));
    expect(screen.queryByRole('region', { name: '資料を直す' })).toBeNull();

    await user.click(within(screen.getByRole('region', { name: '資料を読む' })).getByRole('button', { name: '直す' }));
    confirm.mockClear();
    await user.click(
      within(screen.getByRole('region', { name: '資料を直す' })).getByRole('button', { name: 'やめる' }),
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: '資料を直す' })).toBeNull();
  });
});
