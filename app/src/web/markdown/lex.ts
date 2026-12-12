// 画面の描き方のための、トークンの読み取り（脚注の番号・見出しと目次）。トークンにする規則（GitHub の表記・数式・脚注）は
// shared/markdown.ts の `lexMarkdown`（1 行の平文 `plainOf` と同じ規則）。描くのは features/RichText.tsx。
import type { Token, Tokens } from 'marked';
import { decode, type FootnoteRefToken, type FootnoteToken } from '../../shared/markdown';

/** トークンの子（ブロック・行の中・表の欄・箇条書きの項目） */
function childrenOf(t: Token): readonly Token[] {
  if (t.type === 'list') return (t as Tokens.List).items;
  if (t.type === 'table') {
    const table = t as Tokens.Table;
    return [...table.header, ...table.rows.flat()].flatMap((c) => c.tokens);
  }
  return 'tokens' in t && Array.isArray(t.tokens) ? (t.tokens as Token[]) : [];
}

/**
 * 脚注：参照の番号（最初に出た順。1 から）と定義。定義だけで参照の無いものも、参照のあとに番号を振る。
 * 定義は本文の頭の段（ブロックの並び）にあるものだけ
 */
export function footnotesOf(tokens: readonly Token[]): {
  readonly numbers: ReadonlyMap<string, number>;
  readonly defs: ReadonlyMap<string, readonly Token[]>;
} {
  const defs = new Map<string, readonly Token[]>();
  for (const t of tokens) if (t.type === 'footnote') defs.set((t as FootnoteToken).label, (t as FootnoteToken).tokens);
  const numbers = new Map<string, number>();
  const visit = (list: readonly Token[]) => {
    for (const t of list) {
      if (t.type === 'footnoteRef') {
        const label = (t as FootnoteRefToken).label;
        if (defs.has(label) && !numbers.has(label)) numbers.set(label, numbers.size + 1);
      } else visit(childrenOf(t));
    }
  };
  visit(tokens);
  for (const label of defs.keys()) if (!numbers.has(label)) numbers.set(label, numbers.size + 1);
  return { numbers, defs };
}

/** 見出しの文字（記号を外す） */
export function headingText(tokens: readonly Token[]): string {
  return tokens
    .map((t) =>
      t.type === 'text' || t.type === 'codespan' || t.type === 'escape'
        ? decode((t as Tokens.Text).text)
        : t.type === 'mathInline'
          ? t.raw
          : headingText(childrenOf(t)),
    )
    .join('');
}

export interface Heading {
  readonly depth: number;
  readonly text: string;
  /** 本文の頭の段の見出しの順（0 から）。目次の飛び先の番号 */
  readonly index: number;
}

/** 本文の頭の段の見出し（目次に使う。引用・箇条書きの中の見出しは除く） */
export function headingsOf(tokens: readonly Token[]): Heading[] {
  return tokens
    .filter((t): t is Tokens.Heading => t.type === 'heading')
    .map((t, index) => ({ depth: t.depth, text: headingText(t.tokens).trim(), index }));
}
