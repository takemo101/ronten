// AI に聞く欄：論点の画面では右に常設（4 列の広い幅。畳める）。それより狭い幅とほかの画面（きょう・まとめ・人）では、
// ヘッダの「AI に聞く」で右から出るシート（スマホの幅では下から）。どの幅で何になるかは CSS の 1 か所（app.css）。
// 対象は「このスレッド｜この論点｜全体」（開いていないものは選べない。ほかの画面では全体だけ）。資料のタブで資料を読んでいるときは
// 「この資料｜全体」（問いは ask_ai の material。論点は資料の最初の論点。会話はその資料の問いと答え。メモは無い）。
// 問いと答えを会話のように古い順に積む（あなたの問いは右、AI の答えは左。答え待ちは「AI が作業中」か「AI の番」）。
// 対象がスレッド・論点のときは、入力を「メモとして残す」（AI に送らない人の覚え書き。memo）こともでき、残したメモも会話に積む。
// 欄は AI の色（地・左の境の線・頭の印）で、ほかの欄と分ける。空のときは真ん中に AI の印・何を聞けるか・定型の頼み。
// 定型の頼み（押すと入力に入る）・Cmd/Ctrl+Enter で送る・幅のつまみ（覚える）。新しい答えが来たら、その答えの頭へ送る
// （上の古いやり取りを読んでいる間は動かさず「新しい答え ↓」）。
// AI の答えのカードに「資料にする」（塗らない小さなボタン。同じ対象の ask_ai。頼んだら「資料にするよう頼みました」）。
// 発言の「…」の「この発言について AI に聞く」：対象は「このスレッド」、入力の上にその発言の引用（だれ・日付・文の頭。× で外す）。
// 送ると ask_ai の message。対象を替えたら外す。問いの吹き出しには、その引用（押すとその発言へ）。
// 頭の「クリア」：その対象の会話を区切る（clear_ai。押したあと「元に戻す」）。前の問いと答えは消さず、ログの上の畳んだ「前の会話（n）」で
// 見返せる（AI はもう読まない・答えない）。メモは区切らない。
import { ArrowUp, Bot, Eraser, FileText, NotebookPen, PanelRightClose, X } from 'lucide-react';
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HumanOp, View, ViewIssue, ViewMaterial, ViewMessage, ViewThread } from '../../shared/model';
import {
  aiSubject,
  answerCount,
  askedIds,
  clearOps,
  exchanges,
  hasCurrentAsk,
  isMaterialAsk,
  materialAsk,
  quotedMessage,
  splitCleared,
} from '../aiConversation';
import { agentOf } from '../aiTurn';
import { useAiWorking, useCanAct, useRonten, useRontenStore } from '../context';
import { enterKeyHint } from '../keyHint';
import { aiDefault, clampAi } from '../layout';
import { titledText } from '../names';
import type { AiScope } from '../store';
import { formatSaid } from '../when';
import { AgentBar, AgentLive } from './AgentDesk';
import { AiText } from './AiText';
import { Handle } from './Handle';
import { SaidQuote } from './Marks';

const SCOPE_LABELS: Readonly<Record<AiScope, string>> = {
  thread: 'このスレッド',
  issue: 'この論点',
  material: 'この資料',
  all: '全体',
};

/**
 * 定型の頼み（押すと入力に入る）。対象ごとに、同じ場所・同じ形で出す。
 * 「この論点の資料を作って」「図にして」「要点をまとめて」は、AI がまとめた資料（kind: summary）を作る頼み。
 * 全体の「点検して」は、AI が考えてする点検（references/lint.md）の頼み
 */
