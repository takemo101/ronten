// 画面のあちこちで使う小さな部品：コピー・ダイアログ・小さなメニュー・AI の文（ID を名前・題に読み替える）・
// 人の札（立場の色）・経路の印・スレッドの状態・合意した人・パンくず。
import { Check, Copy, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PersonId } from '../../shared/ids';
import { CHANNEL_LABELS, type Channel, THREAD_STATE_LABELS, type ThreadState, type View } from '../../shared/model';
import { useRontenStore } from '../context';
import { idParts, idTarget, issueOf, personDetail, personOf, SIDE_TEXT, sideOf, withText } from '../names';
import { RichText } from './RichText';

type CopyState = 'idle' | 'done' | 'manual';

/**
 * 文をクリップボードへ写す。`copied` は写せた直後 2 秒、写せないブラウザ（http の制限・権限）では `manual`（文を選べる形で出す）。
 */
export function useCopy() {
  const [state, setState] = useState<CopyState>('idle');
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state === 'manual') area.current?.select();
    if (state !== 'done') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async (next: string) => {
    setText(next);
    if (!navigator.clipboard?.writeText) {
      setState('manual');
      return;
    }
    try {
      await navigator.clipboard.writeText(next);
      setState('done');
    } catch {
      // 権限が無い・フォーカスが外れた：文を選べる形で出す
      setState('manual');
    }
  };
  const manual =
    state === 'manual' ? (
      <label className="copy-manual">
        <span className="small muted">コピーできませんでした。下の文を選んでコピーしてください。</span>
        <textarea ref={area} readOnly rows={Math.min(8, text.split('\n').length + 1)} value={text} />
      </label>
    ) : null;
  return { copied: state === 'done', copy, manual };
}

/** 文をクリップボードへ写すボタン。成功は、ボタンの文字が「コピーしました」に変わるだけ（静かな成功） */
export function CopyButton({
  text,
  label,
  name,
  className = 'btn second compact',
}: {
  readonly text: string;
  readonly label: string;
  /** 読み上げの名前（省くと label） */
  readonly name?: string;
  readonly className?: string;
}) {
  const { copied, copy, manual } = useCopy();
  return (
    <>
      <button type="button" className={className} aria-label={name} onClick={() => void copy(text)}>
        {copied ? <Check className="ic-s" aria-hidden="true" /> : <Copy className="ic-s" aria-hidden="true" />}
        {copied ? 'コピーしました' : label}
      </button>
      {manual}
    </>
  );
}

/**
 * ブラウザ標準の `<dialog>`（Esc・フォーカスの閉じ込め・背面の無効化は、標準に任せる）。body の直下に描く。
 * `variant="sheet"` は右から出るシート（狭い幅では全画面）。`dismissOutside` は外側（背面）を押しても閉じる（書く欄の無い、見るだけのもの）
 */
export function Dialog({
  title,
  onClose,
  children,
  variant = 'center',
  dismissOutside = false,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly variant?: 'center' | 'sheet';
  readonly dismissOutside?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 中の欄が自分でフォーカスする（子の useEffect）より先に開く：開いたあとでないとフォーカスできない
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは Esc（dialog の標準）と × で閉じる。ここは背面を押したときだけ
    <dialog
      ref={ref}
      className="dlg"
      data-variant={variant}
      aria-label={title}
      onClose={onClose}
      onClick={
        dismissOutside
          ? (e) => {
              // 背面を押すと、dialog 自身に、その枠の外の位置で届く（中の余白は枠の内なので閉じない）
              const box = e.currentTarget.getBoundingClientRect();
              const outside =
                e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
              if (e.target === e.currentTarget && outside) e.currentTarget.close();
            }
          : undefined
      }
    >
      <div className="dlg-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="閉じる"
          title="閉じる"
          onClick={() => ref.current?.close()}
        >
          <X className="ic" aria-hidden="true" />
        </button>
      </div>
      <div className="dlg-body">{children}</div>
    </dialog>,
    document.body,
  );
}

/** 開いている間、外（`ref` の外）を押す・Esc で閉じる（`setOpen(false)`）。小さなメニュー・重ね表示 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [ref, open, setOpen]);
}

export interface MenuChoice {
  readonly key: string;
  readonly label: string;
  /** 選んでいるもの（✓ を付ける）。省くと、選ぶものでなく操作（menuitem） */
  readonly checked?: boolean;
  readonly onSelect: () => void;
}

