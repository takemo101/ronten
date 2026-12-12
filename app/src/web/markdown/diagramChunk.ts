// 図（Mermaid）を描く chunk。本体からは embeds.ts が動的 import で読む（図のある文を開いたときだけ。skills/ronten/public/assets/）。
// `securityLevel: 'strict'`・ラベルは SVG の文字（htmlLabels: false。foreignObject の HTML を使わない）。出力の SVG は purify.ts で無害化する。
// 描くのは 1 つずつ（initialize はグローバルで、render は描く時点の設定を読む。並べると、待っていた図があとの配色で描かれる）。
import mermaid from 'mermaid';
import { sanitizeDiagram } from './purify';

/** ダークの配色：組み込みの dark で見えにくい所（円グラフの扇・線・凡例、ノードの光る縁）を直す（rikai と同じ） */
const DARK_VARIABLES = {
  pie1: '#60a5fa',
  pie2: '#34d399',
  pie3: '#fbbf24',
  pie4: '#f87171',
  pie5: '#a78bfa',
  pie6: '#22d3ee',
  pie7: '#fb923c',
  pie8: '#f472b6',
  pie9: '#a3e635',
  pie10: '#2dd4bf',
  pie11: '#c084fc',
  pie12: '#94a3b8',
  pieStrokeColor: '#09090b',
  pieOuterStrokeColor: '#52525b',
  pieStrokeWidth: '1.5px',
  pieOuterStrokeWidth: '1px',
  pieTitleTextColor: '#fafafa',
  pieSectionTextColor: '#09090b',
  pieLegendTextColor: '#e4e4e7',
  dropShadow: 'none',
};

let chain: Promise<unknown> = Promise.resolve();
let seq = 0;
/** 描いた図（無害化した断片）。鍵は配色と図のソース（ライトの図をダークで使い回さない） */
const cache = new Map<string, DocumentFragment>();
const CACHE_MAX = 100;

/** 図のソースを、無害化した SVG の断片にする（描けなければ reject） */
export function renderDiagram(code: string, dark: boolean): Promise<DocumentFragment> {
  const key = `${dark ? 'D' : 'L'}\n${code}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit.cloneNode(true) as DocumentFragment);
  const run = chain.then(async () => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'neutral',
      fontFamily: 'inherit',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      ...(dark ? { themeVariables: DARK_VARIABLES } : {}),
    });
    const id = `ronten-mmd-${++seq}`;
    try {
      const { svg } = await mermaid.render(id, code);
      const frag = sanitizeDiagram(svg);
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value ?? '');
      cache.set(key, frag);
      return frag.cloneNode(true) as DocumentFragment;
    } finally {
      // 描けなかったとき、Mermaid が body に残す下書きの要素を外す
      document.getElementById(`d${id}`)?.remove();
      document.getElementById(id)?.remove();
    }
  });
  chain = run.catch(() => undefined);
  return run;
}
