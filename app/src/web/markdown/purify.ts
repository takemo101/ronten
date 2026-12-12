// 図（Mermaid の SVG）と数式（KaTeX の HTML・MathML）の無害化。画面が React の要素でなく文字列の HTML を受け取るのは、この 2 つだけ
// （ライブラリが作る出力）。必ずここを通し、無害化した DocumentFragment を ref の要素に付ける（innerHTML・dangerouslySetInnerHTML は使わない）。
// この モジュールは図・数式の chunk（diagramChunk.ts・mathChunk.ts）からだけ読む（本体の HTML に DOMPurify を入れない）。
import DOMPurify, { type Config, type DOMPurify as Purifier } from 'dompurify';

// ---------- 図（Mermaid の SVG） ----------

/**
 * 図の無害化：SVG のプロファイルだけ（HTML の要素は通さない）。リンク・外の画像・foreignObject（中に HTML を持てる）・
 * script は落とす。イベントの属性（on…）は DOMPurify が落とす。`<style>`（Mermaid が図の配色に使う）は、外を読む書き方
 * （@import・url(#…) 以外の url(…)）が無いときだけ残す
 */
const DIAGRAM_PURIFY: Config = {
  USE_PROFILES: { svg: true, svgFilters: true },
  FORBID_TAGS: ['a', 'image', 'feImage', 'foreignObject', 'script', 'use'],
  FORBID_ATTR: ['href', 'xlink:href'],
  RETURN_DOM_FRAGMENT: true,
};

/** CSS の文字が外のものを読まないか（@import・url(#…) 以外の url(…)・expression( が無い） */
export function isLocalCss(css: string): boolean {
  if (/@import|expression\s*\(/iu.test(css)) return false;
  for (const m of css.matchAll(/url\s*\(\s*(['"]?)([^'")]*)/giu))
    if (!(m[2] ?? '').trim().startsWith('#')) return false;
  return true;
}

let diagramPurifier: Purifier | null = null;
function diagramPurify(): Purifier {
  if (diagramPurifier) return diagramPurifier;
  const p = DOMPurify(window);
  p.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'style' && !isLocalCss(node.textContent ?? '')) node.textContent = '';
  });
  p.addHook('uponSanitizeAttribute', (_node, data) => {
    if (data.attrName === 'style' && !isLocalCss(data.attrValue)) data.keepAttr = false;
  });
  diagramPurifier = p;
  return p;
}

/** Mermaid が作った SVG（文字列）を、無害化した DocumentFragment にする */
export function sanitizeDiagram(svg: string): DocumentFragment {
  return diagramPurify().sanitize(svg, DIAGRAM_PURIFY) as unknown as DocumentFragment;
}

// ---------- 数式（KaTeX の HTML・MathML・SVG）。rikai（doc/render/math.ts）と同じ許可リスト ----------

const MATH_TAGS = [
  '#text',
  'span',
  'svg',
  'path',
  'line',
  'g',
  'math',
  'semantics',
  'annotation',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'mfrac',
  'msqrt',
  'mroot',
  'msub',
  'msup',
  'msubsup',
  'munder',
  'mover',
  'munderover',
  'mmultiscripts',
  'mtable',
  'mtr',
  'mtd',
  'mstyle',
  'mpadded',
  'mphantom',
  'menclose',
];
const MATH_ATTRS = [
  'class',
  'style',
  'aria-hidden',
  'xmlns',
  'width',
  'height',
  'viewBox',
  'preserveAspectRatio',
  'd',
  'x1',
  'y1',
  'x2',
  'y2',
  'stroke',
  'stroke-width',
  'fill',
  'display',
  'displaystyle',
  'scriptlevel',
  'mathvariant',
  'mathsize',
  'mathcolor',
  'mathbackground',
  'encoding',
  'accent',
  'accentunder',
  'columnalign',
  'columnlines',
  'columnspacing',
  'rowalign',
  'rowlines',
  'rowspacing',
  'fence',
  'separator',
  'stretchy',
  'symmetric',
  'movablelimits',
  'largeop',
  'lspace',
  'rspace',
  'minsize',
  'maxsize',
  'linethickness',
  'notation',
  'voffset',
  'depth',
];

/** 数式の無害化：許可リストだけ（リンク・画像・フォーム・foreignObject・イベントの属性は無い）。style 属性は isSafeStyle を通ったものだけ */
const MATH_PURIFY: Config = {
  ALLOWED_TAGS: MATH_TAGS,
  ALLOWED_ATTR: MATH_ATTRS,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  KEEP_CONTENT: false,
  RETURN_DOM_FRAGMENT: true,
};

/** KaTeX が style 属性に入れるプロパティ（組版の寸法・色・罫線・影・position: relative） */
const STYLE_PROPS: ReadonlySet<string> = new Set([
  'background-color',
  'border-bottom-width',
  'border-color',
  'border-right-style',
  'border-right-width',
  'border-top-width',
  'border-style',
  'border-width',
  'bottom',
  'color',
  'height',
  'left',
  'margin',
  'margin-left',
  'margin-right',
  'margin-top',
  'min-width',
  'padding-left',
  'position',
  'text-shadow',
  'top',
  'width',
  'vertical-align',
]);
/** 値は数・単位・色（#hex・名前）・空白・`,` `%` `.` `-` だけ（括弧・`\`・`;`・引用符・`/`・`@` は通さない） */
const STYLE_VALUE = /^[a-z0-9#%.,\- ]+$/iu;

/** style 属性の値が KaTeX の組版に使うものだけか */
export function isSafeStyle(value: string): boolean {
  const decls = value.split(';').filter((d) => d.trim());
  return (
    decls.length > 0 &&
    decls.every((d) => {
      const i = d.indexOf(':');
      if (i < 0) return false;
      const prop = d.slice(0, i).trim().toLowerCase();
      const v = d.slice(i + 1).trim();
      return (
        STYLE_PROPS.has(prop) &&
        v.length > 0 &&
        v.length < 64 &&
        STYLE_VALUE.test(v) &&
        (prop !== 'position' || v === 'relative')
      );
    })
  );
}

let mathPurifier: Purifier | null = null;
function mathPurify(): Purifier {
  if (mathPurifier) return mathPurifier;
  const p = DOMPurify(window);
  p.addHook('uponSanitizeAttribute', (_node, data) => {
    if (data.attrName === 'style' && !isSafeStyle(data.attrValue)) data.keepAttr = false;
  });
  mathPurifier = p;
  return p;
}

/** KaTeX の出力（HTML の文字列）を、無害化した DocumentFragment にする */
export function sanitizeMath(html: string): DocumentFragment {
  return mathPurify().sanitize(html, MATH_PURIFY) as unknown as DocumentFragment;
}
