// AI に聞く欄：論点の画面では右に常設（4 列の広い幅。畳める）。それより狭い幅とほかの画面（きょう・まとめ・人）では、
// ヘッダの「AI に聞く」で右から出るシート（スマホの幅では下から）。どの幅で何になるかは CSS の 1 か所（app.css）。
// 対象は「このスレッド｜この論点｜全体」（開いていないものは選べない。ほかの画面では全体だけ）。資料のタブで資料を読んでいるときは
// 「この資料｜全体」（問いは ask_ai の material。論点は資料の最初の論点。会話はその資料の問いと答え。メモは無い）。
// 問いと答えを会話のように古い順に積む（あなたの問いは右、AI の答えは左。答え待ちは「AI が作業中」か「AI の番」）。
// 対象がスレッド・論点のときは、入力を「メモとして残す」（AI に送らない人の覚え書き。memo）こともでき、残したメモも会話に積む。
// 欄は AI の色（地・左の境の線・頭の印）で、ほかの欄と分ける。空のときは真ん中に AI の印・何を聞けるか・定型の頼み。
// 定型の頼み（押すと入力に入る）・Cmd/Ctrl+Enter で送る・幅のつまみ（覚える）。新しい答えが来たら、その答えの頭へ送る
// （上の古いやり取りを読んでいる間は動かさず「新しい答え ↓」）。
import { ArrowUp, Bot, NotebookPen, PanelRightClose, X } from 'lucide-react';
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HumanOp, View, ViewIssue, ViewMaterial, ViewMessage, ViewThread } from '../../shared/model';
import { useAiWorking, useCanAct, useRonten, useRontenStore } from '../context';
import { AI_DEFAULT, clampAi } from '../layout';
import { allMessages } from '../names';
import type { AiScope } from '../store';
import { formatSaid } from '../when';
import { Handle } from './Handle';
import { AiText } from './parts';

const SCOPE_LABELS: Readonly<Record<AiScope, string>> = {
  thread: 'このスレッド',
  issue: 'この論点',
  material: 'この資料',
  all: '全体',
};

/** 定型の頼み（押すと入力に入る）。対象ごとに、同じ場所・同じ形で出す */
export const AI_PRESETS: Readonly<Record<AiScope, readonly string[]>> = {
  thread: ['この返事から決まったことは？', '相手に何を聞けばいい？'],
  issue: ['この論点の結論の案を書いて', '足りない合意は？'],
  material: ['この資料の要点は？', 'この資料から論点に足すことは？'],
  all: ['まだ決まっていないことは？', '次にすることは？'],
};

/** 会話の 1 つ：問い 1 つとその答え（古い順）か、残したメモ */
type Exchange =
  | { readonly kind: 'ask'; readonly ask: ViewMessage; readonly answers: readonly ViewMessage[] }
  | { readonly kind: 'memo'; readonly memo: ViewMessage };

/** スレッドの外の問い・メモが、その対象のものか（資料の問いは資料だけ。論点・全体には入れない） */
function inScope(m: ViewMessage, scope: AiScope, issue: ViewIssue | null, material: ViewMaterial | null): boolean {
  if (scope === 'material') return m.material !== null && m.material === material?.id;
  if (m.material !== null) return false;
  return scope === 'issue' ? m.issue === issue?.id : m.issue === null;
}

/**
 * 対象の会話：スレッドはスレッドの中、論点・資料・全体はスレッドの外の問いとメモ（古い順。隠したものは除く）。
 * 答えは問いへの AI の文（隠したものは除く）
 */
