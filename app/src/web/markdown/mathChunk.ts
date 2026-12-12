// 数式（KaTeX）を描く chunk。本体からは embeds.ts が動的 import で読む（数式のある文を開いたときだけ）。CSS とフォント（woff2 だけ。
// vite.config.ts）もこの chunk と一緒に skills/ronten/public/assets/ から読む。
// `trust: false`（\href・\url・\includegraphics・\html… は失敗）・`strict: 'ignore'`・大きさと展開の上限・ソースと出力の長さの上限。
// 出力は purify.ts で無害化する（rikai の doc/render/math.ts と同じ決まり）。
import 'katex/dist/katex.min.css';
import katex from 'katex';
import { sanitizeMath } from './purify';

/** ソースの長さの上限（文字） */
const MAX_SOURCE = 20_000;
/** 出力（HTML）の長さの上限（文字） */
const MAX_OUTPUT = 1_500_000;

/** 描けなかった理由（利用者に見せる） */
export class MathError extends Error {}

const cache = new Map<string, DocumentFragment>();
const CACHE_MAX = 500;

/** TeX を、無害化した断片にする（描けなければ MathError） */
export function renderMath(tex: string, display: boolean): DocumentFragment {
  if (tex.length > MAX_SOURCE)
    throw new MathError(`数式が長すぎます（${MAX_SOURCE.toLocaleString('en-US')} 文字まで）`);
  const key = `${display ? 'D' : 'I'}\n${tex}`;
  const hit = cache.get(key);
  if (hit) return hit.cloneNode(true) as DocumentFragment;
  let out: string;
  try {
    out = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      output: 'htmlAndMathml',
      maxSize: 50,
      maxExpand: 1000,
    });
  } catch (fault) {
    if (fault instanceof katex.ParseError) throw new MathError(fault.rawMessage || fault.message);
    if (fault instanceof RangeError) throw new MathError('数式が深く入れ子になりすぎています');
    throw new MathError('数式を描けませんでした');
  }
  if (out.length > MAX_OUTPUT) throw new MathError('数式が大きすぎます');
  const frag = sanitizeMath(out);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value ?? '');
  cache.set(key, frag);
  return frag.cloneNode(true) as DocumentFragment;
}
