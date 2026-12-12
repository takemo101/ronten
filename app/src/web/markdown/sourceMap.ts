// 資料を直す画面の、エディタ（Markdown の行）とプレビュー（描いた塊）の対応。marked の頭の段のトークンの元の文字（raw）を
// 順につなぐと本文になるので、各トークンが本文の何行目から始まるかが分かる。スクロールの同期は、塊の頭どうしを対応の点にして間を比べる。
import type { Token } from 'marked';

const newlines = (s: string): number => {
  let n = 0;
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++;
  return n;
};

/** 頭の段のトークンそれぞれが始まる行（0 から） */
export function blockStarts(tokens: readonly Token[]): number[] {
  let line = 0;
  return tokens.map((t) => {
    const start = line;
    line += newlines(t.raw);
    return start;
  });
}

/** 文字の位置が何行目か（0 から） */
export const lineOf = (text: string, offset: number): number => newlines(text.slice(0, offset));

/** 行（0 から）の頭の文字の位置（行が無ければ本文の終わり） */
export function offsetOfLine(text: string, line: number): number {
  let at = 0;
  for (let n = 0; n < line; n++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return at;
}

/** 行を含む塊の頭の行（塊の頭の行の並び starts の中で、line 以下の最後。無ければ null） */
export function blockOfLine(starts: readonly number[], line: number): number | null {
  let found: number | null = null;
  for (const s of starts) {
    if (s > line) break;
    found = s;
  }
  return found;
}

/** 対応の点（片方の高さと、もう片方の高さ） */
export interface Anchor {
  readonly from: number;
  readonly to: number;
}

/**
 * 片方のスクロールの位置を、もう片方の位置に写す。対応の点（塊の頭どうし・頭と終わり）の間を比で割る。
 * 点は from の順に並べ、from・to とも増えないもの（描けていない塊・同じ高さ）は除いてから使う
 */
export function mapScroll(anchors: readonly Anchor[], top: number): number {
  const points: Anchor[] = [];
  for (const a of [...anchors].sort((p, q) => p.from - q.from)) {
    const last = points.at(-1);
    if (!last || (a.from > last.from && a.to >= last.to)) points.push(a);
  }
  const first = points[0];
  if (!first) return top;
  if (top <= first.from) return first.to - (first.from - top);
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a && b && top < b.from) return a.to + ((top - a.from) / (b.from - a.from)) * (b.to - a.to);
  }
  const last = points.at(-1) ?? first;
  return last.to + (top - last.from);
}
