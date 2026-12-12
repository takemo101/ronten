// @vitest-environment jsdom
// Markdown の全表記のうち、0.2.3 で足したもの：自動リンク・脚注・コードの色分け・資料の見出し（目次の飛び先）・数式と図の置き場。
// 図・数式は chunk を読めるときだけ描く（数式は KaTeX で実際に描く。図は jsdom で Mermaid が描けないので、chunk を差し替えて置き場を確かめる）。
// ライブラリの出力（SVG・HTML）は無害化してから ref に付ける。
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../../src/web/context';
import { contain, fitTransform, openingTransform, overflows } from '../../src/web/features/DiagramZoom';
import { DocTitleContext } from '../../src/web/features/Embeds';
import { headingAnchor, RichText } from '../../src/web/features/RichText';
import { highlight } from '../../src/web/markdown/highlight';
import { isLocalCss, sanitizeDiagram, sanitizeMath } from '../../src/web/markdown/purify';
import { createRontenStore } from '../../src/web/store';
import { sampleView } from './sample';
import { installBrowserFakes } from './support';

const renderDiagram = vi.hoisted(() => vi.fn<(code: string, dark: boolean) => Promise<DocumentFragment>>());
vi.mock('../../src/web/markdown/diagramChunk', () => ({ renderDiagram }));

