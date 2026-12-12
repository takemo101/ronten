// AI が書いた文の描き方：文の中の ID を、人が読む言い方（名前・題・文の頭）に読み替える（押すと開く・記録の文は押せない）・
// Markdown として描く・長い文は畳む。ID は画面の文に出さず、title（ホバー）にだけ残す。
import { useState } from 'react';
import type { View } from '../../shared/model';
import { useRontenStore } from '../context';
import { idParts, idTarget, issueOf, materialOf } from '../names';
import { RichText } from './RichText';

/**
 * 文の中の ID を、人が読む言い方（名前・題・文の頭）に読み替えて、開く先があれば押せるリンクに（外側の要素は作らない）。
 * ID は画面の文に出さず、title（ホバー）にだけ残す。読み替えられない ID（見つからない）は、そのまま
 */
function IdLinks({ view, text }: { readonly view: View; readonly text: string }) {
  const store = useRontenStore();
  return (
    <>
      {idParts(view, text).map((part, i) => {
        if (part.kind === 'text') {
          // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
          return <span key={i}>{part.text}</span>;
        }
        const target = idTarget(view, part.id);
        if (!target || part.label === null) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
            <span key={i} title={part.label === null ? undefined : part.id}>
              {part.label ?? part.id}
            </span>
          );
        }
        // ボタンは inline にならない（長い題で行が崩れる）ので、文の中では a で流す
        return (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
            key={i}
            href={`#${part.id}`}
            className="jump jump-inline"
            title={part.id}
            onClick={(e) => {
              e.preventDefault();
              const s = store.getState();
              if (target.kind === 'issue') {
                const issue = issueOf(view, target.issue);
                if (issue) s.openIssue(issue.id);
              } else if (target.kind === 'thread') {
                const thread = view.threads.find((t) => t.id === target.thread);
                if (thread) s.openThread(thread.id, target.message);
              } else if (target.kind === 'material') {
                const material = materialOf(view, target.material);
                if (material) s.openMaterial(material.id);
              } else s.go('people');
            }}
          >
            {part.label}
          </a>
        );
      })}
    </>
  );
}

/** AI が書いた Markdown（きょうの報告・結論・解説・答え）：Markdown として描き、文の中の ID は名前・題に読み替えたリンクにする */
export function AiText({
  view,
  text,
  className,
}: {
  readonly view: View;
  readonly text: string;
  readonly className?: string;
}) {
  return <RichText text={text} className={className} leaf={(s, key) => <IdLinks key={key} view={view} text={s} />} />;
}

/** 畳む目安：これより長い文（行・字）は、最初の数行で畳む */
const FOLD_LINES = 6;
const FOLD_CHARS = 360;

/** 長い文か（Markdown の行の数か字の数で見る。見た目の高さは測らない：狭い幅でも同じ文は同じに畳む） */
function isLongText(text: string): boolean {
  return text.trim().split('\n').length > FOLD_LINES || text.length > FOLD_CHARS;
}

/** AI の文を、長ければ最初の数行で畳み「続きを読む」で全部を出す（きょうのカードの結論） */
export function FoldedText({
  view,
  text,
  className,
}: {
  readonly view: View;
  readonly text: string;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const long = isLongText(text);
  const folded = long && !open;
  return (
    <div className="foldable" data-folded={folded ? '' : undefined}>
      <div className="foldable-body">
        <AiText view={view} text={text} className={className} />
      </div>
      {long ? (
        <button
          type="button"
          className="btn quiet compact fold-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? '畳む' : '続きを読む'}
        </button>
      ) : null}
    </div>
  );
}

/** 記録の文（変更の文）：ID を人が読む言い方に読み替えて見せる（押せない。ID は title に） */
export function PlainText({ view, text }: { readonly view: View; readonly text: string }) {
  return (
    <>
      {idParts(view, text).map((part, i) =>
        part.kind === 'text' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
          <span key={i}>{part.text}</span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
          <span key={i} title={part.label === null ? undefined : part.id}>
            {part.label ?? part.id}
          </span>
        ),
      )}
    </>
  );
}
