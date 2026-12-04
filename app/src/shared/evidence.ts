// 根拠の照合（純粋な部分）：引用と資料の行を、どちらも NFKC にそろえて空白をすべて除いてから比べる。
// 資料を読むのは store。ここは、描いた行の列と引用だけを受ける。
import type { Evidence, EvidenceInput } from './model';
import { fail, ok, type Result } from './result';

/** 正規化して、これより短い引用はどこにでも当たるのでエラー（資料の全文がそれだけのとき＝短い返事を除く） */
export const MIN_QUOTE_CHARS = 4;

export type LineRange = [number, number];

export const normalizeForMatch = (s: string): string => s.normalize('NFKC').replace(/\s+/gu, '');

/** 照合のための、資料の行の索引（正規化した本文をつないだものと、各行の始まり） */
export interface LineIndex {
  readonly text: string;
  /** starts[i] は、i+1 行目の始まりの位置 */
  readonly starts: readonly number[];
  readonly lineCount: number;
}

export function indexLines(lines: readonly string[]): LineIndex {
  const starts: number[] = [];
  let text = '';
  for (const line of lines) {
    starts.push(text.length);
    text += normalizeForMatch(line);
  }
  return { text, starts, lineCount: lines.length };
}

/** 位置を含む行（1 始まり） */
function lineAt(index: LineIndex, offset: number): number {
  let lo = 0;
  let hi = index.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((index.starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** 根拠の `lines`（[a, b]・a・"a-b"）を範囲にする。省いたら undefined */
export function parseLineHint(hint: EvidenceInput['lines']): Result<LineRange | undefined, string> {
  if (hint === undefined) return ok(undefined);
  if (typeof hint === 'number') return ok([hint, hint]);
  if (Array.isArray(hint)) {
    const [a, b] = hint;
    return a <= b ? ok([a, b]) : fail(`lines の始まり（${a}）が終わり（${b}）より後ろです`);
  }
  const m = /^\s*(\d+)\s*(?:[-–~〜]\s*(\d+)\s*)?$/u.exec(hint);
  if (!m) return fail(`lines は [始まり, 終わり]・数・"12-15" のどれかにしてください（"${hint}"）`);
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  if (a < 1 || b < a) return fail(`lines の範囲が正しくありません（"${hint}"）`);
  return ok([a, b]);
}

export interface QuoteMatch {
  readonly lines: LineRange;
  /** 書かれた範囲に無く、近い位置へ直した */
  readonly relocated: boolean;
}

/** 当たりの数の上限（同じ引用が何度も出る資料で、止まらないように） */
const MAX_HITS = 1000;

/**
 * 引用を資料の中で探す。
 * - hint を書いた → その範囲に引用があれば、その範囲。無くても資料のどこかにあれば、hint にいちばん近い当たり。
 * - hint を省いた → 最初の当たり。
 */
export function locateQuote(index: LineIndex, quote: string, hint?: LineRange): Result<QuoteMatch, string> {
  const q = normalizeForMatch(quote);
  // 「含める」のような短い返事は、全文をそのまま引くときだけ許す
  if (q.length < MIN_QUOTE_CHARS && q !== index.text)
    return fail(
      `引用が短すぎます（空白を除いて ${MIN_QUOTE_CHARS} 文字以上。どこにでも当たるため。全文が短いときは全文を引く）`,
    );
  const hits: LineRange[] = [];
  for (let at = index.text.indexOf(q); at >= 0 && hits.length < MAX_HITS; at = index.text.indexOf(q, at + 1)) {
    hits.push([lineAt(index, at), lineAt(index, at + q.length - 1)]);
  }
  const [first] = hits;
  if (first === undefined) return fail(`引用が資料にありません：「${clipQuote(quote)}」`);
  if (hint === undefined) return ok({ lines: first, relocated: false });
  const [a, b] = hint;
  if (hits.some(([s, e]) => s >= a && e <= b))
    return ok({ lines: [a, Math.min(b, index.lineCount)], relocated: false });
  let best = first;
  for (const h of hits) if (Math.abs(h[0] - a) < Math.abs(best[0] - a)) best = h;
  return ok({ lines: best, relocated: true });
}

const clipQuote = (s: string): string => (s.length > 40 ? `${s.slice(0, 40)}…` : s);

/**
 * AI の根拠を、資料の行の索引と照合して Evidence にする（資料のファイルも ronten の中の文も、ここを通す）。
 * `index` が undefined は読めない資料：引用は確かめられないので `verified: false` で受ける。`hash` は照合した版
 */
export function matchEvidence(
  input: EvidenceInput,
  index: LineIndex | undefined,
  hash: string,
): Result<Evidence, string> {
  const hint = parseLineHint(input.lines);
  if (!hint.ok) return fail(...hint.errors.map((e) => `${input.path}：${e}`));
  if (index === undefined)
    return ok({ path: input.path, lines: null, quote: input.quote, hash, verified: false, outdated: false });
  const found = locateQuote(index, input.quote, hint.value);
  if (!found.ok) return fail(...found.errors.map((e) => `${input.path}：${e}`));
  return ok({ path: input.path, lines: found.value.lines, quote: input.quote, hash, verified: true, outdated: false });
}
