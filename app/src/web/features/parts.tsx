// 画面のあちこちで使う小さな部品（だれの番の印・札・タグ・根拠・コピー・ダイアログ・小さなメニュー・ID を開ける文・AI の注意・
// 入力中の文字を守る欄・その場で書く欄の形・op を送るボタンの処理中）。
import { Bot, Check, Copy, User, X } from 'lucide-react';
import {
  createContext,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { clip } from '../../shared/labels';
import {
  type Actor,
  type Evidence,
  FLAG_LABELS,
  type FlagType,
  type HumanOp,
  type Turn,
  type View,
  type ViewIssue,
} from '../../shared/model';
import { turnText } from '../aiTurn';
import { useAiWorking, useLive, useRonten, useRontenStore } from '../context';
import { idParts, issueOfId, linkable } from '../idText';
import type { IssuesView } from '../layout';
import { stageOf, stageText } from '../rooms';
import { addTags } from '../tags';
import { byDay, formatAt, formatClock } from '../when';
import { RichText } from './RichText';

/**
 * だれの番の印。「あなた」だけアクセントの色（色だけでなく文字で示す）。
 * AI の番は、AI がその論点を実際に作業しているときだけ「AI が作業中」（画面を待っているだけなら「AI の番」）
 */
export function TurnMark({ turn, issue }: { readonly turn: Turn; readonly issue: string }) {
  const working = useAiWorking(issue);
  return (
    <span className="turn-mark" data-turn={turn}>
      {turnText(turn, working)}
    </span>
  );
}

/** 段階の印（確定・見直し など。保留は点線の丸と「・保留」）。だれの番が無い論点で、だれの番の印の代わりに出す */
export function StageMark({ issue }: { readonly issue: ViewIssue }) {
  return (
    <span className="stage-mark">
      <span
        className="legend-dot"
        data-stage={stageOf(issue)}
        data-parked={issue.status === 'parked' ? '' : undefined}
        aria-hidden="true"
      />
      {stageText(issue)}
    </span>
  );
}

const ISSUES_VIEWS: readonly { readonly value: IssuesView; readonly label: string }[] = [
  { value: 'list', label: '一覧' },
  { value: 'board', label: 'ボード' },
];

/** 論点の見せ方の切り替え「一覧｜ボード」（一覧の頭とボードの頭の左上。同じ場所・同じ大きさ） */
export function IssuesViewSwitch() {
  const store = useRontenStore();
  const current = useRonten((s) => s.issuesView);
  return (
    <fieldset className="segments view-switch issues-switch">
      <legend className="sr-only">論点の見せ方</legend>
      {ISSUES_VIEWS.map((v) => (
        <button
          key={v.value}
          type="button"
          className="segment"
          aria-pressed={current === v.value}
          onClick={() => store.getState().setIssuesView(v.value)}
        >
          {v.label}
        </button>
      ))}
    </fieldset>
  );
}

/** 札（手当てが要ること）：注意の色の小さな札。`max` を超えた分は「ほか n」（どの札かは title に） */
export function Flags({ types, max }: { readonly types: readonly FlagType[]; readonly max?: number }) {
  if (types.length === 0) return null;
  const shown = max === undefined ? types : types.slice(0, max);
  const rest = types.slice(shown.length);
  return (
    <span className="flags">
      {shown.map((t) => (
        <span key={t} className="flag">
          {FLAG_LABELS[t]}
        </span>
      ))}
      {rest.length > 0 ? (
        <span className="flag-more" title={rest.map((t) => FLAG_LABELS[t]).join('・')}>
          ほか {rest.length}
        </span>
      ) : null}
    </span>
  );
}

/** タグの並び（見るだけ） */
export function TagList({ tags }: { readonly tags: readonly string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="tag-list">
      {tags.map((t) => (
        <span key={t} className="tag">
          {t}
        </span>
      ))}
    </span>
  );
}

/**
 * タグを外す・足す（直すときだけ出す）。送るのは置き換えたあとの全部（`set_issue_tags`・`set_item_tags`）。
 * `label` は読み上げの名前（「I-001 のタグ」など）。
 */
export function TagEditor({
  tags,
  label,
  toOp,
}: {
  readonly tags: readonly string[];
  readonly label: string;
  readonly toOp: (tags: string[]) => HumanOp;
}) {
  const store = useRontenStore();
  const known = useRonten((s) => s.view?.tags);
  const [text, setText] = useState('');
  const listId = useId();
  const save = async (next: string[]) => store.getState().run(toOp(next));
  return (
    <fieldset className="tag-editor">
      <legend className="sr-only">{label}</legend>
      {tags.map((t) => (
        <span key={t} className="tag removable">
          {t}
          <button
            type="button"
            className="tag-x"
            aria-label={`タグ「${t}」を外す`}
            onClick={() => void save(tags.filter((x) => x !== t))}
          >
            <X aria-hidden="true" />
          </button>
        </span>
      ))}
      <form
        className="tag-add"
        onSubmit={async (e) => {
          e.preventDefault();
          const next = addTags(tags, text);
          if (next.length === tags.length) return;
          if (await save(next)) setText('');
        }}
      >
        <label>
          <span className="sr-only">{label}に足す</span>
          <input
            type="text"
            list={listId}
            placeholder="＋タグ"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <datalist id={listId}>
          {(known ?? []).map((t) => (
            <option key={t.name} value={t.name} />
          ))}
        </datalist>
      </form>
    </fieldset>
  );
}

/** 根拠の行の目安（`L12`・`L12–14`） */
const linesLabel = (lines: readonly [number, number]): string =>
  lines[0] === lines[1] ? `L${lines[0]}` : `L${lines[0]}–${lines[1]}`;

/** 根拠の注意（照合していない・古い引用があれば。畳んだままでも分かるように、数の後ろに添える） */
/** 取り消した返事（`intake:T-…`・`answer:A-…`）を引いた根拠か */
function useWithdrawn(): (e: Evidence) => boolean {
  const paths = useRonten((s) => s.view?.withdrawnPaths);
  return (e) => paths?.includes(e.path) ?? false;
}

export function EvidenceWarn({ evidence }: { readonly evidence: readonly Evidence[] }) {
  const withdrawn = useWithdrawn();
  return (
    <>
      {evidence.some(withdrawn) ? <span className="warn-text">・取り消した返事あり</span> : null}
      {evidence.some((e) => !e.verified) ? <span className="warn-text">・未照合あり</span> : null}
      {evidence.some((e) => e.outdated) ? <span className="warn-text">・古い引用あり</span> : null}
    </>
  );
}

/** 根拠の一覧（資料・行・引用） */
export function EvidenceList({ evidence }: { readonly evidence: readonly Evidence[] }) {
  const withdrawn = useWithdrawn();
  return (
    <ul className="evidence">
      {evidence.map((e, i) => (
        // 同じ資料・行の根拠が並ぶことがある：並びの位置で区別する
        // biome-ignore lint/suspicious/noArrayIndexKey: 根拠の並びに ID は無い
        <li key={i}>
          <p className="ev-src">
            <code>
              {e.path}
              {e.lines ? ` ${linesLabel(e.lines)}` : ''}
            </code>
            {!e.verified ? <span className="warn-text">未照合</span> : null}
            {e.outdated ? <span className="warn-text">古い（今の版に無い）</span> : null}
            {withdrawn(e) ? <span className="warn-text">取り消した返事</span> : null}
          </p>
          <blockquote className="pre">{e.quote}</blockquote>
        </li>
      ))}
    </ul>
  );
}

/** 根拠を畳んで出す（照合していない・古い引用があれば、閉じたままでも分かるように）。`open` は開いた形で出す */
export function EvidenceFold({
  evidence,
  open = false,
}: {
  readonly evidence: readonly Evidence[];
  readonly open?: boolean;
}) {
  if (evidence.length === 0) return null;
  return (
    <details className="fold" open={open || undefined}>
      <summary>
        根拠（{evidence.length}）
        <EvidenceWarn evidence={evidence} />
      </summary>
      <EvidenceList evidence={evidence} />
    </details>
  );
}

/**
 * 入力欄の値。直していない間はサーバーの値に従い、直し始めたら、ポーリングで描き直しても、打った文字を保つ。
 * 保存できたら `reset()` で、またサーバーの値に従う。
 */
export function useField(server: string) {
  const [local, setLocal] = useState<string | null>(null);
  const value = local ?? server;
  return { value, dirty: local !== null && local !== server, set: setLocal, reset: () => setLocal(null) };
}

/**
 * その場で書く・直す欄の形（どこでも同じ）：欄はカードの幅いっぱいで、書くと伸びる。下に主ボタン（`submit`）と「閉じる」。
 * Cmd/Ctrl+Enter で主ボタン（押せるときだけ）、Esc で閉じる。`onCancel` があるのは押して開いた欄：
 * 「閉じる」と Esc があり、開いたら最初の欄に、文の終わりから書ける。無ければいつも出ている欄（閉じない）。
 * `blocked` は、主ボタンを押せない間に、なぜ押せないかを主ボタンの横に小さく（「決まりと出どころを書くと押せます」）
 */
export function WriteForm({
  name,
  submit,
  ready,
  busy,
  onSubmit,
  onCancel,
  className,
  blocked,
  children,
}: {
  /** 読み上げの名前 */
  readonly name: string;
  /** 主ボタンの言葉（開いたボタンと同じ動詞） */
  readonly submit: string;
  /** 主ボタンを押せるか（必須の欄が空・直す欄が変わっていない間は押せない） */
  readonly ready: boolean;
  readonly busy: boolean;
  readonly onSubmit: () => unknown;
  readonly onCancel?: () => void;
  readonly className?: string;
  readonly blocked?: string;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const opened = onCancel !== undefined;
  useEffect(() => {
    if (!opened) return;
    const first = ref.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"]');
    if (!first) return;
    first.focus();
    first.setSelectionRange(first.value.length, first.value.length);
  }, [opened]);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLFormElement>) => {
    // 日本語の変換中の Enter・Esc は、変換の操作
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (ready && !busy) e.currentTarget.requestSubmit();
    } else if (e.key === 'Escape' && onCancel) {
      // 欄だけを閉じる（中にあるダイアログ・シートは閉じない）
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <form
      ref={ref}
      className={className ? `sub-form ${className}` : 'sub-form'}
      aria-label={name}
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit();
      }}
    >
      {children}
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy || !ready} aria-busy={busy}>
          {submit}
        </button>
        {onCancel ? (
          <button type="button" className="btn quiet compact" onClick={onCancel}>
            閉じる
          </button>
        ) : null}
        {blocked && !ready ? <span className="small muted">{blocked}</span> : null}
      </div>
    </form>
  );
}

