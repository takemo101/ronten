// メモの欄（host の論点の画面）：AI に聞く欄の代わりに、同じ場所・同じ決まりで置く（4 列の広い幅では右に常設・幅のつまみ・畳める。
// それより狭い幅では論点の列の頭の「メモ」で開くシート。開く・畳む・幅は AI に聞く欄と同じ store の状態と CSS の 1 か所）。
// 対象は「このスレッド｜この論点」（開いていないものは選べない）。その対象のメモだけを古い順に出し（AI の問いと答えは出さない）、
// 下の入力で memo を送る（Cmd/Ctrl+Enter でも）。欄はメモの色（付箋の色）で、AI の色・印は使わない。
// 枠と中の部品は AI に聞く欄と同じ形（ai- の部品）を使い、色だけを memo-panel で替える（app.css）。
import { ArrowUp, NotebookPen, PanelRightClose, X } from 'lucide-react';
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HumanOp, View, ViewIssue, ViewThread } from '../../shared/model';
import { aiSubject, exchanges } from '../aiConversation';
import { useCanAct, useRonten, useRontenStore } from '../context';
import { enterKeyHint } from '../keyHint';
import { aiDefault, clampAi } from '../layout';
import { formatSaid } from '../when';
import { Handle } from './Handle';

const SCOPE_LABELS = { thread: 'このスレッド', issue: 'この論点' } as const;

export function MemoPanel({
  view,
  thread,
  issue,
}: {
  readonly view: View;
  /** 開いているスレッド・論点 */
  readonly thread: ViewThread | null;
  readonly issue: ViewIssue | null;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const open = useRonten((s) => s.aiOpen);
  const chosen = useRonten((s) => s.aiScope);
  const focus = useRonten((s) => s.aiFocus);
  const saved = useRonten((s) => s.side.ai);
  const pending = useRonten((s) => s.pending > 0);
  const sendHint = enterKeyHint('残す');
  const subject = aiSubject(chosen, { thread, issue, material: null });
  // メモはスレッドか論点にだけ付く（全体は選べない）
  const scopes = subject.scopes.filter((s) => s === 'thread' || s === 'issue');
  const target = subject.memoable ? subject : null;
  const key = `memo:${target?.thread?.id ?? target?.issue?.id ?? ''}`;
  const memos = target ? exchanges(view, target).flatMap((e) => (e.kind === 'memo' ? [e.memo] : [])) : [];
  const [text, setTextState] = useState(() => store.getState().draftOf(key));
  const area = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLOListElement>(null);

  // 対象が変わったら、その書きかけに替える
  // biome-ignore lint/correctness/useExhaustiveDependencies: 鍵が変わったときだけ読み直す
  useEffect(() => setTextState(store.getState().draftOf(key)), [key]);
  // 「メモ」で開いた：入力へ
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
  // 対象を替えた・メモが増えた・開いたときは、いちばん下（新しいもの）を見せる
  // biome-ignore lint/correctness/useExhaustiveDependencies: 対象・メモの数・開いたときだけ動かす
  useLayoutEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [key, memos.length, open]);

  const setText = (next: string) => {
    setTextState(next);
    store.getState().setDraft(key, next);
  };
  const send = async () => {
    const body = text.trim();
    if (!body || pending || !target) return;
    const op: HumanOp = { op: 'memo', thread: target.thread?.id ?? null, issue: target.issueOfAsk, text: body };
    if (await store.getState().run(op)) setText('');
  };
  const width = saved ?? aiDefault();
  const now = new Date();

  return (
    <aside
      className="memo-panel"
      aria-label="メモ"
      data-docked=""
      data-open={open ? '' : undefined}
      style={saved === null ? undefined : ({ '--ai-w': `${saved}px` } as CSSProperties)}
    >
      <Handle
        label="メモの欄の幅"
        grow="left"
        width={() => width}
        set={(w, room) => store.getState().setAiWidth(w === null ? null : clampAi(w, room))}
        className="ai-handle"
      />
      <div className="ai-head">
        <h2 className="ai-title">
          <span className="ai-title-mark" aria-hidden="true">
            <NotebookPen className="ic-s" />
          </span>
          メモ
        </h2>
        <span className="grow" />
        <button
          type="button"
          className="icon-btn ai-fold"
          aria-label="メモの欄を畳む"
          title="メモの欄を畳む"
          onClick={() => store.getState().foldAi()}
        >
          <PanelRightClose className="ic-s" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-btn ai-close"
          aria-label="メモの欄を閉じる"
          title="閉じる"
          onClick={() => store.getState().closeAi()}
        >
          <X className="ic-s" aria-hidden="true" />
        </button>
      </div>
      <div className="ai-target">
        {scopes.length > 1 ? (
          <fieldset className="seg ai-scope" aria-label="メモの対象">
            {scopes.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={subject.scope === s}
                onClick={() => store.getState().setAiScope(s)}
              >
                {SCOPE_LABELS[s]}
              </button>
            ))}
          </fieldset>
        ) : null}
        <p className="ai-about small muted">
          {target?.thread
            ? `「${target.thread.about}」のメモ`
            : target?.issue
              ? `「${target.issue.title}」のメモ`
              : '論点かスレッドを開くと、メモを残せます'}
        </p>
      </div>
      <ol ref={log} className="ai-log" aria-label="メモの一覧">
        {target && memos.length === 0 ? (
          <li className="ai-empty">
            <span className="ai-empty-mark" aria-hidden="true">
              <NotebookPen className="ic" />
            </span>
            <p className="ai-empty-title">{target.thread ? SCOPE_LABELS.thread : SCOPE_LABELS.issue}のメモ</p>
            <p className="small muted">
              自分たちの覚え書きです。相手には送られません。手元で取り込むと AI も読みます。
            </p>
          </li>
        ) : null}
        {memos.map((m) => (
          <li key={m.id} className="ai-pair">
            <article className="ai-msg" data-side="memo" aria-label="メモ">
              <p className="ai-who">
                <span className="memo-tag">メモ</span>
                {m.at ? <span className="num">{formatSaid(m.at, now)}</span> : null}
              </p>
              <p className="pre">{m.text}</p>
            </article>
          </li>
        ))}
      </ol>
      {can && target ? (
        <form
          className="ai-form"
          aria-label="メモを残す"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div className="ai-box">
            <textarea
              ref={area}
              rows={1}
              aria-label="メモに書くこと"
              placeholder={`メモを書く${sendHint === '' ? '' : `（${sendHint}）`}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button
              type="submit"
              className="ai-send"
              aria-label="メモを残す"
              title="メモを残す"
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
