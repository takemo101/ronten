// Markdown（AI が書く文）をトークンにする所と、記号を外した平文（1 行の要約・変更の文）。描くのは web/features/RichText.tsx。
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

/** 開いてよいリンク（http・https だけ）。ほかは null（文字で出す） */
export function safeHref(href: string): string | null {
  if (!/^https?:\/\//iu.test(href)) return null;
  return URL.canParse(href) ? new URL(href).href : null;
}

/** GitHub の注意書き（引用の最初の行がマーカーだけ） */
export const ALERTS = { note: 'メモ', tip: 'ヒント', important: '重要', warning: '警告', caution: '注意' } as const;
export type Alert = keyof typeof ALERTS;
const ALERT_MARK = /^\[!(note|tip|important|warning|caution)\]\s*$/iu;
const isAlert = (s: string): s is Alert => s in ALERTS;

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
