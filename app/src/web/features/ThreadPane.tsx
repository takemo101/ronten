// スレッド（論点の画面の右の列。残りの幅をすべて使う）：頭（← ・経路・題・状態・原文を開く・だれとのやり取り（名前・所属・役割・
// 決裁者）・決着の切り替え・論点を移す・「…」（スレッドを直す・削除））、やり取り（チャット。Messages.tsx）、ログの最後に「＋ 発言を記録」（常設の入力は置かない）。
// 開いたら最新へ送り、新しい発言が来たら、下の方を見ていれば最新へ送る。資料の読む画面から発言を開いたら、その発言へ送る。
import { ArrowLeft, ExternalLink, MoreHorizontal } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { View, ViewThread } from '../../shared/model';
import { chatMessages, threadDecisions } from '../chat';
import { useCanAct, useRonten, useRontenStore } from '../context';
import { issueOf } from '../names';
import { DecisionCard } from './Decision';
import { useLinkChoice } from './LinkCopy';
import { ChannelMark, StateMark, Who } from './Marks';
import { Menu } from './Menu';
import { ChatLog, SayRecord } from './Messages';
import { ThreadDialog } from './ThreadDialog';

/** 下の方を見ているとみなす余り（px） */
const BOTTOM_SLACK = 80;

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
  const can = useCanAct();
  const [editing, setEditing] = useState(false);
  const link = useLinkChoice(t);
  const focus = useRonten((s) => s.focus);
  const body = useRef<HTMLDivElement>(null);
  const near = useRef(true);
  // 根拠の発言がこのスレッドに無い決定（人が書いた決定など）は、末尾に
  const { byMessage, loose } = threadDecisions(view, t);
  const count = chatMessages(t).length;

  // 開いたら最新へ（スレッドごとに描き直すので、初めは下にいる）。新しい発言が来たら、下の方を見ていれば最新へ
  // biome-ignore lint/correctness/useExhaustiveDependencies: 発言の数が変わったときだけ動かす
  useLayoutEffect(() => {
    const el = body.current;
    if (el && near.current) el.scrollTop = el.scrollHeight;
  }, [count]);
  // 目立たせる発言（文の中のリンク・URL・資料の「もとにしたもの」などから開いた）があれば、その発言へ
  useLayoutEffect(() => {
    const item = focus === null ? null : body.current?.querySelector(`[data-message="${focus}"]`);
    if (!item) return;
    near.current = false;
    item.scrollIntoView({ block: 'center' });
  }, [focus]);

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
          <StateMark state={t.state} late={t.late} />
          <span className="grow" />
          {t.url ? (
            <a className="btn quiet compact" href={t.url} target="_blank" rel="noopener noreferrer">
              原文を開く
              <ExternalLink className="ic-s" aria-hidden="true" />
            </a>
          ) : null}
          {can ? (
            <Menu
              label="スレッドの操作"
              className="icon-btn small-icon"
              button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
              choices={[
                ...link,
                { key: 'edit', label: 'スレッドを直す', onSelect: () => setEditing(true) },
                {
                  key: 'delete',
                  label: '削除',
                  onSelect: async () => {
                    const sure = await store.getState().ask({
                      title: 'スレッドを削除しますか？',
                      lines: [
                        `「${t.about}」と、その中の発言を削除します。決定の根拠だった発言があれば、その決定は点検に出ます。`,
                        '「削除したもの」から戻せます。',
                      ],
                      ok: '削除する',
                      danger: true,
                    });
                    if (!sure.ok) return;
                    void store.getState().act(
                      { op: 'delete_thread', thread: t.id, reason: null },
                      {
                        text: 'スレッドを削除しました',
                        about: t.about,
                        ops: [{ op: 'restore_thread', thread: t.id }],
                      },
                    );
                  },
                },
              ]}
            />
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
          near.current = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK;
        }}
      >
        <div className="chat-log">
          <ChatLog view={view} thread={t} byMessage={byMessage} primary={primary} />
          {loose.length > 0 ? (
            <section className="loose" aria-label="このスレッドの決定">
              <p className="part-h">このスレッドの決定</p>
              {loose.map((d) => (
                <DecisionCard key={d.id} view={view} decision={d} primary={d.id === primary} />
              ))}
            </section>
          ) : null}
          <SayRecord key={t.id} view={view} thread={t.id} />
        </div>
      </div>
      {editing ? <ThreadDialog view={view} thread={t} onClose={() => setEditing(false)} /> : null}
    </section>
  );
}

/** 決着の切り替えと、論点を移す（どちらも元に戻せる） */
function ThreadTools({ view, thread: t }: { readonly view: View; readonly thread: ViewThread }) {
  const store = useRontenStore();
  if (!useCanAct()) return null;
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
