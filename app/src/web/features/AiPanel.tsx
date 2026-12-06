// AI に頼む：ルームの右に常設（狭い幅では下から開くシート。ほかのページではヘッダの「AI に頼む」で開く）。
// 対象は「この論点」か「全体」。質問のカードの「AI に直してもらう」で、対象がその質問（札。× で外す）になる。
// 頼みと答えを、古い順に下へ積む（人の頼みは右、AI の答えは左。答えで変わった論点・質問は札で、押すとそこへ）。
// 答え待ちは「AI の番」（AI が動いているときだけ「AI が作業中」）。入力は 1 本（Enter は改行、Cmd/Ctrl+Enter で送る）。
// 入力は線で囲んだ 1 つの箱：書く欄（書くと伸びる）と、下の縁の道具（左に「メモ」の切り替え＝論点のときだけ、右に送る印）。
// 「メモ」をオンにすると、AI に送らず覚え書き（memo）にする（箱の線が点線になる）。
// 定型の頼み（押すと入力に入る）と「結論の案を頼む」（押すとすぐ頼む）は提案：頼みと答えがまだ無いときは空の文の下に大きめに、
// あるときは箱のすぐ上に 1 行の小さな札で（書きかけの間は定型の頼みを隠す）。
// 画面のサーバーにつながらない間は、送る・定型・結論の案を頼むを押せない形にする。
import { ArrowUp, Bot, NotebookPen, User, X } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HumanOp, View, ViewIssue } from '../../shared/model';
import { aiDoing } from '../aiTurn';
import { useAiWorking, useLive, useRonten, useRontenStore } from '../context';
import { idTitle, issueOfId } from '../idText';
import { AI_DEFAULT, AI_MIN, aiMax, clampAi } from '../layout';
import { formatDay } from '../when';
import { AiText, useRun } from './parts';
import { RichText } from './RichText';

/** 定型の頼み（押すと入力に入る）。対象（この論点・全体）ごとに、同じ場所・同じ形で出す */
const PRESETS = ['この論点の質問を考えて', '資料から聞くことを足して'] as const;
const PRESETS_ALL = ['まだ聞いていないことを教えて', '似た論点や食い違いを探して'] as const;
/** 幅のつまみの ← → の 1 回 */
const STEP = 16;

type Entry =
  | { readonly kind: 'request'; readonly at: string; readonly r: View['requests'][number] }
  | { readonly kind: 'memo'; readonly at: string; readonly id: string; readonly text: string };

