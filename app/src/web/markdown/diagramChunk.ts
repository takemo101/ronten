// 図（Mermaid）を描く chunk。本体からは embeds.ts が動的 import で読む（図のある文を開いたときだけ。skills/ronten/public/assets/）。
// `securityLevel: 'strict'`・ラベルは SVG の文字（htmlLabels: false。foreignObject の HTML を使わない）。出力の SVG は purify.ts で無害化する。
// 描くのは 1 つずつ（initialize はグローバルで、render は描く時点の設定を読む。並べると、待っていた図があとの配色で描かれる）。
import mermaid from 'mermaid';
import { sanitizeDiagram } from './purify';

/**
 * 図の配色：画面の配色（styles/app.css のトークン。Mermaid は 16 進の色だけを読むので、同じ色を 16 進で持つ）に合わせる
 * （`base` の上に、地・箱・線・字の色）。ダークで白い箱が浮かない。ダークの円グラフは、暗い地で区別できる 12 色（rikai と同じ）
 */
const PALETTE = {
  light: {
    background: '#ffffff',
    mainBkg: '#f0eeea',
    primaryColor: '#f0eeea',
    secondaryColor: '#e6efff',
    tertiaryColor: '#faf9f6',
    primaryBorderColor: '#83868c',
    secondaryBorderColor: '#83868c',
    tertiaryBorderColor: '#d9d7d3',
    nodeBorder: '#83868c',
    lineColor: '#52555c',
    primaryTextColor: '#1e2229',
    secondaryTextColor: '#1e2229',
    tertiaryTextColor: '#1e2229',
    textColor: '#1e2229',
    titleColor: '#1e2229',
    edgeLabelBackground: '#ffffff',
    clusterBkg: '#faf9f6',
    clusterBorder: '#d9d7d3',
    noteBkgColor: '#fff2e7',
    noteBorderColor: '#d9d7d3',
    noteTextColor: '#1e2229',
    actorBkg: '#f0eeea',
    actorBorder: '#83868c',
    actorTextColor: '#1e2229',
    signalColor: '#52555c',
    signalTextColor: '#1e2229',
  },
  dark: {
    darkMode: true,
    background: '#24262c',
    mainBkg: '#2d3037',
    primaryColor: '#2d3037',
    secondaryColor: '#212d47',
    tertiaryColor: '#181b1f',
    primaryBorderColor: '#767a83',
    secondaryBorderColor: '#767a83',
    tertiaryBorderColor: '#35383e',
    nodeBorder: '#767a83',
    lineColor: '#b7bbc1',
    primaryTextColor: '#e9ebef',
    secondaryTextColor: '#e9ebef',
    tertiaryTextColor: '#e9ebef',
    textColor: '#e9ebef',
    titleColor: '#e9ebef',
    edgeLabelBackground: '#24262c',
    clusterBkg: '#181b1f',
    clusterBorder: '#35383e',
    noteBkgColor: '#212d47',
    noteBorderColor: '#35383e',
    noteTextColor: '#e9ebef',
    actorBkg: '#2d3037',
    actorBorder: '#767a83',
    actorTextColor: '#e9ebef',
    signalColor: '#b7bbc1',
    signalTextColor: '#e9ebef',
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
    pieStrokeColor: '#13151a',
    pieOuterStrokeColor: '#35383e',
    pieTitleTextColor: '#e9ebef',
    pieSectionTextColor: '#13151a',
    pieLegendTextColor: '#e9ebef',
  },
} as const;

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
      theme: 'base',
      fontFamily: 'inherit',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      themeVariables: { ...PALETTE[dark ? 'dark' : 'light'], fontFamily: 'inherit', dropShadow: 'none' },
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