// 返り値を返さない（beforeEach が返した関数は、テストのあとに呼ばれる）
beforeEach(() => {
  installBrowserFakes();
  localStorage.clear();
  renderDiagram.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const md = (text: string) => render(<RichText text={text} />).container;

/** chunk を読める画面（live）で描く */
function withChunks(children: ReactNode) {
  const store = createRontenStore({ mode: 'live', view: sampleView(), api: null });
  return render(
    <StoreProvider store={store} chunks>
      {children}
    </StoreProvider>,
  ).container;
}

describe('Markdown の表記', () => {
  it('表は横にスクロールする箱の中（狭い欄では箱の中だけ動き、端に「続きがある」影の目印を付ける枠）', () => {
    const el = md('| 論点 | もとにした決定 |\n|--|--|\n| 予約 | メールで送る |');
    const frame = el.querySelector('.scroll-frame.md-table-frame');
    expect(frame?.querySelector('.md-table table')).not.toBeNull();
  });

  it('自動リンク（URL をそのまま書く）は別タブのリンク', () => {
    const a = md('詳しくは https://example.com/spec を見る').querySelector('a');
    expect(a).toHaveAttribute('href', 'https://example.com/spec');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('脚注：参照は番号（出た順）、定義は終わりに並び、互いに飛べる。定義の無い参照は文字のまま', () => {
    const el = md('本文[^b] と[^a]、もう一度[^b]、無い[^x]。\n\n[^a]: 甲の説明\n[^b]: 乙の説明\n    続きの行');
    const refs = [...el.querySelectorAll('.md-fnref a')].map((a) => a.textContent);
    expect(refs).toEqual(['1', '2', '1']);
    const notes = el.querySelector('.md-footnotes');
    expect(notes?.querySelectorAll('li')).toHaveLength(2);
    expect(notes?.querySelector('li')).toHaveTextContent('乙の説明続きの行');
    const first = el.querySelector('.md-fnref a');
    expect(document.getElementById(first?.getAttribute('href')?.slice(1) ?? '')).toHaveTextContent('乙の説明');
    expect(el).toHaveTextContent('無い[^x]。');
  });

  it('コードは言語ごとに色分け（コメント・文字列・数・キーワード）。知らない言語は文字のまま', () => {
    const el = md("```ts\nconst a = 'x'; // 説明\nreturn 42;\n```\n\n```nothing\nconst a = 1\n```");
    const [ts, plain] = [...el.querySelectorAll('pre.md-code')];
    expect(ts?.querySelector('.tok-kw')).toHaveTextContent('const');
    expect(ts?.querySelector('.tok-str')).toHaveTextContent("'x'");
    expect(ts?.querySelector('.tok-com')).toHaveTextContent('// 説明');
    expect(ts?.querySelector('.tok-num')).toHaveTextContent('42');
    expect(ts).toHaveTextContent("const a = 'x'; // 説明 return 42;");
    expect(plain?.querySelector('span')).toBeNull();
  });

  it('色分けは文字列・コメントの中のキーワードを分けない。SQL は大文字・小文字を問わない', () => {
    expect(highlight('"if" # if', 'py').map((p) => p.kind)).toEqual(['str', null, 'com']);
    expect(highlight('SELECT 1', 'sql').map((p) => p.kind)).toEqual(['kw', null, 'num']);
  });

  it('資料の本文（outline）は見出しを 1 段大きくし、頭の段の見出しに目次の飛び先の id', () => {
    const el = render(<RichText text={'# 大\n\n## 中\n\n> ## 引用の中'} outline="mat-A-001" />).container;
    expect(el.querySelector('h3')).toHaveAttribute('id', headingAnchor('mat-A-001', 0));
    expect(el.querySelector('h4')).toHaveAttribute('id', headingAnchor('mat-A-001', 1));
    expect(el.querySelector('blockquote h4')).not.toHaveAttribute('id');
  });

  it('chunk を読まない画面：数式は書いた文字のまま、図はコードのまま（描けなかったとは言わない）', () => {
    const el = md('式 $x^2$ と\n\n$$\n\\frac{1}{2}\n$$\n\n```mermaid\ngraph LR\nA-->B\n```\n\n$5 と $10 は数式でない');
    expect(el.querySelector('.md-math:not([data-display]) .md-math-src')).toHaveTextContent('$x^2$');
    expect(el.querySelector('.md-math[data-display] code')).toHaveTextContent('\\frac{1}{2}');
    const figure = screen.getByRole('figure', { name: '図' });
    expect(figure).toHaveAttribute('data-state', 'code');
    expect(figure).toHaveTextContent('graph LR');
    expect(el.querySelectorAll('.md-math')).toHaveLength(2);
    expect(el).toHaveTextContent('$5 と $10 は数式でない');
    expect(renderDiagram).not.toHaveBeenCalled();
  });
});

describe('図・数式（chunk を読める画面）', () => {
  it('数式は KaTeX で描き、無害化した出力を置く（\\href はリンクにしない）。描けない式は書いた文字のまま', async () => {
    const el = withChunks(
      <RichText
        text={
          '文中 $a^2+b^2$ と\n\n```math\n\\sqrt{x}\n```\n\n悪い $\\href{javascript:alert(1)}{x}$ と壊れた $\\frac{1$'
        }
      />,
    );
    await waitFor(() => expect(el.querySelectorAll('.md-math[data-state="ok"]')).toHaveLength(3));
    expect(el.querySelector('.md-math[data-state="ok"] .katex')).not.toBeNull();
    expect(el.querySelector('.md-math[data-display][data-state="ok"] .katex-display')).not.toBeNull();
    expect(el.querySelector('a')).toBeNull();
    const bad = el.querySelector('.md-math[data-state="error"]');
    expect(bad).toHaveTextContent('$\\frac{1$');
    expect(bad?.getAttribute('title')).not.toBe('');
  });

  it('図は描いた SVG を置く。描けなければ「図を描けませんでした」とコード', async () => {
    renderDiagram.mockImplementation(async (code) => {
      if (code.includes('壊れ')) throw new Error('parse');
      return sanitizeDiagram(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 1200 300" style="max-width: 1200px;"><rect width="10" height="10"/></svg>',
      );
    });
    const el = withChunks(<RichText text={'```mermaid\ngraph LR\nA-->B\n```\n\n```mermaid\n壊れた図\n```'} />);
    const [ok, broken] = screen.getAllByRole('figure', { name: '図' });
    await waitFor(() => expect(ok).toHaveAttribute('data-state', 'ok'));
    expect(ok?.querySelector('.md-diagram-svg svg rect')).not.toBeNull();
    await waitFor(() => expect(broken).toHaveAttribute('data-state', 'error'));
    expect(broken).toHaveTextContent('図を描けませんでした');
    expect(broken).toHaveTextContent('壊れた図');
    expect(renderDiagram).toHaveBeenCalledWith('graph LR\nA-->B', false);
    expect(el.querySelectorAll('svg rect')).toHaveLength(1);
    // 欄の幅に縮めず、元の大きさ（viewBox）で置く
    const svg = ok?.querySelector('.md-diagram-svg svg');
    expect(svg).toHaveAttribute('width', '1200');
    expect(svg).toHaveAttribute('height', '300');
  });

  it('「図を拡大」：頭の題は図の直前の見出しと資料の題。道具の列（− ％ ＋・全体を表示・100%・ソース）と閉じる', async () => {
    const user = userEvent.setup();
    renderDiagram.mockImplementation(async () =>
      sanitizeDiagram('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 300"><text>大きな図</text></svg>'),
    );
    withChunks(
      <DocTitleContext value="窓口の予約業務の流れ">
        <RichText text={'## 予約から受け取りまで\n\n```mermaid\ngraph LR\nA-->B\n```'} />
      </DocTitleContext>,
    );
    await user.click(await screen.findByRole('button', { name: '図を拡大' }));
    const dialog = screen.getByRole('dialog', { name: '予約から受け取りまで' });
    expect(dialog).toHaveAttribute('data-variant', 'full');
    expect(dialog.querySelector('.dlg-sub')).toHaveTextContent('窓口の予約業務の流れ');
    const bar = within(dialog).getByRole('toolbar', { name: '図の道具' });
    expect(
      within(bar)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['縮小', '拡大', '全体を表示', '100%', 'Mermaid のソースを見る']);
    const stage = dialog.querySelector<HTMLElement>('.zoom-stage');
    expect(stage?.querySelector('svg')).toHaveTextContent('大きな図');
    await user.click(within(bar).getByRole('button', { name: '拡大' }));
    expect(within(bar).getByText('125%')).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: '縮小' }));
    expect(within(bar).getByText('100%', { selector: '.zoom-rate' })).toBeInTheDocument();
    // ソース（コピーできる）
    await user.click(within(bar).getByRole('button', { name: 'Mermaid のソースを見る' }));
    expect(within(dialog).getByRole('region', { name: 'Mermaid のソース' })).toHaveTextContent('graph LR A-->B');
    await user.click(within(dialog).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('拡大のキー：+ − 0 F。全体図は図が枠より大きいときだけ。案内は最初の 1 回だけ（覚える）', async () => {
    const user = userEvent.setup();
    // 図の枠は 400×300（狭い画面。開くと字が読める倍率で、はみ出す分は全体図）
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const w = this.classList.contains('zoom-port') ? 400 : 0;
      const h = this.classList.contains('zoom-port') ? 300 : 0;
      return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h, toJSON: () => ({}) } as DOMRect;
    });
    renderDiagram.mockImplementation(async () =>
      sanitizeDiagram('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 300"><text>図</text></svg>'),
    );
    withChunks(<RichText text={'```mermaid\ngraph LR\nA-->B\n```'} />);
    await user.click(await screen.findByRole('button', { name: '図を拡大' }));
    const dialog = screen.getByRole('dialog', { name: '図' });
    const mini = dialog.querySelector('.zoom-mini');
    const stage = dialog.querySelector<HTMLElement>('.zoom-stage');
    expect(stage?.style.transform).toContain('scale(0.875)');
    expect(mini).not.toHaveAttribute('hidden');
    expect(within(dialog).getByText('ドラッグ・ピンチで動かす／拡大')).toBeInTheDocument();
    await user.keyboard('f');
    expect(stage?.style.transform).toContain('scale(0.30');
    expect(mini).toHaveAttribute('hidden');
    await user.keyboard('0');
    expect(stage?.style.transform).toContain('scale(1)');
    expect(mini).not.toHaveAttribute('hidden');
    expect(within(dialog).queryByText('ドラッグ・ピンチで動かす／拡大')).toBeNull();
    await user.keyboard('+');
    expect(stage?.style.transform).toContain('scale(1.25)');
    await user.keyboard('-');
    expect(stage?.style.transform).toContain('scale(1)');
    const before = stage?.style.transform;
    await user.keyboard('{ArrowRight}');
    expect(stage?.style.transform).not.toBe(before);
    await user.click(within(dialog).getByRole('button', { name: '閉じる' }));
    // 2 度目は案内を出さない
    await user.click(screen.getByRole('button', { name: '図を拡大' }));
    expect(screen.queryByText('ドラッグ・ピンチで動かす／拡大')).toBeNull();
  });

  it('開いたときの見え方：どの幅も「全体」か「字が 14px になる倍率」の大きい方（縦は真ん中・はみ出すなら頭から）', () => {
    const port = { width: 1400, height: 800 };
    const wide = { width: 2100, height: 300 };
    expect(fitTransform(port, wide).k).toBeCloseTo(1368 / 2100, 3);
    const open = openingTransform(port, wide, 16);
    expect(open.k).toBeCloseTo(14 / 16, 3);
    expect(open.x).toBe(16);
    expect(open.y).toBeCloseTo((800 - 300 * open.k) / 2, 3);
    // 狭い枠も同じ決まり：字が読める倍率で、縦は真ん中・横は左から（はみ出す分は全体図と動かして見る）
    const small = openingTransform({ width: 390, height: 700 }, wide, 16);
    expect(small.k).toBeCloseTo(14 / 16, 3);
    expect(small.x).toBe(16);
    expect(small.y).toBeCloseTo((700 - 300 * small.k) / 2, 3);
    // 全体も上下の空白を均等に
    const whole = fitTransform({ width: 390, height: 700 }, wide);
    expect(whole.y).toBeCloseTo((700 - 300 * whole.k) / 2, 3);
    expect(overflows(port, wide, open)).toBe(true);
    // 道具で倍率を変えたあと：収まる向きは枠の中、はみ出す向きは枠を埋める
    const phone = { width: 390, height: 700 };
    expect(contain(phone, wide, { k: 1, x: 100, y: -120 })).toEqual({ k: 1, x: 16, y: 16 });
    expect(contain(phone, wide, { k: 1, x: -5000, y: 900 })).toEqual({ k: 1, x: 390 - 2100 - 16, y: 700 - 300 - 16 });
    expect(overflows(port, { width: 400, height: 200 }, openingTransform(port, { width: 400, height: 200 }, 16))).toBe(
      false,
    );
  });
});

describe('無害化', () => {
  it('図の SVG：script・foreignObject・リンク・外の画像・イベントの属性を落とし、図の形と配色（内の CSS）は残す', () => {
    const frag = sanitizeDiagram(
      [
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
        '<style>#m .node rect { fill: #eee; } marker { fill: url(#arrow); }</style>',
        '<script>alert(1)</script>',
        '<foreignObject><div onclick="alert(1)">html</div></foreignObject>',
        '<a href="javascript:alert(1)"><text>link</text></a>',
        '<image href="https://example.com/x.png"/>',
        '<g class="node"><rect width="5" height="5"/><text>ラベル</text></g>',
        '</svg>',
      ].join(''),
    );
    const box = document.createElement('div');
    box.append(frag);
    expect(box.querySelector('script, foreignObject, a, image')).toBeNull();
    expect(box.querySelector('svg')).not.toHaveAttribute('onload');
    expect(box.querySelector('g.node rect')).not.toBeNull();
    expect(box.querySelector('style')?.textContent).toContain('fill: #eee');
    expect(box).toHaveTextContent('ラベル');
  });

  it('図の CSS が外を読む（@import・外の url）なら中身を捨てる', () => {
    expect(isLocalCss('rect { fill: url(#g1); }')).toBe(true);
    expect(isLocalCss('@import "https://example.com/a.css";')).toBe(false);
    expect(isLocalCss('rect { background: url(https://example.com/a.png) }')).toBe(false);
    const box = document.createElement('div');
    box.append(sanitizeDiagram('<svg><style>@import url(https://example.com/x.css);</style><rect/></svg>'));
    expect(box.querySelector('style')?.textContent ?? '').toBe('');
  });

  it('数式の HTML：許可したタグと組版の style だけ（url・リンク・画像は落とす）', () => {
    const box = document.createElement('div');
    box.append(
      sanitizeMath(
        '<span class="katex" style="height:1.2em;vertical-align:-0.25em">x</span><span style="background:url(https://example.com/a)">y</span><a href="https://example.com">z</a><img src="x">',
      ),
    );
    expect(box.querySelector('.katex')).toHaveAttribute('style', 'height:1.2em;vertical-align:-0.25em');
    expect(box.querySelectorAll('[style]')).toHaveLength(1);
    expect(box.querySelector('a, img')).toBeNull();
  });
});