/**
 * `WriteForm` の中の 1 つの欄：ラベル（`hint` は横に小さく。Markdown として描く欄の書き方など）と、書くと伸びる欄
 * （`oneLine` は 1 行の値：題・名前・期限）
 */
export function WriteField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  oneLine = false,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string;
  readonly oneLine?: boolean;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const props = {
    id,
    value,
    placeholder,
    'aria-describedby': hint ? hintId : undefined,
  };
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {hint ? (
          <span id={hintId} className="field-hint">
            {hint}
          </span>
        ) : null}
      </div>
      {oneLine ? (
        <input type="text" {...props} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <textarea {...props} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

type CopyState = 'idle' | 'done' | 'manual';

/**
 * 文をクリップボードへ写す（コピーのボタン・現状のまとめで同じ）。`copied` は写せた直後 2 秒、
 * 写せないブラウザ（http の制限・権限）では `manual`（文を選べる形で出す）。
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

/**
 * 文をクリップボードへ写す。写せないブラウザ（http の制限・権限）では、文を選べる形で出す。
 * 成功は、ボタンの文字が「コピーしました」に変わるだけ（静かな成功）。
 */
export function CopyButton({
  text,
  label,
  name,
  className = 'btn second',
  iconOnly = false,
  onCopied,
}: {
  readonly text: string;
  readonly label: string;
  /** 読み上げの名前（省くと label） */
  readonly name?: string;
  readonly className?: string;
  /** 印だけのボタン（文字は読み上げと title に。写したら印が ✓ になる） */
  readonly iconOnly?: boolean;
  /** 写せたとき（写せずに文を選ぶ形を出したときも、写す操作をしたので呼ぶ） */
  readonly onCopied?: () => void;
}) {
  const { copied, copy, manual } = useCopy();
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={name ?? (iconOnly ? label : undefined)}
        title={iconOnly ? (copied ? 'コピーしました' : label) : undefined}
        onClick={async () => {
          await copy(text);
          onCopied?.();
        }}
      >
        {copied ? <Check className="ic-s" aria-hidden="true" /> : <Copy className="ic-s" aria-hidden="true" />}
        {iconOnly ? null : copied ? 'コピーしました' : label}
      </button>
      {manual}
    </>
  );
}

/**
 * ブラウザ標準の `<dialog>`（Esc・フォーカスの閉じ込め・背面の無効化は、標準に任せる）。ヘッダなどの中で開いても、
 * そこの CSS に当たらないよう body の直下に描く。閉じるのは右上の ×（幅に関係なく 40×40）。
 * `variant="sheet"` は右から出るシート（狭い幅では全画面）。`dismissOutside` は外側（背面）を押しても閉じる（書く欄の無い、見るだけのもの）。
 * `titleId` は題の ID（論点の I-002 など。画面には出さず、題の title にだけ）
 */
export function Dialog({
  title,
  titleId,
  onClose,
  children,
  variant = 'center',
  dismissOutside = false,
}: {
  readonly title: string;
  readonly titleId?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly variant?: 'center' | 'sheet';
  readonly dismissOutside?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 中の欄が開いたときに自分でフォーカスする（子の useEffect）より先に開く：開いたあとでないとフォーカスできない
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
        <h2 title={titleId}>{title}</h2>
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

/** 一覧の最後の行：「さらに n 件」で次の分を足す（少なくする操作は持たない。上へ戻ればよい） */
export function MoreRow({
  rest,
  step,
  onMore,
}: {
  readonly rest: number;
  readonly step: number;
  readonly onMore: () => void;
}) {
  if (rest <= 0) return null;
  return (
    <button type="button" className="more-row" onClick={onMore}>
      さらに {Math.min(step, rest)} 件
    </button>
  );
}

/** 往復 1 つ分の記録（ベルの変化の記録と、論点の経緯で同じ形） */
export interface RoundEntry {
  readonly key: string;
  /** 読み上げの名前（「往復 12」） */
  readonly label: string;
  readonly by: Actor;
  readonly at: string;
  /** 前に開いたあとのもの（「新しい」の印） */
  readonly fresh: boolean;
  readonly changes: readonly string[];
}

/**
 * 往復の並び（新しい順）：日ごとの見出し（今日・昨日・12/3）の下に、だれ（AI・あなた）の印と時刻、変化は箇条で 2 行まで。
 * 論点・質問の ID は題のリンク（押すと `onOpen`）。`level` は日の見出しの段（置く場所の見出しの 1 つ下）
 */
export function RoundDays({
  view,
  rounds,
  now,
  level,
  onOpen,
}: {
  readonly view: View;
  readonly rounds: readonly RoundEntry[];
  readonly now: Date;
  readonly level: 3 | 4;
  /** ID のリンクを押したとき（置いた所を閉じる。シートの中など） */
  readonly onOpen?: () => void;
}) {
  const Heading = level === 3 ? 'h3' : 'h4';
  return byDay(rounds, (r) => r.at, now).map((d) => (
    <div key={d.day} className="day-group">
      <Heading className="day-h">{d.day}</Heading>
      <ol className="round-list">
        {d.list.map((r) => (
          <li key={r.key} className="round" aria-label={r.label}>
            <p className="round-head">
              {r.by === 'ai' ? (
                <Bot className="ic-s" aria-hidden="true" />
              ) : (
                <User className="ic-s" aria-hidden="true" />
              )}
              <span className="round-by">{r.by === 'ai' ? 'AI' : 'あなた'}</span>
              <time className="num" dateTime={r.at} title={formatAt(r.at)}>
                {formatClock(r.at)}
              </time>
              {r.fresh ? <span className="new-mark">新しい</span> : null}
            </p>
            <ul className="change-list">
              {r.changes.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 往復の記録は追記だけ（並びは変わらない）
                <li key={i}>
                  <span className="change-text">
                    <IdLinks view={view} text={linkable(view, c)} onOpen={onOpen} />
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  ));
}

export interface MenuChoice {
  readonly key: string;
  readonly label: string;
  /** 選んでいるもの（✓ を付ける）。省くと、選ぶものでなく操作（menuitem） */
  readonly checked?: boolean;
  readonly onSelect: () => void;
}

/**
 * 押すと小さな選択肢を重ねて出すボタン（ページを押し下げない）。外を押す・Esc・選ぶと閉じる。
 * `up` は上に開く（画面の下にあるボタン）
 */
export function Menu({
  label,
  button,
  className,
  choices,
  up = false,
  disabled = false,
}: {
  /** 読み上げの名前（ボタンとメニュー） */
  readonly label: string;
  readonly button: ReactNode;
  readonly className: string;
  readonly choices: readonly MenuChoice[];
  readonly up?: boolean;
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
        <div className="menu" role="menu" aria-label={label} data-up={up ? '' : undefined}>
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

/** 開いている間、外（`ref` の外）を押す・Esc で閉じる（`setOpen(false)`）。小さなメニュー・重ね表示 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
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

/**
 * AI が書いた Markdown（結論・わかっていること・答え・メッセージ）：Markdown として描き、
 * 文字の中の論点・質問の ID（`I-001`・`K-0001`）は、題に読み替えて、押すとその論点を開くリンクにする（ID は小さく後ろに）
 */
export function AiText({
  view,
  text,
  onOpen,
  className,
}: {
  readonly view: View;
  readonly text: string;
  readonly onOpen?: () => void;
  readonly className?: string;
}) {
  return (
    <RichText
      text={text}
      className={className}
      leaf={(s, key) => <IdLinks key={key} view={view} text={s} onOpen={onOpen} />}
    />
  );
}

/**
 * 文の中の ID を、人が読む言い方（題・文の頭）に読み替えて、開く先があれば押せるリンクに（外側の要素は作らない）。
 * ID は画面の文に出さず、title（ホバー）にだけ残す。読み替えられない ID（見つからない）は、そのまま
 */
export function IdLinks({
  view,
  text,
  onOpen,
}: {
  readonly view: View;
  readonly text: string;
  readonly onOpen?: () => void;
}) {
  const store = useRontenStore();
  const parts = idParts(view, text);
  return (
    <>
      {parts.map((part, i) => {
        if (part.kind === 'text') {
          // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
          return <span key={i}>{part.text}</span>;
        }
        const target = issueOfId(view, part.id);
        if (!target || part.label === null) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
            <span key={i} title={part.label === null ? undefined : part.id}>
              {part.label ?? part.id}
            </span>
          );
        }
        // ボタンは inline にならない（inline-block になり、長い題で行が崩れる）ので、文の中では a で流す
        return (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: 本文を切った並び（変わらない）
            key={i}
            href={`#${part.id}`}
            className="jump jump-inline"
            title={part.id}
            onClick={(e) => {
              e.preventDefault();
              store.getState().openIssue(target.issue, target.item);
              onOpen?.();
            }}
          >
            {part.label}
          </a>
        );
      })}
    </>
  );
}

/** 記録の文（AI の注意など）：ID を人が読む言い方に読み替えて見せる（押せない。データは変えない。ID は title に） */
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

/** AI の注意（送る前に など）：朱の左の線と淡い地。本文は 2 行で切って「続き」。ID は題に読み替える */
export function AiNote({ title, text, view }: { readonly title: string; readonly text: string; readonly view: View }) {
  const { ref, open, toggle } = useClamp();
  return (
    <aside className="ai-note" aria-label={title}>
      <p ref={ref} className="pre ai-note-text" data-clamp={open ? undefined : 2}>
        <b>{title}：</b>
        <PlainText view={view} text={text} />
      </p>
      {toggle}
    </aside>
  );
}

/**
 * 切った文（`ref`）があふれたときだけ「続き」で全文を出す（文は DOM に全部ある。切るのは見た目だけ）。
 * 描くたびに測る（隠れていた欄が出たときも、あふれを見直す。同じ値なら描き直さない）
 */
function useClamp() {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setOver(el.scrollHeight > el.clientHeight + 1);
  });
  const toggle =
    over || open ? (
      <button type="button" className="btn quiet clamp-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '閉じる' : '続き'}
      </button>
    ) : null;
  return { ref, open, toggle };
}

/** 長い文を lines 行で切り、あふれたときだけ「続き」で全文を出す（文は DOM に全部ある。切るのは見た目だけ） */
export function Clamp({
  text,
  className,
  lines = 2,
}: {
  readonly text: string;
  readonly className: string;
  readonly lines?: 1 | 2;
}) {
  const { ref, open, toggle } = useClamp();
  return (
    <div className="clamp">
      <p ref={ref} className={`pre ${className}`} data-clamp={open ? undefined : lines}>
        {text}
      </p>
      {toggle}
    </div>
  );
}

/**
 * 質問の札（題だけ。ID は title）：押すと、聞くことの一覧でその質問のカードを開く（そこまで動く）。
 * `mark` は前に添える印（文の点の ✓ 解決・○ まだ）
 */
export function ThreadTag({
  item,
  about,
  mark,
}: {
  readonly item: string;
  readonly about: string;
  readonly mark?: string;
}) {
  const store = useRontenStore();
  return (
    <button
      type="button"
      className="thread-tag"
      data-done={mark === '✓' ? '' : undefined}
      title={`${item}：この質問のカードを開く`}
      onClick={() => store.getState().showThread(item)}
    >
      {mark ? <span aria-hidden="true">{mark} </span> : null}
      {clip(about, 24)}
    </button>
  );
}

/** 論点への移動（題。ID は title にだけ） */
export function IssueJump({ id, title }: { readonly id: string; readonly title: string }) {
  const store = useRontenStore();
  return (
    <button type="button" className="jump" title={id} onClick={() => store.getState().openIssue(id)}>
      {title}
    </button>
  );
}

/**
 * op を送る部品の共通：live か・送っている間か（その間はボタンを押せない）・送る。
 * 画面のサーバーにつながらない間も `busy`（決めるボタンを押せない。押しても同じ失敗が出るだけなので）
 */
export function useRun() {
  const store = useRontenStore();
  const live = useLive();
  const offline = useRonten((s) => s.offline);
  const [busy, setBusy] = useState(false);
  const run = async (op: HumanOp): Promise<boolean> => {
    setBusy(true);
    try {
      return await store.getState().run(op);
    } finally {
      setBusy(false);
    }
  };
  return { live, busy: busy || offline, run };
}

/**
 * 別の論点へ移す（質問・決まりで同じ部品）：移す先を選ぶ欄（いる論点のほか、論点にいるなら「どの論点にも入れない」も）と「移す」。
 * `toOp` は選んだ先（null は論点なし）で送る op。移せたら `onDone`。`onCancel` があるのは「…」から開いた欄（「閉じる」がある）
 */
export function MoveForm({
  name,
  current,
  view,
  toOp,
  onDone,
  onCancel,
}: {
  /** 移すもの（「K-0001」「D-0001」。読み上げの名前に使う） */
  readonly name: string;
  /** いる論点（null は論点なし・未分類） */
  readonly current: string | null;
  readonly view: View;
  readonly toOp: (issue: ViewIssue['id'] | null) => HumanOp;
  readonly onDone?: () => void;
  readonly onCancel?: () => void;
}) {
  const { busy, run } = useRun();
  const [target, setTarget] = useState('');
  const others = view.issues.filter((i) => i.id !== current);
  return (
    <form
      className="move-form"
      aria-label={`${name} を移す`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!target) return;
        // 選ぶ欄の値（文字）から、移す先の論点を引く
        const to = target === 'none' ? null : view.issues.find((i) => i.id === target)?.id;
        if (to === undefined) return;
        if (await run(toOp(to))) {
          setTarget('');
          onDone?.();
        }
      }}
    >
      <label className="pick">
        <span className="pick-label">{current === null ? '論点へ移す' : '別の論点へ移す'}</span>
        <select aria-label={`${name} を移す先`} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">選ぶ…</option>
          {current !== null ? <option value="none">どの論点にも入れない</option> : null}
          {others.map((i) => (
            <option key={i.id} value={i.id}>
              {i.title}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn second compact" disabled={!target || busy} aria-busy={busy}>
        移す
      </button>
      {onCancel ? (
        <button type="button" className="btn quiet compact" onClick={onCancel}>
          閉じる
        </button>
      ) : null}
    </form>
  );
}

/** 付いている絞り込みの条件 1 つ（× で外す） */
export interface Condition {
  readonly key: string;
  readonly label: string;
  readonly off: () => void;
}

/** 付いている条件：「条件：あなたの番 × 予約 ×」。× で 1 つ外し、「条件を外す」で全部（論点の一覧・決まったこと） */
export function Conditions({ conds, onClear }: { readonly conds: readonly Condition[]; readonly onClear: () => void }) {
  if (conds.length === 0) return null;
  return (
    <p className="conditions">
      <span className="small muted">条件：</span>
      {conds.map((c) => (
        <button key={c.key} type="button" className="cond" aria-label={`条件「${c.label}」を外す`} onClick={c.off}>
          {c.label}
          <X className="ic-s" aria-hidden="true" />
        </button>
      ))}
      <button type="button" className="btn quiet compact" onClick={onClear}>
        条件を外す
      </button>
    </p>
  );
}

/** 書く欄が開いているかを、まとまり（聞くことの一覧）に知らせる（書いている間は、ほかの主ボタンを枠にする） */
const WritingContext = createContext<(key: string, on: boolean) => void>(() => undefined);
export const WritingProvider = WritingContext.Provider;

/** この部品の書く欄が開いているか（`key` はまとまりの中で 1 つ）を知らせる。まとまりの外（いま）では何もしない */
export function useWriting(key: string, on: boolean): void {
  const mark = useContext(WritingContext);
  useEffect(() => {
    mark(key, on);
    return () => mark(key, false);
  }, [mark, key, on]);
}