/** 押すと小さな選択肢を重ねて出すボタン（ページを押し下げない）。外を押す・Esc・選ぶと閉じる */
export function Menu({
  label,
  button,
  className,
  choices,
  disabled = false,
}: {
  /** 読み上げの名前（ボタンとメニュー） */
  readonly label: string;
  readonly button: ReactNode;
  readonly className: string;
  readonly choices: readonly MenuChoice[];
  readonly disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(wrap, open, setOpen);
  return (
    <div ref={wrap} className="menu-wrap">
      <button
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open ? (
        <div className="menu" role="menu" aria-label={label}>
          {choices.map((c) => {
            const select = () => {
              setOpen(false);
              c.onSelect();
            };
            return c.checked === undefined ? (
              <button key={c.key} type="button" className="menu-item" role="menuitem" onClick={select}>
                <span className="menu-check" aria-hidden="true" />
                {c.label}
              </button>
            ) : (
              <button
                key={c.key}
                type="button"
                className="menu-item"
                role="menuitemradio"
                aria-checked={c.checked}
                onClick={select}
              >
                <span className="menu-check" aria-hidden="true">
                  {c.checked ? <Check className="ic-s" /> : null}
                </span>
                {c.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 文の中の ID を、人が読む言い方（名前・題・文の頭）に読み替えて、開く先があれば押せるリンクに（外側の要素は作らない）。
 * ID は画面の文に出さず、title（ホバー）にだけ残す。読み替えられない ID（見つからない）は、そのまま
 */
export function IdLinks({ view, text }: { readonly view: View; readonly text: string }) {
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
                if (thread) s.openThread(thread.id);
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

/**
 * 人の札：立場の色の点と名前（`detail` で所属・役割・決裁者も）。名簿に無い発言者は灰色で、取り込んだ名前のまま。
 * `ai` は AI の文（点線の色）
 */
export function Who({
  view,
  by,
  name = null,
  detail = false,
  ai = false,
}: {
  readonly view: View;
  readonly by: PersonId | null;
  readonly name?: string | null;
  readonly detail?: boolean;
  readonly ai?: boolean;
}) {
  if (ai) {
    return (
      <span className="who" data-side="ai">
        <span className="who-dot" aria-hidden="true" />
        <b>AI</b>
      </span>
    );
  }
  const person = personOf(view, by);
  const side = sideOf(person);
  const extra = person ? personDetail(person) : '';
  return (
    <span className="who" data-side={side} title={person ? `${person.id}・${SIDE_TEXT[side]}` : SIDE_TEXT[side]}>
      <span className="who-dot" aria-hidden="true" />
      <b>{person?.name ?? name ?? 'だれか分からない'}</b>
      {detail && extra !== '' ? <span className="who-role">{extra}</span> : null}
      {person === null ? <span className="who-role">名簿に無い</span> : null}
    </span>
  );
}

/** 合意した人（名前と所属・役割・決裁者） */
export function Agreed({ view, people }: { readonly view: View; readonly people: readonly PersonId[] }) {
  if (people.length === 0) return null;
  return (
    <span className="agreed">
      <span className="agreed-label">合意</span>
      {people.map((p) => (
        <Who key={p} view={view} by={p} detail />
      ))}
    </span>
  );
}

const CHANNEL_MARKS: Readonly<Record<Channel, string>> = {
  qa: 'Q',
  backlog: 'B',
  slack: 'S',
  mail: 'M',
  meeting: '会',
  chat: 'C',
  doc: '資',
  other: '他',
};

/** 経路の印と label（`Backlog LIB-12`） */
export function ChannelMark({ channel, label }: { readonly channel: Channel; readonly label: string }) {
  return (
    <span className="ch" data-ch={channel}>
      <span className="ch-ic" aria-hidden="true">
        {CHANNEL_MARKS[channel]}
      </span>
      <span className="ch-name">
        {CHANNEL_LABELS[channel]} {label}
      </span>
    </span>
  );
}

/** スレッドの状態の札（返事待ちで遅れていれば「n 日」を添える） */
export function StateMark({ state, late = false }: { readonly state: ThreadState; readonly late?: boolean }) {
  return (
    <span className="st" data-st={late ? 'late' : state}>
      {THREAD_STATE_LABELS[state]}
      {late ? '（遅れ）' : ''}
    </span>
  );
}

/** パンくず：論点 › スレッド（押すとそこを開く）。スレッドが未分類なら「未分類」 */
export function Crumb({
  view,
  issue,
  thread,
}: {
  readonly view: View;
  readonly issue: string | null;
  readonly thread: string | null;
}) {
  const store = useRontenStore();
  const i = issueOf(view, issue);
  const t = view.threads.find((x) => x.id === thread) ?? null;
  const people = t ? withText(view, t) : '';
  return (
    <p className="crumb">
      {i ? (
        <button type="button" className="crumb-link" title={i.id} onClick={() => store.getState().openIssue(i.id)}>
          {i.title}
        </button>
      ) : (
        <span className="muted">未分類</span>
      )}
      {t ? (
        <>
          <span aria-hidden="true"> › </span>
          <button type="button" className="crumb-link" title={t.id} onClick={() => store.getState().openThread(t.id)}>
            {CHANNEL_LABELS[t.channel]} {t.label}
            {people === '' ? '' : `（${people}）`}
          </button>
        </>
      ) : null}
    </p>
  );
}

/** 本文の中の引用（決定の根拠の文）に印を付けて、文字のまま描く。見つからなければ本文だけ */
export function Quoted({ text, quote }: { readonly text: string; readonly quote: string | null }) {
  const at = quote ? text.indexOf(quote) : -1;
  if (!quote || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{quote}</mark>
      {text.slice(at + quote.length)}
    </>
  );
}