function exchanges(
  view: View,
  scope: AiScope,
  thread: ViewThread | null,
  issue: ViewIssue | null,
  material: ViewMaterial | null,
): Exchange[] {
  const source = (
    scope === 'thread' && thread ? thread.messages : view.asks.filter((m) => inScope(m, scope, issue, material))
  ).filter((m) => (m.kind === 'ask' || m.kind === 'memo') && !m.hidden);
  const ids = new Set<string>(source.flatMap((m) => (m.kind === 'ask' ? [m.id] : [])));
  const answers = allMessages(view).filter(
    (m) => m.kind === 'note' && !m.hidden && m.replyTo !== null && ids.has(m.replyTo),
  );
  return source.map(
    (m): Exchange =>
      m.kind === 'memo'
        ? { kind: 'memo', memo: m }
        : { kind: 'ask', ask: m, answers: answers.filter((a) => a.replyTo === m.id) },
  );
}

/** 送るキーの案内（Mac は ⌘Enter・ほかは Ctrl+Enter。キーボードの無い指の画面では出さない） */
function sendKeyHint(): string {
  if (window.matchMedia('(pointer: coarse)').matches) return '';
  return /Mac|iPhone|iPad/u.test(navigator.userAgent) ? '（⌘Enter で送る）' : '（Ctrl+Enter で送る）';
}

