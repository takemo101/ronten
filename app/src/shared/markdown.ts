// Markdown（AI が書く文・資料の本文）の字句の規則の 1 か所：GitHub と同じ表記（gfm・1 つの改行も改行）に、
// 数式（mathLex.ts）と脚注（`[^1]`・`[^1]: …`）を足してトークンにする。marked の lexer だけを使う（HTML の文字列は作らない）。
// 使い道は 2 つで、トークンから先は分ける（設計原則 6）：
// - 画面の描き方：web/features/RichText.tsx（目次・脚注の番号は web/markdown/lex.ts）
// - 記号を外した 1 行の平文（`plainOf`。AI が読む文の要約・変更の文・画面の一覧の頭）：ここ
import { Marked, type MarkedToken, type Token, type TokenizerExtension, type Tokens } from 'marked';
import { createMathLexer, type MathBlockToken, type MathInlineToken } from './mathLex';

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
});

/** Markdown の文をトークンにする（marked の lexer は preprocess の hook を通さないので、数式の下調べはここで呼ぶ） */
export const lexMarkdown = (text: string): Token[] => marked.lexer(math.noteSource(text));

/** トークンの種類で絞る（Generic を除いた、marked の決まったトークン） */
export const isType = <K extends MarkedToken['type']>(t: Token, type: K): t is Extract<MarkedToken, { type: K }> =>
  t.type === type;

/** marked は文字参照を文字のまま残す（描くときに戻す）。よく使うものだけ */
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" };
export const decode = (s: string): string =>
  s.replace(/&(amp|lt|gt|quot|#39|apos);/gu, (whole, e: string) => ENTITIES[e] ?? whole);

/** GitHub の注意書きの種類（引用の最初の行がマーカーだけ） */
const ALERTS = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type Alert = (typeof ALERTS)[number];
const ALERT_MARK = /^\[!(note|tip|important|warning|caution)\]\s*$/iu;
const isAlert = (s: string): s is Alert => (ALERTS as readonly string[]).includes(s);

/** 引用が注意書きなら、その種類と、マーカーを外した中身 */
export function alertOf(t: Tokens.Blockquote): { readonly type: Alert; readonly tokens: Token[] } | null {
  const [first, ...rest] = t.tokens;
  if (!first || !isType(first, 'paragraph')) return null;
  const [lead, next, ...more] = first.tokens;
  const type = lead && isType(lead, 'text') ? ALERT_MARK.exec(lead.text)?.[1]?.toLowerCase() : undefined;
  if (!type || !isAlert(type) || (next && !isType(next, 'br'))) return null;
  // マーカーの行（とそのあとの改行）を外す。残りが無ければ段落ごと外す
  const body = more.length > 0 ? [{ ...first, tokens: more }] : [];
  return { type, tokens: [...body, ...rest] };
}

/**
 * 平文の部品。数式は TeX の元の文字（`$` などの記号を外したもの）。脚注は、参照（定義のあるもの）も定義も消す
 * （1 行の要約の頭に要るのは本文。定義の無い `[^x]` は、画面と同じく書いた文字のまま）
 */
function plainParts(tokens: readonly Token[], notes: ReadonlySet<string>): string[] {
  const parts = (list: readonly Token[]): string[] => plainParts(list, notes);
  return tokens.flatMap((t): string[] => {
    if (t.type === 'mathInline') return [(t as MathInlineToken).text];
    if (t.type === 'mathBlock') return [(t as MathBlockToken).text, ' '];
    if (t.type === 'footnote') return [];
    if (t.type === 'footnoteRef') return notes.has((t as FootnoteRefToken).label) ? [] : [t.raw];
    if (isType(t, 'text')) return t.tokens ? parts(t.tokens) : [decode(t.text)];
    if (isType(t, 'escape') || isType(t, 'codespan')) return [decode(t.text)];
    if (isType(t, 'code')) return [t.text];
    if (isType(t, 'br') || isType(t, 'space') || isType(t, 'hr')) return [' '];
    if (isType(t, 'image')) return [decode(t.text)];
    if (isType(t, 'html') || isType(t, 'checkbox') || isType(t, 'def')) return [];
    if (isType(t, 'strong') || isType(t, 'em') || isType(t, 'del') || isType(t, 'link')) return parts(t.tokens);
    if (isType(t, 'list')) return t.items.flatMap((item) => [...parts(item.tokens), ' ']);
    if (isType(t, 'table')) return [...t.header, ...t.rows.flat()].flatMap((c) => [...parts(c.tokens), ' ']);
    if (isType(t, 'blockquote')) return parts(alertOf(t)?.tokens ?? t.tokens);
    if (isType(t, 'paragraph') || isType(t, 'heading')) return [...parts(t.tokens), ' '];
    return [t.raw];
  });
}

/** Markdown の記号を外した 1 行の平文（AI が読む文の要約・変更の文・一覧の 2 行目・カードの切り詰めに使う） */
export function plainOf(markdown: string): string {
  const tokens = lexMarkdown(markdown);
  const notes = new Set(tokens.flatMap((t) => (t.type === 'footnote' ? [(t as FootnoteToken).label] : [])));
  return plainParts(tokens, notes).join('').replace(/\s+/gu, ' ').trim();
}

/**
 * Markdown の見出し（`# …`）を、置く節（深さ depth）より深くする（コードの囲みの中は触らない）。
 * 結論の文の中の見出しが、書き出しの題や節の見出しとぶつからないように（ナレッジ・現状のまとめ）
 */
export function nestHeadings(markdown: string, depth: number): string {
  let fenced = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/u.test(line)) fenced = !fenced;
      const m = fenced ? null : /^(#{1,6})(\s)/u.exec(line);
      return m?.[1] ? `${'#'.repeat(Math.min(6, m[1].length + depth))}${line.slice(m[1].length)}` : line;
    })
    .join('\n');
}
