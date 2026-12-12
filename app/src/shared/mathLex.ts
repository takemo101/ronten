// 数式の記法（GitHub と同じ：文中 `$…$`・`` $`…`$ ``・別行 `$$…$$`・```math）の字句解析。範囲を見つける規則だけ（HTML も DOM も作らない）。
// marked への組み込みは markdown.ts（画面の描き方も 1 行の平文も、同じ規則でトークンにする）。
// rikai（shared/mathLex.ts）と同じ規則。**数式と識別できないものは、ふつうの文字のまま**：
//   - 開く `$` の直後は空白でない／閉じる `$` の直前は空白でなく、直後は数字でない（「$5 と $10」は通貨のまま）
//   - `\$` はエスケープ。コードスパン・コードブロックの中は marked が先に取る
//   - 空の式・空白だけの式・空行をまたぐ式は数式にしない。別行の `$$` は、閉じる行が無ければ段落のまま
import type { TokenizerExtension, Tokens } from 'marked';

interface InlineMath {
  /** Markdown の元の文字（`$` などの記号を含む） */
  readonly raw: string;
  /** TeX のソース（記号を除く） */
  readonly tex: string;
}

const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/u.test(c);
const DIGIT = /^\d$/u;
const hasBlankLine = (s: string): boolean => /\n[ \t]*\n/u.test(s);

/** `i`（バッククォートの列の先頭）から始まるコードスパンの終わりの次。閉じる列が無ければ列の次 */
function codeSpanEnd(src: string, i: number): number {
  let n = 0;
  while (src[i + n] === '`') n++;
  for (let j = src.indexOf('`', i + n); j >= 0; ) {
    let m = 0;
    while (src[j + m] === '`') m++;
    if (m === n) return j + m;
    j = src.indexOf('`', j + m);
  }
  return i + n;
}

/** `from` 以降で、エスケープされていない `needle` の位置（コードスパンの中は飛ばす）。無ければ -1 */
function findUnescaped(src: string, needle: string, from: number): number {
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') i++;
    else if (c === '`') i = codeSpanEnd(src, i) - 1;
    else if (c === needle[0] && src.startsWith(needle, i)) return i;
  }
  return -1;
}

/** `src` の先頭（`$`）から文中の数式を読む。数式でなければ null */
function matchInlineMath(src: string): InlineMath | null {
  if (src[0] !== '$') return null;
  if (src[1] === '`') {
    const end = src.indexOf('`$', 2);
    if (end < 0) return null;
    const tex = src.slice(2, end);
    return !tex.trim() || hasBlankLine(tex) ? null : { raw: src.slice(0, end + 2), tex };
  }
  if (src[1] === '$') {
    const end = findUnescaped(src, '$$', 2);
    if (end < 0) return null;
    const tex = src.slice(2, end);
    return !tex.trim() || hasBlankLine(tex) ? null : { raw: src.slice(0, end + 2), tex };
  }
  if (src.length < 3 || isSpace(src[1])) return null;
  const end = findUnescaped(src, '$', 1);
  if (end < 0) return null;
  if (isSpace(src[end - 1]) || DIGIT.test(src[end + 1] ?? '')) return null;
  const tex = src.slice(1, end);
  return hasBlankLine(tex) ? null : { raw: src.slice(0, end + 1), tex };
}

const trimEnd = (s: string): string => s.replace(/[ \t\r]+$/u, '');

/** `src`（ブロックの先頭）から別行の数式を読む（1 行の `$$ 式 $$` か、`$$` の行から `$$` で終わる行まで。空行はまたがない） */
function matchBlockMath(src: string): { readonly raw: string; readonly tex: string } | null {
  const open = /^ {0,3}\$\$/u.exec(src);
  if (!open) return null;
  const nl = src.indexOf('\n');
  const first = trimEnd(src.slice(open[0].length, nl < 0 ? src.length : nl));
  if (first.endsWith('$$') && first.length >= 2) {
    const tex = first.slice(0, -2);
    return tex.trim() && findUnescaped(tex, '$$', 0) < 0
      ? { raw: src.slice(0, nl < 0 ? src.length : nl + 1), tex }
      : null;
  }
  const parts: string[] = [first];
  let pos = nl < 0 ? src.length : nl + 1;
  while (pos < src.length) {
    const e = src.indexOf('\n', pos);
    const line = trimEnd(src.slice(pos, e < 0 ? src.length : e));
    const next = e < 0 ? src.length : e + 1;
    if (!line.trim()) return null;
    if (line.endsWith('$$')) {
      parts.push(line.slice(0, -2));
      const tex = parts.join('\n');
      return tex.trim() ? { raw: src.slice(0, next), tex } : null;
    }
    parts.push(line);
    pos = next;
  }
  return null;
}

/** 別行の数式のトークン（text は TeX） */
export interface MathBlockToken extends Tokens.Generic {
  readonly type: 'mathBlock';
  readonly text: string;
}
/** 文中の数式のトークン（text は TeX・raw は元の文字） */
export interface MathInlineToken extends Tokens.Generic {
  readonly type: 'mathInline';
  readonly text: string;
}

/**
 * 数式の字句解析の拡張（解析器ごとに 1 組）。`noteSource` を解析の前に呼ぶ：文書に `$$` が無ければ、
 * 段落の途中の `$$` を探さない（長い文書で、段落ごとに残りを全部調べない）
 */
export function createMathLexer(): {
  readonly block: TokenizerExtension;
  readonly inline: TokenizerExtension;
  readonly noteSource: (md: string) => string;
} {
  let docHasDisplay = false;
  return {
    noteSource(md) {
      docHasDisplay = md.includes('$$');
      return md;
    },
    block: {
      name: 'mathBlock',
      level: 'block',
      start(src: string) {
        if (!docHasDisplay) return undefined;
        for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) {
          if (/^ {0,3}\$\$/u.test(src.slice(i + 1, i + 6)) && matchBlockMath(src.slice(i + 1))) return i;
        }
        return undefined;
      },
      tokenizer(src: string): MathBlockToken | undefined {
        const m = matchBlockMath(src);
        return m ? { type: 'mathBlock', raw: m.raw, text: m.tex } : undefined;
      },
    },
    inline: {
      name: 'mathInline',
      level: 'inline',
      start(src: string) {
        const i = src.indexOf('$');
        return i < 0 ? undefined : i;
      },
      tokenizer(src: string): MathInlineToken | undefined {
        const m = matchInlineMath(src);
        return m ? { type: 'mathInline', raw: m.raw, text: m.tex } : undefined;
      },
    },
  };
}
