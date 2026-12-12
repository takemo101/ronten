// @vitest-environment jsdom
// draw.io の図（```drawio）：置き場（chunk を読まない画面はソースのまま）・描けたら SVG（DOM で組む。文字は文字）・圧縮された <diagram>・
// ライト/ダーク・失敗の表示（「図を描けませんでした（draw.io）」と理由とソース）・図の拡大（Mermaid と共用。ソースは draw.io）。
// 描画は rikai から移した本物の chunk（markdown/drawioChunk.ts）を jsdom で動かす（文字幅は近似）。
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { deflateSync, strToU8 } from 'fflate';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../../src/web/context';
import { RichText } from '../../src/web/features/RichText';
import { renderDrawio } from '../../src/web/markdown/drawioChunk';
import { createRontenStore } from '../../src/web/store';
import { SAMPLE_DRAWIO, sampleView } from './sample';
import { installBrowserFakes } from './support';

beforeEach(() => {
  installBrowserFakes();
  localStorage.clear();
  // jsdom には canvas が無い：文字幅は近似で測る
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.dataset.theme;
});

const block = (xml: string) => `## 予約の流れ\n\n\`\`\`drawio\n${xml}\n\`\`\``;

/** chunk を読める画面（live）で描く */
function withChunks(children: ReactNode) {
  const store = createRontenStore({ mode: 'live', view: sampleView(), api: null });
  return render(
    <StoreProvider store={store} chunks>
      {children}
    </StoreProvider>,
  ).container;
}

describe('draw.io の図', () => {
  it('chunk を読まない画面：図はソースのまま（描けなかったとは言わない）', () => {
    render(<RichText text={block(SAMPLE_DRAWIO)} />);
    const figure = screen.getByRole('figure', { name: '図' });
    expect(figure).toHaveAttribute('data-lang', 'drawio');
    expect(figure).toHaveAttribute('data-state', 'code');
    expect(figure).toHaveTextContent('<mxGraphModel>');
    expect(figure).not.toHaveTextContent('描けませんでした');
  });

  it('描けたら SVG を元の大きさで置く。図形の文字は文字（読み上げの名前にも）・指定の色はそのまま', async () => {
    withChunks(<RichText text={block(SAMPLE_DRAWIO)} />);
    const figure = screen.getByRole('figure', { name: '図' });
    await waitFor(() => expect(figure).toHaveAttribute('data-state', 'ok'));
    const svg = figure.querySelector('.md-diagram-svg svg');
    expect(svg?.getAttribute('aria-label')).toContain('予約を受ける');
    expect([...(svg?.querySelectorAll('text') ?? [])].map((t) => t.textContent).join('')).toContain('予約を受ける');
    expect(svg?.getAttribute('width')).toMatch(/^\d+$/u);
    expect(svg?.querySelector('[fill="#dae8fc"]')).not.toBeNull();
    expect(svg?.querySelector('foreignObject, script, image')).toBeNull();
  });

  it('ラベルの HTML は文字だけにする（スクリプト・画像・リンクを作らない）', async () => {
    const xml =
      '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      '<mxCell id="a" value="&lt;b&gt;受付&lt;/b&gt;&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(1)&lt;/script&gt;" style="html=1;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="40" as="geometry"/></mxCell>' +
      '</root></mxGraphModel>';
    const { svg } = await renderDrawio(xml, false);
    expect(svg.textContent).toContain('受付');
    expect(svg.textContent).not.toContain('alert');
    expect(svg.querySelector('script, img, image, a, foreignObject')).toBeNull();
  });

  it('圧縮された <mxfile><diagram> も描く', async () => {
    const inner = SAMPLE_DRAWIO;
    const packed = btoa(String.fromCharCode(...deflateSync(strToU8(encodeURIComponent(inner)))));
    const { svg } = await renderDrawio(`<mxfile><diagram id="p" name="ページ1">${packed}</diagram></mxfile>`, false);
    expect(svg.textContent).toContain('確保の知らせ');
  });

  it('ライト/ダーク：標準の色は画面のトークン（落ちたときの色は配色ごと）。配色が変わると描き直す', async () => {
    const light = await renderDrawio(SAMPLE_DRAWIO, false);
    const dark = await renderDrawio(SAMPLE_DRAWIO, true);
    const strokes = (svg: SVGSVGElement) => [...svg.querySelectorAll('[stroke]')].map((e) => e.getAttribute('stroke'));
    expect(strokes(light.svg)).toContain('var(--dx-ink, #000000)');
    expect(strokes(dark.svg)).toContain('var(--dx-ink, #e4e4e7)');

    withChunks(<RichText text={block(SAMPLE_DRAWIO)} />);
    const figure = screen.getByRole('figure', { name: '図' });
    await waitFor(() => expect(figure).toHaveAttribute('data-state', 'ok'));
    document.documentElement.dataset.theme = 'dark';
    await waitFor(() =>
      expect([...figure.querySelectorAll('.md-diagram-svg [stroke]')].map((e) => e.getAttribute('stroke'))).toContain(
        'var(--dx-ink, #e4e4e7)',
      ),
    );
  });

  it('描けなければ「図を描けませんでした（draw.io）」と理由、ソースを出す', async () => {
    withChunks(
      <RichText text={`${block('<mxGraphModel><root></root></mxGraphModel>')}\n\n${block('図ではない文')}`} />,
    );
    const [empty, junk] = screen.getAllByRole('figure', { name: '図' });
    await waitFor(() => expect(empty).toHaveAttribute('data-state', 'error'));
    expect(empty).toHaveTextContent('図を描けませんでした（draw.io）：描く図形がありません');
    expect(empty?.querySelector('pre')).toHaveTextContent('<mxGraphModel><root></root></mxGraphModel>');
    await waitFor(() => expect(junk).toHaveAttribute('data-state', 'error'));
    expect(junk).toHaveTextContent('図を描けませんでした（draw.io）：');
    expect(junk).toHaveTextContent('図ではない文');
  });

  it('「図を拡大」は Mermaid と同じ画面。ソースは draw.io の XML', async () => {
    const user = userEvent.setup();
    withChunks(<RichText text={block(SAMPLE_DRAWIO)} />);
    await user.click(await screen.findByRole('button', { name: '図を拡大' }));
    const dialog = screen.getByRole('dialog', { name: '予約の流れ' });
    expect(dialog.querySelector('.zoom-stage svg')).toHaveTextContent('予約を受ける');
    await user.click(within(dialog).getByRole('button', { name: 'draw.io のソースを見る' }));
    expect(within(dialog).getByRole('region', { name: 'draw.io のソース' })).toHaveTextContent('<mxGraphModel>');
  });
});
