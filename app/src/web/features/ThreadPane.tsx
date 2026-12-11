// スレッド（右の列）：頭（経路・label・題・状態・だれとのやり取り（名前・所属・役割・決裁者）・原文を開く・決着の切り替え・論点を移す）、
// メッセージ（発言の下に決定のカード）、入力（AI に聞く｜発言を足す）。読んでいた位置を覚え、初めては末尾から。
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import type { View, ViewDecision, ViewThread } from '../../shared/model';
import { useCanAct, useRontenStore } from '../context';
import { decisionOf, issueOf } from '../names';
import { DecisionCard } from './Decision';
import { Composer, MessageItem } from './Messages';
import { ChannelMark, StateMark, Who } from './parts';

/** 読んでいた位置を「末尾」とみなす余り（px） */
const BOTTOM_SLACK = 24;

export function ThreadPane({
  view,
  thread: t,
  primary,
}: {
  readonly view: View;
  readonly thread: ViewThread;
  /** 「決定にする」を主ボタンにする決定（画面に 1 つ） */
  readonly primary: string | null;
}) {
  const store = useRontenStore();
  const body = useRef<HTMLDivElement>(null);
  const decisions = t.decisions.flatMap((id) => decisionOf(view, id) ?? []);
  const inThread = new Set(t.messages.map((m) => m.id));
  const byMessage = new Map<string, ViewDecision[]>();
  for (const d of decisions) {
    if (d.message !== null && inThread.has(d.message))
      byMessage.set(d.message, [...(byMessage.get(d.message) ?? []), d]);
  }
  // 根拠の発言がこのスレッドに無い決定（人が書いた決定など）は、末尾に
  const loose = decisions.filter((d) => d.message === null || !inThread.has(d.message));

  // 開いたら、読んでいた位置へ（覚えていなければ末尾へ）
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const top = store.getState().scrollOf(t.id);
    el.scrollTop = top ?? el.scrollHeight;
  }, [t.id, store]);

  return (
    <section className="chat" aria-label="スレッド" title={t.id}>
      <header className="chat-head">
        <div className="chat-top">
          <button
            type="button"
            className="icon-btn back"
            aria-label="論点へ戻る"
            title="論点へ戻る"
            onClick={() => store.getState().back()}
          >
            <ArrowLeft className="ic" aria-hidden="true" />
          </button>
          <ChannelMark channel={t.channel} label={t.label} />
          <span className="grow" />
          <StateMark state={t.state} late={t.late} />
          {t.url ? (
            <a className="btn quiet compact" href={t.url} target="_blank" rel="noopener noreferrer">
              原文を開く
              <ExternalLink className="ic-s" aria-hidden="true" />
            </a>
          ) : null}
        </div>
        <h3 className="chat-title">{t.about}</h3>
        {t.with.length > 0 ? (
          <p className="chat-with small">
            <span className="muted">だれとのやり取り</span>
            {t.with.map((p) => (
              <Who key={p} view={view} by={p} detail />
            ))}
          </p>
        ) : null}
        <ThreadTools view={view} thread={t} />
      </header>
      <div
        ref={body}
        className="chat-body"
        onScroll={(e) => {
          const el = e.currentTarget;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK;
          store.getState().setScroll(t.id, atEnd ? null : el.scrollTop);
        }}
      >
        <div className="msgs">
          {t.messages.length === 0 ? <p className="muted small">まだ発言がありません。</p> : null}
          {t.messages.map((m) => (
            <MessageItem key={m.id} view={view} message={m} decisions={byMessage.get(m.id) ?? []} primary={primary} />
          ))}
          {loose.length > 0 ? (
            <section className="loose" aria-label="このスレッドの決定">
              <p className="part-h">このスレッドの決定</p>
              {loose.map((d) => (
                <DecisionCard key={d.id} view={view} decision={d} primary={d.id === primary} />
              ))}
            </section>
          ) : null}
        </div>
      </div>
      <Composer key={t.id} view={view} thread={t.id} issue={t.issue} about={`「${t.about}」`} />
    </section>
  );
}

/** 決着の切り替えと、論点を移す（どちらも元に戻せる） */
function ThreadTools({ view, thread: t }: { readonly view: View; readonly thread: ViewThread }) {
  const store = useRontenStore();
  const can = useCanAct();
  if (!can) return null;
  const from = issueOf(view, t.issue);
  return (
    <div className="chat-tools">
      <button
        type="button"
        className="btn quiet compact"
        aria-pressed={t.settled}
        onClick={() =>
          void store.getState().act(
            { op: 'settle_thread', thread: t.id, settled: !t.settled },
            {
              text: t.settled ? '決着を外しました' : '決着にしました',
              about: t.about,
              ops: [{ op: 'settle_thread', thread: t.id, settled: t.settled }],
            },
          )
        }
      >
        {t.settled ? '決着を外す' : '決着にする'}
      </button>
      <label className="inline-field">
        <span className="small muted">論点</span>
        <select
          value={t.issue ?? ''}
          aria-label="論点を移す"
          onChange={async (e) => {
            const to = view.issues.find((i) => i.id === e.target.value)?.id ?? null;
            const ok = await store.getState().act(
              { op: 'move_thread', thread: t.id, issue: to },
              {
                text: `${to === null ? '未分類' : `「${issueOf(view, to)?.title ?? ''}」`}へ移しました`,
                about: t.about,
                ops: [{ op: 'move_thread', thread: t.id, issue: t.issue }],
              },
            );
            // 移したスレッドを見失わないよう、移した先で開き直す
            if (ok) store.getState().openThread(t.id);
          }}
        >
          <option value="">未分類</option>
          {view.issues.map((i) => (
            <option key={i.id} value={i.id}>
              {i.title}
            </option>
          ))}
        </select>
      </label>
      {from === null ? <span className="small muted">AI が論点に振り分けます</span> : null}
    </div>
  );
}
