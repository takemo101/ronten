// 図（draw.io）を描く chunk。本体からは features/Embeds.tsx が動的 import で読む（```drawio のある文を開いたときだけ。
// skills/ronten/public/assets/drawioChunk.js。vite.assets.config.ts）。描画の本体は rikai から移した markdown/drawio/。
// XML（`<mxfile>`・`<mxGraphModel>`・圧縮された `<diagram>`）→ モデル → SVG の要素（createElementNS で組む。文字は文字。HTML の文字列は使わない）。
// 圧縮された `<diagram>` は DecompressionStream で展開する。大きさ・セルの数などの上限は rikai と同じ（drawioModel.ts の LIMITS）。
// 失敗は、すべて DrawioError（理由つき）：成功に見せない。描いたものは配色とソースを鍵に覚え、写しを返す。
import { buildModel, DrawioError, inflateDiagram, LIMITS, pageOf } from './drawio/drawioModel';
import { buildSvg, FONT } from './drawio/drawioSvg';
import { canvasMeasure, type Measure } from './drawio/drawioText';

export { DrawioError };

/** 描いた図：SVG の要素と、描けなかったこと・代用したこと（図の下に小さく出す） */
export interface DrawnDrawio {
  readonly svg: SVGSVGElement;
  readonly notes: readonly string[];
}

let measure: Measure | null = null;
const cache = new Map<string, DrawnDrawio>();
const CACHE_MAX = 60;

async function draw(source: string, dark: boolean): Promise<DrawnDrawio> {
  const xml = source.trim();
  if (!xml) throw new DrawioError('図の XML が空です');
  if (xml.length > LIMITS.xml) throw new DrawioError(`XML が大きすぎます（上限 ${LIMITS.xml / 1000}KB）`);
  let page = pageOf(xml);
  const pages = page.pages;
  if (!page.model && page.compressed) page = pageOf(await inflateDiagram(page.compressed));
  if (!page.model) throw new DrawioError('圧縮された図を展開できません');
  const model = buildModel(page.model, pages);
  if (!model.items.length) throw new DrawioError('描く図形がありません（セルがありません）');
  measure ??= canvasMeasure(FONT);
  const out = buildSvg(model, { theme: dark ? 'dark' : 'light', measure });
  return { svg: out.svg, notes: out.notes };
}

/** draw.io の XML を SVG にする（描けなければ DrawioError で reject）。返すのは写し（置いた先で動かしてよい） */
export async function renderDrawio(source: string, dark: boolean): Promise<DrawnDrawio> {
  const key = `${dark ? 'D' : 'L'}\n${source}`;
  const hit = cache.get(key) ?? (await draw(source, dark));
  if (!cache.has(key)) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value ?? '');
    cache.set(key, hit);
  }
  return { svg: hit.svg.cloneNode(true) as SVGSVGElement, notes: hit.notes };
}
