// AI が書く文（結論・わかっていること・AI に頼むの答え・メモ・論点の概要・AI のメッセージ）を Markdown として描く。
// marked の lexer のトークン（shared/markdown.ts）を React の要素に組み立てる（HTML の文字列は作らない・dangerouslySetInnerHTML は使わない）。
// - 対応：見出し（h1〜h6 は画面の小さめの見出しに揃える）・段落・改行（1 つの改行も改行）・箇条書き（入れ子・番号・チェック（表示だけ））・
//   太字・斜体・取り消し線・インラインコード・コードブロック・引用・注意書き（GitHub の `> [!NOTE]` など）・表・区切り線・リンク。
// - リンクは http・https だけ（別タブ・rel="noopener noreferrer"）。ほかのスキーム（javascript: など）は、書いた文字のまま。
// - 画像は読み込まない（説明の文字と URL を文字で出す）。HTML（`<b>`・`<script>` など）は文字のまま。知らないトークンも書いた文字のまま。
// - 相手に出す文・質問・相手の返事の原文には使わない（コピーして送る物・原文は文字のまま）。
// - 1 行の要約（一覧の 2 行目・切り詰め）は shared/markdown.ts の `plainOf` で記号を外した平文にする。
import { Info, Lightbulb, type LucideIcon, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { Token, Tokens } from 'marked';
import type { ReactNode } from 'react';
import { type Alert, alertOf, decode, isType, lexMarkdown } from '../../shared/markdown';

/** 開いてよいリンク（http・https だけ）。ほかは null（文字で出す） */
function safeHref(href: string): string | null {
  if (!/^https?:\/\//iu.test(href)) return null;
  return URL.canParse(href) ? new URL(href).href : null;
}

/** 注意書きの題（note は「補足」：人の覚え書きの「メモ」と分ける） */
const ALERT_TITLES: Readonly<Record<Alert, string>> = {
  note: '補足',
  tip: 'ヒント',
  important: '重要',
  warning: '警告',
  caution: '注意',
};

/** 注意書きの印（題の前に置く。色は種類の色） */
const ALERT_ICONS: Readonly<Record<Alert, LucideIcon>> = {
  note: Info,
  tip: Lightbulb,
  important: MessageSquareWarning,
  warning: TriangleAlert,
  caution: OctagonAlert,
};

/** 文字の葉（ふつうの文字）の描き方。既定は文字のまま。AI の文では、ID を題に読み替えたリンクにする */
export type Leaf = (text: string, key: string) => ReactNode;

const plainLeaf: Leaf = (text) => text;

/** トークンから React の要素を組み立てる（`leaf` は文字の描き方） */
function renderer(leaf: Leaf) {
  const inline = (tokens: readonly Token[]): ReactNode[] =>
    tokens.map((t, i) => {
      const key = `${i}:${t.type}`;
      if (isType(t, 'text')) return t.tokens ? <span key={key}>{inline(t.tokens)}</span> : leaf(decode(t.text), key);
      if (isType(t, 'escape')) return leaf(decode(t.text), key);
      if (isType(t, 'strong')) return <strong key={key}>{inline(t.tokens)}</strong>;
      if (isType(t, 'em')) return <em key={key}>{inline(t.tokens)}</em>;
      if (isType(t, 'del')) return <del key={key}>{inline(t.tokens)}</del>;
      if (isType(t, 'codespan')) return <code key={key}>{decode(t.text)}</code>;
      if (isType(t, 'br')) return <br key={key} />;
      if (isType(t, 'link')) {
        const href = safeHref(t.href);
        return href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {inline(t.tokens)}
          </a>
        ) : (
          t.raw
        );
      }
      if (isType(t, 'image')) {
        return (
          <span key={key} className="md-img">
            画像：{decode(t.text) || '（説明なし）'}（{t.href}）
          </span>
        );
      }
      if (isType(t, 'checkbox')) return null;
      // HTML・知らないもの：書いた文字のまま
      return t.raw;
    });

  /** 見出しは画面の中の小さめの見出し（h4〜h6）に揃える */
  const heading = (t: Tokens.Heading, key: string): ReactNode => {
    const body = inline(t.tokens);
    if (t.depth <= 1) return <h4 key={key}>{body}</h4>;
    if (t.depth === 2) return <h5 key={key}>{body}</h5>;
    return <h6 key={key}>{body}</h6>;
  };

  const list = (t: Tokens.List, key: string): ReactNode => {
    const items = t.items.map((item, i) => (
      <li
        // biome-ignore lint/suspicious/noArrayIndexKey: 箇条書きの項目に ID は無い（並びの位置で区別する）
        key={i}
        className={item.task ? 'md-task' : undefined}
        data-done={item.task && item.checked ? '' : undefined}
      >
        {item.task ? (
          <input
            type="checkbox"
            className="md-check"
            checked={item.checked === true}
            disabled
            readOnly
            aria-label={item.checked ? '済み' : 'まだ'}
          />
        ) : null}
        {blocks(item.tokens, item.loose)}
      </li>
    ));
    return t.ordered ? (
      <ol key={key} start={typeof t.start === 'number' && t.start !== 1 ? t.start : undefined}>
        {items}
      </ol>
    ) : (
      <ul key={key}>{items}</ul>
    );
  };

  const table = (t: Tokens.Table, key: string): ReactNode => (
    <div key={key} className="md-table">
      <table>
        <thead>
          <tr>
            {t.header.map((c, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 表の列に ID は無い
              <th key={i} style={c.align ? { textAlign: c.align } : undefined}>
                {inline(c.tokens)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 表の行に ID は無い
            <tr key={r}>
              {row.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 表の列に ID は無い
                <td key={i} style={c.align ? { textAlign: c.align } : undefined}>
                  {inline(c.tokens)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  /** ブロックの並び。`loose` でない箇条書きの項目の中では、段落にしない（文字だけ） */
  const blocks = (tokens: readonly Token[], loose = true): ReactNode[] =>
    tokens.map((t, i) => {
      const key = `${i}:${t.type}`;
      if (isType(t, 'space') || isType(t, 'def') || isType(t, 'checkbox')) return null;
      if (isType(t, 'paragraph')) return <p key={key}>{inline(t.tokens)}</p>;
      if (isType(t, 'text')) {
        const body = t.tokens ? inline(t.tokens) : leaf(decode(t.text), key);
        return loose ? <p key={key}>{body}</p> : <span key={key}>{body}</span>;
      }
      if (isType(t, 'heading')) return heading(t, key);
      if (isType(t, 'list')) return list(t, key);
      if (isType(t, 'table')) return table(t, key);
      if (isType(t, 'hr')) return <hr key={key} />;
      if (isType(t, 'code')) {
        return (
          <pre key={key} className="md-code">
            <code>{t.text}</code>
          </pre>
        );
      }
      if (isType(t, 'blockquote')) {
        const alert = alertOf(t);
        if (alert) {
          const Icon = ALERT_ICONS[alert.type];
          return (
            <blockquote key={key} className="md-alert" data-alert={alert.type}>
              <p className="md-alert-title">
                <Icon size={16} aria-hidden="true" />
                {ALERT_TITLES[alert.type]}
              </p>
              {blocks(alert.tokens)}
            </blockquote>
          );
        }
        return <blockquote key={key}>{blocks(t.tokens)}</blockquote>;
      }
      // HTML のブロック・知らないもの：書いた文字のまま
      return (
        <p key={key} className="md-raw">
          {t.raw.trimEnd()}
        </p>
      );
    });

  return blocks;
}

/** Markdown の文を描く（`className` は外側の div に足す。`leaf` で、文字の描き方を替えられる） */
export function RichText({
  text,
  className,
  leaf = plainLeaf,
}: {
  readonly text: string;
  readonly className?: string;
  readonly leaf?: Leaf;
}) {
  return <div className={className ? `md ${className}` : 'md'}>{renderer(leaf)(lexMarkdown(text))}</div>;
}
