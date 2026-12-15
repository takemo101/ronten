// AI の状態の印（ヘッダの右、1 か所だけ。live だけ）。状態が変わっても幅も画面の縦も変えない（帯を出さない）。
//   考え中（届けている・考えている）：回る印＋「考え中」／応答なし（渡してから 2 分応答が無い）：白抜きの点＋「応答なし」／
//   待機中：点＋「AI 待機中」／未接続：白抜きの点＋「AI 未接続」（伝えることがあれば「AI に伝えること n」。狭い幅は「伝える n」）／
//   画面のサーバーにつながらない：「画面のサーバー停止」（エージェントに『論点ボードを開いて』）。
// 押すと、ページを押し下げない重ね表示に、印と同じ語の題・今の状態の説明・伝えることの件数と中身・『続けて』のコピー・
// 答えを待っている問いを出す。状態の変化は aria-live で読み上げる。
import { useRef, useState } from 'react';
import { isOpenAsk } from '../../shared/conversation';
import { clip } from '../../shared/labels';
import type { View } from '../../shared/model';
import { SAY_CONTINUE, SAY_OPEN } from '../aiTurn';
import { useRonten, useRontenStore } from '../context';
import { allMessages } from '../names';
import { PlainText } from './AiText';
import { CopyButton } from './Copy';
import { useDismiss } from './Menu';

type AiKind = 'busy' | 'quiet' | 'waiting' | 'off' | 'down';

const SHORT: Readonly<Record<AiKind, string>> = {
  busy: '考え中',
  quiet: '応答なし',
  waiting: 'AI 待機中',
  off: 'AI 未接続',
  down: '画面のサーバー停止',
};

/** 今の状態と、その全文（読み上げ・title・重ね表示の 1 行目） */
function aiState(
  view: View,
  thinking: { readonly stalled: boolean } | null,
  offline: boolean,
): { readonly kind: AiKind; readonly text: string } {
  if (offline) return { kind: 'down', text: '画面のサーバーにつながりません（止まっています）' };
  if (view.inbox.count > 0 && view.ai.live) return { kind: 'busy', text: '決めたことを AI に届けています' };
  if (thinking?.stalled) {
    return { kind: 'quiet', text: `AI から応答がありません。エージェントに『${SAY_CONTINUE}』と言ってください` };
  }
  if (thinking) return { kind: 'busy', text: 'AI が考えています' };
  if (view.ai.live) return { kind: 'waiting', text: 'AI は画面を待っています。決めると、すぐ AI が続けます' };
  return { kind: 'off', text: 'AI は画面を待っていません' };
}

export function AiStatus({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const thinking = useRonten((s) => s.thinking);
  const offline = useRonten((s) => s.offline);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { kind, text } = aiState(view, thinking, offline);
  const { count, changes } = view.inbox;
  const asks = allMessages(view).filter(isOpenAsk);
  // 止まっている（未接続・応答なし）ときは、伝えることの数と『続けて』を出す
  const stopped = kind === 'off' || kind === 'quiet';
  const name = `${text}${count > 0 && stopped ? `（AI に伝えること ${count} 件）` : ''}`;

  // 外を押す・Esc で閉じる
  useDismiss(wrap, open, setOpen);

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
        {count > 0 && stopped ? (
          <span className="ai-count-wrap" aria-hidden="true">
            {/* 狭い幅は「伝える n」（ai-count-long を隠す） */}
            <span className="ai-count-label">
              <span className="ai-count-long">AI に</span>伝える<span className="ai-count-long">こと</span>
            </span>
            <span className="ai-count num">{count}</span>
          </span>
        ) : null}
      </button>
      <span className="sr-only" aria-live="polite">
        {text}
      </span>
      {open ? (
        <section className="ai-pop" aria-label="AI の状態">
          <p className="ai-pop-head">{SHORT[kind]}</p>
          <p>{text}</p>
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
          {kind === 'quiet' && count === 0 ? (
            <CopyButton text={SAY_CONTINUE} label={`『${SAY_CONTINUE}』をコピー`} className="btn second compact" />
          ) : null}
          {stopped && asks.length > 0 ? (
            <>
              <p>AI の答えを待っている問い：</p>
              <ul className="change-list">
                {asks.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      className="jump"
                      title={m.id}
                      onClick={() => {
                        setOpen(false);
                        const s = store.getState();
                        const thread = view.threads.find((t) => t.id === m.thread);
                        const issue = view.issues.find((i) => i.id === m.issue);
                        // 問いの場所を開き、AI に聞く欄をその対象で
                        if (thread) s.openThread(thread.id);
                        else if (issue) s.openIssue(issue.id);
                        s.openAi(thread ? 'thread' : issue ? 'issue' : 'all');
                      }}
                    >
                      {clip(m.text, 40)}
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
