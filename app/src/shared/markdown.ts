// Markdown（AI が書く文）をトークンにする所と、記号を外した平文（1 行の要約・変更の文）。
// 画面での描き方（開いてよいリンク・注意書きの題）は web/features/RichText.tsx。
// marked の lexer だけを使う（HTML の文字列は作らない）。1 つの改行も改行にする（breaks）。
import { Marked, type MarkedToken, type Token, type Tokens } from 'marked';

const marked = new Marked({ gfm: true, breaks: true });

/** Markdown の文をトークンにする */
export const lexMarkdown = (text: string): Token[] => marked.lexer(text);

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

function plainParts(tokens: readonly Token[]): string[] {
  return tokens.flatMap((t): string[] => {
    if (isType(t, 'text')) return t.tokens ? plainParts(t.tokens) : [decode(t.text)];
    if (isType(t, 'escape') || isType(t, 'codespan')) return [decode(t.text)];
    if (isType(t, 'code')) return [t.text];
    if (isType(t, 'br') || isType(t, 'space') || isType(t, 'hr')) return [' '];
    if (isType(t, 'image')) return [decode(t.text)];
    if (isType(t, 'html') || isType(t, 'checkbox') || isType(t, 'def')) return [];
    if (isType(t, 'strong') || isType(t, 'em') || isType(t, 'del') || isType(t, 'link')) return plainParts(t.tokens);
    if (isType(t, 'list')) return t.items.flatMap((item) => [...plainParts(item.tokens), ' ']);
    if (isType(t, 'table')) return [...t.header, ...t.rows.flat()].flatMap((c) => [...plainParts(c.tokens), ' ']);
    if (isType(t, 'blockquote')) return plainParts(alertOf(t)?.tokens ?? t.tokens);
    if (isType(t, 'paragraph') || isType(t, 'heading')) return [...plainParts(t.tokens), ' '];
    return [t.raw];
  });
}

/** Markdown の記号を外した 1 行の平文（一覧の 2 行目・カードの切り詰めに使う） */
export const plainOf = (markdown: string): string =>
  plainParts(lexMarkdown(markdown)).join('').replace(/\s+/gu, ' ').trim();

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
