// 資料の本文（Markdown。図・表・数式も）と、見出しが多いときの目次。
import { useMemo } from 'react';
import { lexMarkdown } from '../../shared/markdown';
import { headingsOf } from '../markdown/lex';
import { headingAnchor, RichText } from './RichText';

/** 目次を出す見出しの数（これより少なければ出さない） */
const TOC_MIN = 3;

/** 本文と、見出しが多いときの目次（押すとその見出しへ）。本文は 1 度だけ字句解析し、目次と描画の両方に使う */
export function MaterialBody({ text, outline }: { readonly text: string; readonly outline: string }) {
  const tokens = useMemo(() => lexMarkdown(text), [text]);
  const headings = useMemo(() => headingsOf(tokens).filter((h) => h.depth <= 3), [tokens]);
  return (
    <>
      {headings.length >= TOC_MIN ? (
        <details className="fold mat-toc">
          <summary>
            目次 <span className="num">{headings.length}</span>
          </summary>
          <ol className="toc-list">
            {headings.map((h) => (
              <li key={h.index} data-depth={h.depth}>
                <button
                  type="button"
                  className="toc-link"
                  onClick={() =>
                    document
                      .getElementById(headingAnchor(outline, h.index))
                      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                  }
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <RichText tokens={tokens} outline={outline} className="mat-text" />
    </>
  );
}