const AI_PRESETS: Readonly<Record<AiScope, readonly string[]>> = {
  thread: ['この返事から決まったことは？', '相手に何を聞けばいい？'],
  issue: ['この論点の結論の案を書いて', '足りない合意は？', 'この論点の資料を作って', '図にして'],
  material: ['要点をまとめて', '図にして', 'この資料から論点に足すことは？'],
  all: ['まだ決まっていないことは？', '次にすることは？', '点検して'],
};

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
  const aboutId = useRonten((s) => s.aiAbout);
  const sendHint = enterKeyHint('送る');
  const subject = aiSubject(chosen, { thread, issue, material });
  const {
    scopes,
    scope,
    memoable,
    issueOfAsk,
    draftKey: key,
    thread: target,
    issue: about,
    material: reading,
  } = subject;
  const working = useAiWorking(scope === 'all' ? null : issueOfAsk);
  const picked = useRonten((s) => agentOf(s.agent) !== null);
  const agentLog = useRonten((s) => s.agent?.log);
  const agentStatus = useRonten((s) => s.agent?.status);
  const quoted = quotedMessage(target, aboutId);
  const [text, setTextState] = useState(() => store.getState().draftOf(key));
  const area = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const { past, current: list } = splitCleared(exchanges(view, subject));
  const asked = askedIds(view);
  const answered = answerCount(list);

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
  // 画面から動かすエージェントのしていることが増える間は、下の方を見ていれば付いていく。終わったら、答えの頭へ
  const wasBusy = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: していることと状態が変わったときだけ動かす
  useLayoutEffect(() => {
    const busy = agentStatus === 'working' || agentStatus === 'asking';
    const el = log.current;
    if (el && near.current) {
      if (busy || agentStatus === 'failed') el.scrollTop = el.scrollHeight;
      else if (wasBusy.current) toLatestAnswer();
    }
    wasBusy.current = busy;
  }, [agentLog, agentStatus]);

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
        : { op: 'ask_ai', thread, issue: issueOfAsk, material: reading?.id ?? null, message: quoted, text: body };
    if (!(await store.getState().run(op))) return;
    setText('');
    if (kind === 'ask_ai' && quoted !== null) store.getState().dropAiAbout();
  };
  /** 会話をクリアする（区切る）。元に戻すは前の区切りへ */
  const clear = () => {
    const { clear: op, undo } = clearOps(view, subject);
    void store.getState().act(op, { text: 'AI との会話をクリアしました', about: null, ops: [undo] });
  };
  const pick = (preset: string) => {
    setText(preset);
    area.current?.focus();
  };
  const width = saved ?? aiDefault();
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
        {can && hasCurrentAsk(list) ? (
          <button
            type="button"
            className="btn quiet compact ai-clear"
            title="この会話を区切って、新しく聞く（前の問いと答えは「前の会話」に残り、AI はもう読みません）"
            disabled={pending}
            onClick={clear}
          >
            <Eraser className="ic-s" aria-hidden="true" />
            クリア
          </button>
        ) : null}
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
        <AgentBar view={view} />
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
        {past.length > 0 ? (
          <li className="ai-past">
            <details className="fold">
              <summary>前の会話（{past.length}）</summary>
              <p className="small muted">クリアする前の問いと答えです。AI はもう読みません。</p>
              <ol className="ai-past-log" aria-label="前の会話">
                {past.map((e) =>
                  e.kind === 'ask' ? (
                    <AskPair
                      key={e.ask.id}
                      view={view}
                      ask={e.ask}
                      answers={e.answers}
                      asked={asked}
                      working={false}
                      picked={false}
                      now={now}
                    />
                  ) : null,
                )}
              </ol>
            </details>
          </li>
        ) : null}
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
            <AskPair
              key={e.ask.id}
              view={view}
              ask={e.ask}
              answers={e.answers}
              asked={asked}
              working={working}
              picked={picked}
              now={now}
            />
          ),
        )}
        <AgentLive view={view} />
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
          {quoted ? (
            <fieldset className="ai-quote" aria-label="聞く発言">
              <SaidQuote view={view} message={quoted} />
              <button
                type="button"
                className="icon-btn small-icon"
                aria-label="引用を外す"
                title="引用を外す"
                onClick={() => store.getState().dropAiAbout()}
              >
                <X className="ic-s" aria-hidden="true" />
              </button>
            </fieldset>
          ) : null}
          <div className="ai-box">
            <textarea
              ref={area}
              rows={1}
              aria-label="AI に聞くこと"
              placeholder={`${memoable ? '聞くこと・メモ' : '聞くこと'}を書く${sendHint === '' ? '' : `（${sendHint}）`}`}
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

/**
 * 問い 1 つと、その答え（答え待ちは「AI が作業中」か「AI の番」）。問いの文の ID（「資料にする」の頼み）は題・文の頭に読み替える。
 * asked は問いに出てくる ID（その答えを資料にするよう、もう頼んだか）
 */
function AskPair({
  view,
  ask,
  answers,
  asked,
  working,
  picked,
  now,
}: {
  readonly view: View;
  readonly ask: ViewMessage;
  readonly answers: readonly ViewMessage[];
  readonly asked: ReadonlySet<string>;
  readonly working: boolean;
  /** 画面から動かすエージェントを選んでいる */
  readonly picked: boolean;
  readonly now: Date;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const pending = useRonten((s) => s.pending > 0);
  const keepable = can && !isMaterialAsk(ask) && !ask.cleared;
  return (
    <li className="ai-pair" title={ask.id}>
      <article className="ai-msg" data-side="me" aria-label="あなたの問い">
        <p className="ai-who">あなた{ask.at ? <span className="num">・{formatSaid(ask.at, now)}</span> : null}</p>
        {ask.about ? <SaidQuote view={view} message={ask.about} go /> : null}
        <p className="pre">{titledText(view, ask.text)}</p>
      </article>
      {answers.length > 0 ? (
        answers.map((a) => (
          <article key={a.id} className="ai-msg" data-side="ai" aria-label="AI の答え" title={a.id}>
            <p className="ai-who">
              <Bot className="ic-s" aria-hidden="true" />
              AI
            </p>
            <AiText view={view} text={a.text} />
            {keepable ? (
              <p className="ai-answer-act">
                {asked.has(a.id) ? (
                  <span className="small muted">資料にするよう頼みました</span>
                ) : (
                  <button
                    type="button"
                    className="btn second compact"
                    title="この答えを、AI がまとめた資料にするよう頼む"
                    disabled={pending}
                    onClick={() => void store.getState().run(materialAsk(ask, a))}
                  >
                    <FileText className="ic-s" aria-hidden="true" />
                    資料にする
                  </button>
                )}
              </p>
            ) : null}
          </article>
        ))
      ) : ask.cleared ? (
        <p className="ai-wait small muted">答える前にクリアしました</p>
      ) : (
        <p className="ai-wait small muted" data-working={working ? '' : undefined}>
          {working
            ? 'AI が作業中…'
            : picked
              ? 'まだ答えていません（上の「続けて」で頼めます）'
              : 'AI の番（エージェントが受け取ると答えます）'}
        </p>
      )}
    </li>
  );
}