export function AiPanel({ view, issue }: { readonly view: View; readonly issue: ViewIssue | null }) {
  const store = useRontenStore();
  const live = useLive();
  const active = useAiWorking(issue?.id ?? null);
  const ai = useRonten((s) => s.ai);
  const { busy, run } = useRun();
  const all = issue === null || ai.all;
  const item = all || !ai.item ? null : (issue?.items.find((i) => i.id === ai.item)?.id ?? null);
  const key = all ? 'all' : (issue?.id ?? 'all');
  const [text, setTextState] = useState(() => store.getState().draftOf(key));
  const [memo, setMemo] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const saved = useRonten((s) => s.side.ai);
  // ドラッグ中の幅（離したときに覚える）
  const [dragging, setDragging] = useState<number | null>(null);
  const set = dragging ?? saved;
  const panel = useRef<HTMLElement>(null);
  // 全体の欄（シート）を開いている間、ページの列を左へ寄せる量も同じ幅に：上の要素（shell）にも --ai-w を置く（ドラッグ中も）
  useLayoutEffect(() => {
    const host = panel.current?.parentElement;
    if (!host) return;
    if (set === null) host.style.removeProperty('--ai-w');
    else host.style.setProperty('--ai-w', `${set}px`);
    return () => {
      host.style.removeProperty('--ai-w');
    };
  }, [set]);

  // 対象（論点・全体）が変わったら、その書きかけに替える
  // biome-ignore lint/correctness/useExhaustiveDependencies: 鍵が変わったときだけ読み直す
  useEffect(() => setTextState(store.getState().draftOf(key)), [key]);
  // 「AI に直してもらう」・ヘッダの「AI に頼む」：入力へ
  useEffect(() => {
    if (ai.focus > 0) area.current?.focus();
  }, [ai.focus]);
  // シートのとき：Esc で閉じる
  useEffect(() => {
    if (!ai.open) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') store.getState().closeAi();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [ai.open, store]);

  const entries: Entry[] = [
    ...view.requests
      .filter((r) => (all ? r.issue === null : r.issue === issue?.id))
      .map((r): Entry => ({ kind: 'request', at: r.at, r })),
    ...(all || !issue ? [] : issue.memos.map((m): Entry => ({ kind: 'memo', at: m.at, id: m.id, text: m.text }))),
  ].sort((a, b) => a.at.localeCompare(b.at));

  // 新しい頼み・シートを開いたときは、いちばん下（新しいもの）を見せる
  // biome-ignore lint/correctness/useExhaustiveDependencies: 数が変わったとき・開いたときだけ動かす
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
    near.current = true;
    setFresh(false);
  }, [entries.length, ai.open]);
  // AI の答えが来たとき（頼みの数は変わらない）：下の方を見ていたら、その答えの頭へ動かす（長い答えも頭から読める）。
  // 上の古いやり取りを読んでいる間は動かさず、「新しい答え」を出す（押すとその答えへ）
  const answered = entries.filter((e) => e.kind === 'request' && e.r.answer).length;
  const near = useRef(true);
  const seenAnswers = useRef(answered);
  const [fresh, setFresh] = useState(false);
  const toLatestAnswer = () => {
    const el = list.current;
    const answers = el?.querySelectorAll<HTMLElement>('.ai-msg[data-side="ai"]');
    const last = answers?.[answers.length - 1];
    if (!el || !last) return;
    el.scrollTop += last.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    setFresh(false);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 答えの数が増えたときだけ動かす
  useEffect(() => {
    if (answered <= seenAnswers.current) {
      seenAnswers.current = answered;
      return;
    }
    seenAnswers.current = answered;
    if (near.current) toLatestAnswer();
    else setFresh(true);
  }, [answered]);
  const onLogScroll = () => {
    const el = list.current;
    if (!el) return;
    near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (near.current) setFresh(false);
  };

  const setText = (next: string) => {
    setTextState(next);
    store.getState().setDraft(key, next);
  };
  const asMemo = memo && !all;
  const presets = all ? PRESETS_ALL : PRESETS;
  const conclusion = all || !issue ? null : issue;
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    const op: HumanOp =
      asMemo && issue
        ? { op: 'memo', issue: issue.id, text: body }
        : { op: 'ask_ai', issue: all ? null : (issue?.id ?? null), item, text: body };
    if (await run(op)) setText('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void send();
    }
  };
  /** 定型の頼み：入力に入れて、続きを書けるように欄へ */
  const pick = (p: string) => {
    setText(p);
    area.current?.focus();
  };
  /** 答えで変わった論点・質問へ（この論点の質問ならスレッドを開く） */
  const jump = (id: string) => {
    const at = issueOfId(view, id);
    if (at) store.getState().openIssue(at.issue, at.item);
  };

  return (
    <aside
      ref={panel}
      className="ai-panel"
      aria-label="AI に頼む"
      data-open={ai.open ? '' : undefined}
      data-docked={issue ? '' : undefined}
      style={set !== null ? ({ '--ai-w': `${set}px` } as CSSProperties) : undefined}
    >
      {/* 幅のつまみ：ルームの右に常設のときも、ほかのページで開いたシートのときも同じ（狭い幅の下からのシートでは CSS で隠す） */}
      <AiHandle width={set ?? AI_DEFAULT} onDrag={setDragging} />
      <div className="ai-top">
        <div className="ai-head">
          <h3 className="ai-title">
            <Bot className="ic-s" aria-hidden="true" />
            AI に頼む
          </h3>
          {issue ? (
            <label className="pick">
              <span className="sr-only">頼む対象</span>
              <select
                aria-label="頼む対象"
                value={all ? 'all' : 'issue'}
                onChange={(e) => store.getState().openAi({ all: e.target.value === 'all' })}
              >
                <option value="issue">この論点</option>
                <option value="all">全体</option>
              </select>
            </label>
          ) : (
            // ルームの外では対象は全体だけ：選ぶ欄と同じ位置・同じ大きさで、選べない札として出す
            <span className="ai-scope">全体</span>
          )}
          <button
            type="button"
            className="icon-btn ai-close"
            aria-label="AI に頼む欄を閉じる"
            title="閉じる"
            onClick={() => store.getState().closeAi()}
          >
            <X className="ic-s" aria-hidden="true" />
          </button>
        </div>
        {item ? (
          <p className="ai-target">
            <span className="tag">
              {idTitle(view, item) ?? item}
              <button
                type="button"
                className="tag-x"
                aria-label={`対象 ${item} を外す`}
                onClick={() => store.getState().openAi({ all: false })}
              >
                <X className="ic-s" aria-hidden="true" />
              </button>
            </span>
            <span className="small muted">の質問について頼む</span>
          </p>
        ) : null}
      </div>
      <ol ref={list} className="ai-log" aria-label="頼みと答え" onScroll={onLogScroll}>
        {entries.length === 0 ? (
          <li className="small muted ai-empty">
            {all ? '案件の全体について、AI に頼めます。' : 'この論点について、AI に頼めます。'}
            答えはここに出ます。
            {live ? (
              <div className="ai-suggest">
                {presets.map((p) => (
                  <button key={p} type="button" className="ai-chip" disabled={busy} onClick={() => pick(p)}>
                    {p}
                  </button>
                ))}
                {conclusion ? <ConclusionAsk issue={conclusion} /> : null}
              </div>
            ) : null}
          </li>
        ) : null}
        {entries.map((e) =>
          e.kind === 'memo' ? (
            <li key={e.id} className="ai-msg" data-side="me" data-memo="" aria-label={`メモ ${e.id}`}>
              <p className="ai-who">
                <User className="ic-s" aria-hidden="true" />
                メモ・<span className="num">{formatDay(e.at)}</span>
              </p>
              <RichText text={e.text} />
            </li>
          ) : (
            <li key={e.r.id} className="ai-pair" aria-label={`頼み ${e.r.id}`}>
              <div className="ai-msg" data-side="me">
                <p className="ai-who">
                  <User className="ic-s" aria-hidden="true" />
                  あなた・<span className="num">{formatDay(e.r.at)}</span>
                  {e.r.item ? <span className="tag">{idTitle(view, e.r.item) ?? e.r.item}</span> : null}
                </p>
                <p className="pre">{e.r.text}</p>
              </div>
              {e.r.answer ? (
                <div className="ai-msg" data-side="ai">
                  <p className="ai-who">
                    <Bot className="ic-s" aria-hidden="true" />
                    AI・<span className="num">{formatDay(e.r.answer.at)}</span>
                  </p>
                  <AiText view={view} text={e.r.answer.text} />
                  {e.r.answer.changed.length > 0 ? (
                    <p className="ai-changed">
                      <span className="small muted">変えたもの：</span>
                      {e.r.answer.changed.map((id) => (
                        <button key={id} type="button" className="thread-tag" onClick={() => jump(id)}>
                          {idTitle(view, id) ?? id}
                        </button>
                      ))}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="small muted ai-wait">{aiDoing(active, 'AI が作業中', '依頼に応える')}</p>
              )}
            </li>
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
      {live ? (
        <form
          className="ai-form"
          aria-label="AI に頼む"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {entries.length > 0 && (!text.trim() || conclusion) ? (
            // 札の行：書きかけの間は定型の頼みを隠す（結論の案を頼むは、すぐ頼むので残す）
            <div className="ai-chips">
              {text.trim()
                ? null
                : presets.map((p) => (
                    <button key={p} type="button" className="ai-chip" disabled={busy} onClick={() => pick(p)}>
                      {p}
                    </button>
                  ))}
              {conclusion ? <ConclusionAsk issue={conclusion} /> : null}
            </div>
          ) : null}
          <div className="ai-box" data-memo={asMemo ? '' : undefined}>
            <textarea
              ref={area}
              rows={1}
              aria-label={asMemo ? 'メモ' : 'AI に頼むこと'}
              placeholder={asMemo ? `メモを書く${sendKeyHint('残す')}` : `頼むことを書く${sendKeyHint('送る')}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <div className="ai-tools">
              {all ? null : (
                <button
                  type="button"
                  className="ai-memo"
                  aria-pressed={memo}
                  aria-label="メモとして残す"
                  title="オンにすると、AI に送らずメモにする"
                  onClick={() => setMemo(!memo)}
                >
                  <NotebookPen className="ic-s" aria-hidden="true" />
                  メモ
                </button>
              )}
              <button
                type="submit"
                className="ai-send"
                aria-label={asMemo ? 'メモする' : '頼む'}
                title={asMemo ? 'メモする' : '頼む'}
                disabled={busy || !text.trim()}
                aria-busy={busy}
              >
                <ArrowUp className="ic-s" aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </aside>
  );
}

/** 送るキーの案内（Mac は ⌘Enter・ほかは Ctrl+Enter。キーボードの無い指の画面では出さない） */
function sendKeyHint(verb: '送る' | '残す'): string {
  if (window.matchMedia('(pointer: coarse)').matches) return '';
  return /Mac|iPhone|iPad/.test(navigator.userAgent) ? `（⌘Enter で${verb}）` : `（Ctrl+Enter で${verb}）`;
}

/** 提案「結論の案を頼む」（`request_conclusion`。案が出ている・確定・頼んだあとは出さない）。押すとすぐ頼むので、入力に入るだけの定型の頼みと同じ札に送る印をつける */
function ConclusionAsk({ issue }: { readonly issue: ViewIssue }) {
  const { busy, run } = useRun();
  const c = issue.conclusion;
  if (c && c.state !== 'rejected') return null;
  if (issue.wantConclusion)
    return <span className="small muted ai-asked">結論の案を頼みました（{formatDay(issue.wantConclusion)}）</span>;
  return (
    <button
      type="button"
      className="ai-chip"
      data-now=""
      title="押すとすぐ頼む"
      disabled={busy}
      aria-busy={busy}
      onClick={() => void run({ op: 'request_conclusion', issue: issue.id })}
    >
      結論の案を頼む
      <ArrowUp className="ic-s" aria-hidden="true" />
    </button>
  );
}

/** 左の縁の幅のつまみ（左へ引くと広がる。ルームの右に常設のときも、開いたシートのときも。狭い幅の下からのシートでは CSS で隠す）。最大は、欄の入れ物（ルームか画面）の幅から決める */
function AiHandle({ width, onDrag }: { readonly width: number; readonly onDrag: (width: number | null) => void }) {
  const store = useRontenStore();
  const ref = useRef<HTMLDivElement>(null);
  // ドラッグを始めたときの指の位置と幅
  const start = useRef<{ readonly x: number; readonly width: number } | null>(null);
  // ルームの幅（測れなければ画面の幅）。変わったら最大を測り直す
  const room = () => ref.current?.parentElement?.parentElement?.clientWidth || window.innerWidth;
  const [max, setMax] = useState(() => aiMax(window.innerWidth));
  useEffect(() => {
    const el = ref.current?.parentElement?.parentElement;
    setMax(aiMax(el?.clientWidth || window.innerWidth));
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setMax(aiMax(el.clientWidth || window.innerWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const commit = (next: number | null) => store.getState().setAiWidth(next === null ? null : clampAi(next, room()));
  return (
    // biome-ignore lint/a11y/useSemanticElements: 動かせるつまみ（フォーカスと値を持つ区切り）。hr はフォーカスを受けない
    <div
      ref={ref}
      role="separator"
      className="side-handle ai-handle"
      tabIndex={0}
      aria-label="AI に頼む欄の幅"
      aria-orientation="vertical"
      aria-valuenow={Math.min(width, max)}
      aria-valuemin={AI_MIN}
      aria-valuemax={max}
      title="ドラッグで幅を変える（ダブルクリックで元の幅）"
      onKeyDown={(e) => {
        const next =
          e.key === 'ArrowLeft'
            ? width + STEP
            : e.key === 'ArrowRight'
              ? width - STEP
              : e.key === 'Home'
                ? AI_MIN
                : e.key === 'End'
                  ? max
                  : null;
        if (next === null) return;
        e.preventDefault();
        commit(next);
      }}
      onDoubleClick={() => commit(null)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        if (start.current) onDrag(clampAi(start.current.width - (e.clientX - start.current.x), room()));
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const moved = e.clientX - start.current.x;
        const from = start.current.width;
        start.current = null;
        onDrag(null);
        // 押しただけ（動かしていない）なら覚えない
        if (moved !== 0) commit(from - moved);
      }}
      onPointerCancel={() => {
        start.current = null;
        onDrag(null);
      }}
    />
  );
}
