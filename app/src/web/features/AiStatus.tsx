// AI の状態の印（ヘッダの右、1 か所だけ。live だけ）。状態が変わっても幅も画面の縦も変えない（帯を出さない）。
//   考え中（届けている・考えている）：回る印＋「考え中」／待機中：点＋「AI 待機中」／未接続：白抜きの点＋「AI 未接続」（伝えることがあれば「伝えること n」）／
//   画面のサーバーにつながらない：「画面のサーバー停止」（エージェントに『論点ボードを開いて』）。
// 押すと、ページを押し下げない重ね表示に、伝えることの件数と中身・『続けて』のコピーを出す。状態の変化は aria-live で読み上げる。
import { useEffect, useRef, useState } from 'react';
import type { View } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { SAY_CONTINUE, SAY_OPEN } from '../derive';
import { CopyButton, PlainText } from './parts';

type AiKind = 'busy' | 'waiting' | 'off' | 'down';

const SHORT: Readonly<Record<AiKind, string>> = {
  busy: '考え中',
  waiting: 'AI 待機中',
  off: 'AI 未接続',
  down: '画面のサーバー停止',
};

/** 今の状態と、その全文（読み上げ・title・重ね表示の 1 行目） */
function aiState(view: View, thinking: boolean, offline: boolean): { readonly kind: AiKind; readonly text: string } {
  if (offline) return { kind: 'down', text: '画面のサーバーにつながりません（止まっています）' };
  if (view.inbox.count > 0 && view.ai.live) return { kind: 'busy', text: '決めたことを AI に届けています' };
  if (thinking) return { kind: 'busy', text: 'AI が考えています' };
  if (view.ai.live) return { kind: 'waiting', text: 'AI は画面を待っています。決めると、すぐ AI が続けます' };
  return { kind: 'off', text: 'AI は画面を待っていません' };
}

export function AiStatus({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const thinking = useRonten((s) => s.thinking !== null);
  const offline = useRonten((s) => s.offline);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { kind, text } = aiState(view, thinking, offline);
  const { count, changes } = view.inbox;
  const name = `${text}${count > 0 && kind === 'off' ? `（AI に伝えること ${count} 件）` : ''}`;

  // 外を押す・Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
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
  }, [open]);

  return (
    <div ref={wrap} className="ai-wrap">
      <button
        type="button"
        className="ai-state"
        data-kind={kind}
        aria-label={name}
        title={name}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="ai-mark" aria-hidden="true" />
        <span className="ai-label">{SHORT[kind]}</span>
        {count > 0 && kind === 'off' ? (
          <span className="ai-count-wrap" aria-hidden="true">
            <span className="ai-count-label">伝えること</span>
            <span className="ai-count num">{count}</span>
          </span>
        ) : null}
      </button>
      <span className="sr-only" aria-live="polite">
        {text}
      </span>
      {open ? (
        <section className="ai-pop" aria-label="AI の状態">
          <p className="ai-pop-head">{text}</p>
          {kind === 'down' ? (
            <>
              <p>エージェントに『{SAY_OPEN}』と言うと、画面のサーバーが動き、ここに戻ります。</p>
              <CopyButton text={SAY_OPEN} label={`『${SAY_OPEN}』をコピー`} className="btn second compact" />
            </>
          ) : null}
          {count > 0 ? (
            <>
              <p>
                AI に伝えることが <b className="num">{count}</b> 件あります。
                {view.ai.live
                  ? '少し待つと AI が受け取ります。'
                  : `エージェントに『${SAY_CONTINUE}』と言ってください。`}
              </p>
              {view.ai.live ? null : (
                <CopyButton text={SAY_CONTINUE} label={`『${SAY_CONTINUE}』をコピー`} className="btn second compact" />
              )}
              <details className="fold">
                <summary>中身</summary>
                <ul className="change-list">
                  {changes.map((c, i) => (
                    // 変更の文は、同じ文が並ぶことがある：並びの位置で区別する
                    // biome-ignore lint/suspicious/noArrayIndexKey: 並びは AI が受け取るまで変わらない
                    <li key={i}>
                      <PlainText view={view} text={c} />
                    </li>
                  ))}
                </ul>
              </details>
            </>
          ) : null}
          {kind === 'off' && view.issues.some((i) => i.turn === 'ai') ? (
            <>
              <p>AI の番の論点（止まっています）：</p>
              <ul className="change-list">
                {view.issues
                  .filter((i) => i.turn === 'ai')
                  .map((i) => (
                    <li key={i.id}>
                      <button
                        type="button"
                        className="jump"
                        onClick={() => {
                          setOpen(false);
                          store.getState().openIssue(i.id);
                        }}
                      >
                        「{i.title}」の{i.next}
                      </button>
                    </li>
                  ))}
              </ul>
            </>
          ) : null}
          {kind === 'off' ? (
            <p className="small muted">
              エージェントに『{SAY_CONTINUE}』と言うと、たまったことを受け取って進めます。『画面で続けよう』と言うと、AI
              が画面を待ち、決めるたびにすぐ続けます。
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