export function AiPanel({
  view,
  thread,
  issue,
  material = null,
  docked = false,
}: {
  readonly view: View;
  /** 開いているスレッド・論点（論点の画面だけ。ほかの画面では null で、対象は全体だけ） */
  readonly thread: ViewThread | null;
  readonly issue: ViewIssue | null;
  /** 資料のタブで読んでいる資料（対象に「この資料」） */
  readonly material?: ViewMaterial | null;
  /** 論点の画面の列に置く（4 列の幅では常設。狭い幅ではシート） */
  readonly docked?: boolean;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const open = useRonten((s) => s.aiOpen);
  const chosen = useRonten((s) => s.aiScope);
  const focus = useRonten((s) => s.aiFocus);
  const saved = useRonten((s) => s.side.ai);
  const pending = useRonten((s) => s.pending > 0);
  const scopes: AiScope[] = [
    ...(thread ? (['thread'] as const) : []),
    ...(issue ? (['issue'] as const) : []),
    ...(material ? (['material'] as const) : []),
    'all',
  ];
  const scope: AiScope = scopes.includes(chosen) ? chosen : (scopes[0] ?? 'all');
  const target = scope === 'thread' ? thread : null;
  const about = scope === 'issue' ? issue : null;
  const reading = scope === 'material' ? material : null;
  /** 問い・メモの論点（スレッドの論点・開いている論点・資料の最初の論点） */
  const issueOfAsk = target ? target.issue : (about?.id ?? reading?.issues[0] ?? null);
  const working = useAiWorking(scope === 'all' ? null : issueOfAsk);
  const key = `ask:${
    scope === 'thread'
      ? (thread?.id ?? '')
      : scope === 'issue'
        ? (issue?.id ?? '')
        : scope === 'material'
          ? (material?.id ?? '')
          : 'all'
  }`;
  /** メモを残せる対象（スレッド・論点だけ） */
  const memoable = scope === 'thread' || scope === 'issue';
  const [text, setTextState] = useState(() => store.getState().draftOf(key));
  const area = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const list = exchanges(view, scope, thread, issue, material);
  const answered = list.reduce((n, e) => n + (e.kind === 'ask' ? e.answers.length : 0), 0);

  // 対象が変わったら、その書きかけに替える
  // biome-ignore lint/correctness/useExhaustiveDependencies: 鍵が変わったときだけ読み直す
  useEffect(() => setTextState(store.getState().draftOf(key)), [key]);
  // ヘッダの「AI に聞く」：入力へ
  useEffect(() => {
    if (focus > 0) area.current?.focus();
  }, [focus]);
  // シートのとき：Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') store.getState().closeAi();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, store]);

  // 対象を替えた・問いが増えた・開いたときは、いちばん下（新しいもの）を見せる
  const near = useRef(true);
  const seen = useRef(answered);
  const [fresh, setFresh] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 対象・問いの数・開いたときだけ動かす
  useLayoutEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
    near.current = true;
    seen.current = answered;
    setFresh(false);
  }, [key, list.length, open]);
  const toLatestAnswer = () => {
    const el = log.current;
    const answers = el?.querySelectorAll<HTMLElement>('.ai-msg[data-side="ai"]');
    const last = answers?.[answers.length - 1];
    if (!el || !last) return;
    el.scrollTop += last.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    setFresh(false);
  };
  // AI の答えが来たとき（問いの数は変わらない）：下の方を見ていたら、その答えの頭へ（長い答えも頭から読める）。
  // 上を読んでいる間は動かさず、「新しい答え ↓」を出す
  // biome-ignore lint/correctness/useExhaustiveDependencies: 答えの数が増えたときだけ動かす
  useEffect(() => {
    const more = answered > seen.current;
    seen.current = answered;
    if (!more) return;
    if (near.current) toLatestAnswer();
    else setFresh(true);
  }, [answered]);

  const setText = (next: string) => {
    setTextState(next);
    store.getState().setDraft(key, next);
  };
  /** 送る：AI に聞く（ask_ai）か、メモとして残す（memo。スレッド・論点のときだけ） */
  const send = async (kind: 'ask_ai' | 'memo') => {
    const body = text.trim();
    if (!body || pending) return;
    const thread = target?.id ?? null;
    const op: HumanOp =
      kind === 'memo'
        ? { op: 'memo', thread, issue: issueOfAsk, text: body }
        : { op: 'ask_ai', thread, issue: issueOfAsk, material: reading?.id ?? null, text: body };
    if (await store.getState().run(op)) setText('');
  };
  const pick = (preset: string) => {
    setText(preset);
    area.current?.focus();
  };
  const width = saved ?? AI_DEFAULT;
  const now = new Date();
  // 定型の頼み（書きかけが無いときだけ）。会話が空なら真ん中に、あれば入力の上に
  const chips =
    can && text.trim() === '' ? (
      <fieldset className="ai-chips" aria-label="定型の頼み">
        {AI_PRESETS[scope].map((p) => (
          <button key={p} type="button" className="ai-chip" onClick={() => pick(p)}>
            {p}
          </button>
        ))}
      </fieldset>
    ) : null;

  return (
    <aside
      className="ai-panel"
      aria-label="AI に聞く"
      data-docked={docked ? '' : undefined}
      data-open={open ? '' : undefined}
      style={saved === null ? undefined : ({ '--ai-w': `${saved}px` } as CSSProperties)}
    >
      <Handle
        label="AI に聞く欄の幅"
        grow="left"
        width={() => width}
        set={(w, room) => store.getState().setAiWidth(w === null ? null : clampAi(w, room))}
        className="ai-handle"
      />
      <div className="ai-head">
        <h2 className="ai-title">
          <span className="ai-title-mark" aria-hidden="true">
            <Bot className="ic-s" />
          </span>
          AI に聞く
        </h2>
        <span className="grow" />
        {docked ? (
          <button
            type="button"
            className="icon-btn ai-fold"
            aria-label="AI の欄を畳む"
            title="AI の欄を畳む"
            onClick={() => store.getState().foldAi()}
          >
            <PanelRightClose className="ic-s" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="icon-btn ai-close"
          aria-label="AI に聞く欄を閉じる"
          title="閉じる"
          onClick={() => store.getState().closeAi()}
        >
          <X className="ic-s" aria-hidden="true" />
        </button>
      </div>
      <div className="ai-target">
        {scopes.length > 1 ? (
          <fieldset className="seg ai-scope" aria-label="聞く対象">
            {scopes.map((s) => (
              <button key={s} type="button" aria-pressed={scope === s} onClick={() => store.getState().setAiScope(s)}>
                {SCOPE_LABELS[s]}
              </button>
            ))}
          </fieldset>
        ) : null}
        <p className="ai-about small muted">
          {target
            ? `「${target.about}」について`
            : about
              ? `「${about.title}」について`
              : reading
                ? `資料「${reading.title}」について`
                : '案件の全体について'}
        </p>
      </div>
      <ol
        ref={log}
        className="ai-log"
        aria-label="問いと答え"
        onScroll={(e) => {
          const el = e.currentTarget;
          near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          if (near.current) setFresh(false);
        }}
      >
        {list.length === 0 ? (
          <li className="ai-empty">
            <span className="ai-empty-mark" aria-hidden="true">
              <Bot className="ic" />
            </span>
            <p className="ai-empty-title">{scope === 'all' ? '案件の全体' : SCOPE_LABELS[scope]}について AI に聞く</p>
            <p className="small muted">
              答えはここに出ます。
              {memoable ? '自分の覚え書きは、AI に送らず「メモ」で残せます。' : ''}
            </p>
            {chips}
          </li>
        ) : null}
        {list.map((e) =>
          e.kind === 'memo' ? (
            <li key={e.memo.id} className="ai-pair">
              <article className="ai-msg" data-side="memo" aria-label="あなたのメモ">
                <p className="ai-who">
                  <span className="memo-tag">メモ</span>
                  {e.memo.at ? <span className="num">{formatSaid(e.memo.at, now)}</span> : null}
                </p>
                <p className="pre">{e.memo.text}</p>
              </article>
            </li>
          ) : (
            <AskPair key={e.ask.id} view={view} ask={e.ask} answers={e.answers} working={working} now={now} />
          ),
        )}
        {fresh ? (
          <li className="ai-fresh">
            <button type="button" className="btn second compact" onClick={toLatestAnswer}>
              新しい答え ↓
            </button>
          </li>
        ) : null}
      </ol>
      {can ? (
        <form
          className="ai-form"
          aria-label="AI に聞く"
          onSubmit={(e) => {
            e.preventDefault();
            void send('ask_ai');
          }}
        >
          {list.length === 0 ? null : chips}
          <div className="ai-box">
            <textarea
              ref={area}
              rows={1}
              aria-label="AI に聞くこと"
              placeholder={`${memoable ? '聞くこと・メモ' : '聞くこと'}を書く${sendKeyHint()}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void send('ask_ai');
                }
              }}
            />
            {memoable ? (
              <button
                type="button"
                className="ai-memo"
                aria-label="メモとして残す"
                title="AI に送らず、メモとして残す"
                disabled={pending || text.trim() === ''}
                onClick={() => void send('memo')}
              >
                <NotebookPen className="ic-s" aria-hidden="true" />
                メモ
              </button>
            ) : null}
            <button
              type="submit"
              className="ai-send"
              aria-label="聞く"
              title="聞く"
              disabled={pending || text.trim() === ''}
            >
              <ArrowUp className="ic-s" aria-hidden="true" />
            </button>
          </div>
        </form>
      ) : null}
    </aside>
  );
}

/** 問い 1 つと、その答え（答え待ちは「AI が作業中」か「AI の番」） */
function AskPair({
  view,
  ask,
  answers,
  working,
  now,
}: {
  readonly view: View;
  readonly ask: ViewMessage;
  readonly answers: readonly ViewMessage[];
  readonly working: boolean;
  readonly now: Date;
}) {
  return (
    <li className="ai-pair" title={ask.id}>
      <article className="ai-msg" data-side="me" aria-label="あなたの問い">
        <p className="ai-who">あなた{ask.at ? <span className="num">・{formatSaid(ask.at, now)}</span> : null}</p>
        <p className="pre">{ask.text}</p>
      </article>
      {answers.length > 0 ? (
        answers.map((a) => (
          <article key={a.id} className="ai-msg" data-side="ai" aria-label="AI の答え" title={a.id}>
            <p className="ai-who">
              <Bot className="ic-s" aria-hidden="true" />
              AI
            </p>
            <AiText view={view} text={a.text} />
          </article>
        ))
      ) : (
        <p className="ai-wait small muted" data-working={working ? '' : undefined}>
          {working ? 'AI が作業中…' : 'AI の番（エージェントが受け取ると答えます）'}
        </p>
      )}
    </li>
  );
}
