// Markdown の文（結論・わかっていること・AI に頼むの答え・メモ・論点の概要・AI のメッセージ・資料の本文）を描く 1 つの部品。
// 字句解析（shared/markdown.ts の lexMarkdown。GitHub と同じ表記に数式・脚注を足したもの）のトークンを React の要素に組み立てる
// （HTML の文字列は作らない・dangerouslySetInnerHTML は使わない。文字は文字として描く）。
// - 対応：見出し・段落・改行（1 つの改行も改行）・強調・斜体・取り消し線・リンク・自動リンク・箇条書き（入れ子・番号・タスク（表示だけ））・
//   表・引用・注意書き（`> [!NOTE]` など）・コード（言語ごとの色分け：markdown/highlight.ts）・インラインコード・区切り線・脚注・
//   数式（`$…$`・`$$…$$`・```math）・図（```mermaid・```drawio）。図・数式は Embeds.tsx（ライブラリの出力を無害化して ref に付ける。ここだけが例外）。
// - リンクは http・https だけ（別タブ・rel="noopener noreferrer"）。ほかのスキーム（javascript: など）は書いた文字のまま。
// - 画像は読み込まない（説明の文字と URL を文字で出す）。HTML（`<b>`・`<script>` など）は文字のまま。知らないトークンも書いた文字のまま。
// - 見出しは、ふつうは画面の小さめの見出し（h4〜h6）。資料の本文（`outline` を渡す）は 1 段大きく（h3〜h6）、目次の飛び先の id を付ける。
// - 資料を直す画面のプレビュー（`source` を渡す）は、頭の段の塊を元の行の印（data-line）つきの箱に入れる（エディタとの同期・押すとその行へ）。
// - 相手に出す文・質問・相手の返事の原文には使わない（コピーして送る物・原文は文字のまま）。
// - 1 行の要約（一覧の 2 行目・切り詰め）は shared/markdown.ts の `plainOf` で記号を外した平文にする。
import { Info, Lightbulb, type LucideIcon, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { Token, Tokens } from 'marked';
import { type ReactNode, useId, useMemo } from 'react';
import { type Alert, alertOf, decode, type FootnoteRefToken, isType, lexMarkdown } from '../../shared/markdown';
import type { MathBlockToken, MathInlineToken } from '../../shared/mathLex';
import { highlight } from '../markdown/highlight';
import { footnotesOf, headingText } from '../markdown/lex';
import { Diagram, MathView } from './Embeds';
import { ScrollBox } from './ScrollBox';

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

/** 目次の飛び先の id（資料の本文の、頭の段の見出しの順） */
export const headingAnchor = (outline: string, index: number): string => `${outline}-h${index}`;

/** 同じ文書の中の飛び先（脚注・目次）へ送る（URL の # は変えない） */
function jumpTo(id: string): void {
  document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

const HEADING_TAGS = ['h3', 'h4', 'h5', 'h6'] as const;

const lang = (t: Tokens.Code): string => (t.lang ?? '').trim().split(/\s+/u)[0]?.toLowerCase() ?? '';

/** 資料を直す画面のプレビュー：頭の段の塊を、本文の行と対応させる（data-line）。カーソルのある塊に印、押すとその行へ */
export interface SourceMap {
  /** 頭の段の塊の元の行（`blockStarts` を、描くのと同じトークンで求めたもの） */
  readonly starts: readonly number[];
  /** エディタのカーソルのある塊の頭の行（無ければ null） */
  readonly current: number | null;
  readonly onPick: (line: number) => void;
}

/** トークンから React の要素を組み立てる */
function renderer(leaf: Leaf, tokens: readonly Token[], uid: string, outline: string | null, source: SourceMap | null) {
  const { numbers, defs } = footnotesOf(tokens);
  const noteId = (label: string) => `${uid}-fn-${numbers.get(label) ?? 0}`;
  const refId = (label: string) => `${uid}-fnref-${numbers.get(label) ?? 0}`;
  /** 同じ脚注を 2 度参照したら、2 つ目からは戻り先の id を付けない（id は 1 つ） */
  const referred = new Set<string>();

  const inline = (seq: readonly Token[]): ReactNode[] =>
    seq.map((t, i) => {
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
      if (t.type === 'mathInline') {
        const m = t as MathInlineToken;
        return <MathView key={key} tex={m.text} raw={m.raw} display={false} />;
      }
      if (t.type === 'footnoteRef') {
        const label = (t as FootnoteRefToken).label;
        const n = numbers.get(label);
        if (n === undefined) return t.raw;
        const first = !referred.has(label);
        referred.add(label);
        return (
          <sup key={key} className="md-fnref" id={first ? refId(label) : undefined}>
            <a
              href={`#${noteId(label)}`}
              aria-label={`脚注 ${n}`}
              onClick={(e) => {
                e.preventDefault();
                jumpTo(noteId(label));
              }}
            >
              {n}
            </a>
          </sup>
        );
      }
      // HTML・知らないもの：書いた文字のまま
      return t.raw;
    });

  let headingIndex = 0;
  /** いちばん近くに描いた見出し（図の拡大の題） */
  let lastHeading: string | null = null;
  /** 見出し：ふつうは h4〜h6、資料の本文は h3〜h6（頭の段の見出しに目次の飛び先の id） */
  const heading = (t: Tokens.Heading, key: string, top: boolean): ReactNode => {
    const body = inline(t.tokens);
    lastHeading = headingText(t.tokens).trim();
    const id = outline !== null && top ? headingAnchor(outline, headingIndex++) : undefined;
    const Tag = HEADING_TAGS[Math.min(6, t.depth + (outline === null ? 3 : 2)) - 3] ?? 'h6';
    return (
      <Tag key={key} id={id}>
        {body}
      </Tag>
    );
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
    <ScrollBox key={key} frame="md-table-frame" className="md-table">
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
    </ScrollBox>
  );

  const code = (t: Tokens.Code, key: string): ReactNode => {
    const name = lang(t);
    if (name === 'mermaid' || name === 'drawio')
      return <Diagram key={key} code={t.text} lang={name} heading={lastHeading} />;
    if (name === 'math') return <MathView key={key} tex={t.text} raw={t.text} display />;
    return (
      <pre key={key} className="md-code" data-lang={name || undefined}>
        <code>
          {highlight(t.text, name).map((p, i) =>
            p.kind === null ? (
              p.text
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: コードを切った並び（変わらない）
              <span key={i} className={`tok-${p.kind}`}>
                {p.text}
              </span>
            ),
          )}
        </code>
      </pre>
    );
  };

  /** ブロックの並び。`loose` でない箇条書きの項目の中では、段落にしない（文字だけ）。`top` は本文の頭の段 */
  const blocks = (seq: readonly Token[], loose = true, top = false): ReactNode[] =>
    seq.map((t, i) => {
      const key = `${i}:${t.type}`;
      if (isType(t, 'space') || isType(t, 'def') || isType(t, 'checkbox') || t.type === 'footnote') return null;
      if (isType(t, 'paragraph')) return <p key={key}>{inline(t.tokens)}</p>;
      if (isType(t, 'text')) {
        const body = t.tokens ? inline(t.tokens) : leaf(decode(t.text), key);
        return loose ? <p key={key}>{body}</p> : <span key={key}>{body}</span>;
      }
      if (isType(t, 'heading')) return heading(t, key, top);
      if (isType(t, 'list')) return list(t, key);
      if (isType(t, 'table')) return table(t, key);
      if (isType(t, 'hr')) return <hr key={key} />;
      if (isType(t, 'code')) return code(t, key);
      if (t.type === 'mathBlock') {
        const m = t as MathBlockToken;
        return <MathView key={key} tex={m.text} raw={m.raw} display />;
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

  const drawn = blocks(tokens, true, true);
  // 資料を直す画面のプレビュー：頭の段の塊を、元の行の印（data-line）つきの箱に入れる
  const body = source
    ? drawn.map((node, i) => {
        const line = source.starts[i] ?? 0;
        return node === null ? null : (
          // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: 押すとエディタのその行へ（キーボードではエディタで行を動かす）
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: 頭の段の塊の並び
            key={i}
            className="md-block"
            data-line={line}
            data-current={source.current === line ? '' : undefined}
            onClick={(e) => {
              // リンク・脚注・図の拡大を押したときは、行へ動かさない
              if (e.target instanceof Element && e.target.closest('a, button')) return;
              source.onPick(line);
            }}
          >
            {node}
          </div>
        );
      })
    : drawn;
  if (defs.size === 0) return body;
  const notes = [...numbers.entries()].sort((a, b) => a[1] - b[1]);
  return [
    ...body,
    <section key="footnotes" className="md-footnotes" aria-label="脚注">
      <ol>
        {notes.map(([label, n]) => (
          <li key={label} id={noteId(label)} value={n}>
            {blocks(defs.get(label) ?? [], false)}
            {referred.has(label) ? (
              <a
                href={`#${refId(label)}`}
                className="md-fnback"
                aria-label={`脚注 ${n} の参照へ戻る`}
                onClick={(e) => {
                  e.preventDefault();
                  jumpTo(refId(label));
                }}
              >
                ↩
              </a>
            ) : null}
          </li>
        ))}
      </ol>
    </section>,
  ];
}

/**
 * 描く文：Markdown の文（ここで字句解析する）か、字句解析したトークン（同じ本文を目次・エディタの行の対応にも使う画面が、
 * 1 度だけ解析して渡す）
 */
type Lexed =
  | { readonly text: string; readonly tokens?: never }
  | { readonly tokens: readonly Token[]; readonly text?: never };

/**
 * Markdown の文を描く（`className` は外側の div に足す。`leaf` で、文字の描き方を替えられる）。
 * `outline` を渡すと資料の本文として描く（見出しを 1 段大きく・頭の段の見出しに `headingAnchor(outline, n)` の id）
 */
export function RichText({
  text,
  tokens,
  className,
  leaf = plainLeaf,
  outline = null,
  source = null,
}: Lexed & {
  readonly className?: string;
  readonly leaf?: Leaf;
  readonly outline?: string | null;
  /** 資料を直す画面のプレビュー（塊と行の対応） */
  readonly source?: SourceMap | null;
}) {
  const uid = useId();
  const lexed = useMemo(() => tokens ?? lexMarkdown(text ?? ''), [text, tokens]);
  return <div className={className ? `md ${className}` : 'md'}>{renderer(leaf, lexed, uid, outline, source)}</div>;
}
