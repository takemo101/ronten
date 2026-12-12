// 画面の Markdown の字句解析：GitHub と同じ表記（gfm・1 つの改行も改行）に、数式（mathLex.ts）と脚注（`[^1]`・`[^1]: …`）を足す。
// トークンを作るだけ（HTML の文字列は作らない）。描くのは features/RichText.tsx。1 行の要約（plainOf）は shared/markdown.ts。
import { Marked, type Token, type TokenizerExtension, type Tokens } from 'marked';
import { decode } from '../../shared/markdown';
import { createMathLexer } from './mathLex';

/** 脚注の定義（`[^label]: 本文`。続きの行は字下げ）。中身はブロックのトークン */
export interface FootnoteToken extends Tokens.Generic {
  readonly type: 'footnote';
  readonly label: string;
  readonly tokens: Token[];
}
/** 脚注の参照（`[^label]`） */
export interface FootnoteRefToken extends Tokens.Generic {
  readonly type: 'footnoteRef';
  readonly label: string;
}

const FOOTNOTE_HEAD = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*/u;

/** 脚注の定義の範囲：最初の行と、字下げした続きの行（間の空行は、次が字下げなら続き） */
function footnoteBody(src: string): { readonly raw: string; readonly label: string; readonly body: string } | null {
  const head = FOOTNOTE_HEAD.exec(src);
  if (!head?.[1]) return null;
  const lines = src.slice(head[0].length).split('\n');
  const body = [lines[0] ?? ''];
  let used = 1;
  while (used < lines.length) {
    const line = lines[used] ?? '';
    if (/^(?: {2,}|\t)/u.test(line)) body.push(line.replace(/^(?: {1,4}|\t)/u, ''));
    else if (line.trim() === '' && /^(?: {2,}|\t)\S/u.test(lines[used + 1] ?? '')) body.push('');
    else break;
    used++;
  }
  const raw = head[0] + lines.slice(0, used).join('\n') + (used < lines.length ? '\n' : '');
  return { raw, label: head[1], body: body.join('\n') };
}

const footnote: TokenizerExtension = {
  name: 'footnote',
  level: 'block',
  start(src: string) {
    const at = src.search(/(?:^|\n) {0,3}\[\^[^\]\s]+\]:/u);
    return at < 0 ? undefined : at;
  },
  tokenizer(src: string): FootnoteToken | undefined {
    const f = footnoteBody(src);
    if (!f) return undefined;
    return { type: 'footnote', raw: f.raw, label: f.label, tokens: this.lexer.blockTokens(f.body, []) };
  },
};

const footnoteRef: TokenizerExtension = {
  name: 'footnoteRef',
  level: 'inline',
  start(src: string) {
    const at = src.indexOf('[^');
    return at < 0 ? undefined : at;
  },
  tokenizer(src: string): FootnoteRefToken | undefined {
    const m = /^\[\^([^\]\s]+)\]/u.exec(src);
    return m?.[1] ? { type: 'footnoteRef', raw: m[0], label: m[1] } : undefined;
  },
};

const math = createMathLexer();
const marked = new Marked({
  gfm: true,
  breaks: true,
  extensions: [math.block, math.inline, footnote, footnoteRef],
  hooks: { preprocess: math.noteSource },
});

/** Markdown をトークンにする */
export const lexRich = (text: string): Token[] => marked.lexer(text);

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
