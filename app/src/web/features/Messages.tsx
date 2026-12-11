// スレッドのメッセージ：発言（立場の色：あなた・社内・客先・だれか分からない（灰））と、その下の決定のカード・
// AI の解説と答え（点線。Markdown）・送る文の下書き（コピー）・AI への問い・隠した発言（畳む。人が隠したものは「戻す」）。
// 入力は「AI に聞く」と「発言を足す」（だれの発言かを選ぶ）。スレッドの外（論点・全体）の問いと答えも同じ形で描く。
import { ExternalLink, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { IssueId, PersonId, ThreadId } from '../../shared/ids';
import type { View, ViewDecision, ViewMessage, ViewThread } from '../../shared/model';
import { useAiWorking, useCanAct, useRonten, useRontenStore } from '../context';
import { personOf, sideOf, withText } from '../names';
import { formatSaid } from '../when';
import { DecisionCard } from './Decision';
import { AiText, CopyButton, Crumb, Menu, Who } from './parts';

/** 1 件のメッセージ（発言なら、その下に決定のカード） */
export function MessageItem({
  view,
  message: m,
  decisions = [],
  primary = null,
}: {
  readonly view: View;
  readonly message: ViewMessage;
  /** この発言を根拠にした決定 */
  readonly decisions?: readonly ViewDecision[];
  /** 「決定にする」を主ボタンにする決定 */
  readonly primary?: string | null;
}) {
  const now = new Date();
  if (m.hidden) return <HiddenMessage message={m} />;
  if (m.kind === 'draft') return <DraftCard view={view} thread={null} message={m} />;
  if (m.kind === 'note') {
    return (
      <article className="msg" data-side="ai" aria-label={m.replyTo ? 'AI の答え' : 'AI の解説'} title={m.id}>
        <div className="msg-meta">
          <Who view={view} by={null} ai />
          <span className="at">{m.replyTo ? '答え' : '解説'}</span>
        </div>
        <AiText view={view} text={m.text} className="msg-body" />
      </article>
    );
  }
  const person = personOf(view, m.by);
  return (
    <>
      <article
        className="msg"
        data-side={sideOf(person)}
        data-kind={m.kind}
        aria-label={m.kind === 'ask' ? 'AI への問い' : `${person?.name ?? m.name ?? 'だれか分からない人'}の発言`}
        title={m.id}
      >
        <div className="msg-meta">
          <Who view={view} by={m.by} name={m.name} detail />
          {m.at ? <span className="at">{formatSaid(m.at, now)}</span> : null}
          {m.kind === 'ask' ? <span className="at">AI への問い{m.answered ? '' : '（答え待ち）'}</span> : null}
          {m.kind === 'said' && m.author === 'human' ? <span className="at">画面で足した</span> : null}
          {m.url ? (
            <a className="src-link small" href={m.url} target="_blank" rel="noopener noreferrer">
              原文 <ExternalLink className="ic-s" aria-hidden="true" />
            </a>
          ) : null}
          <HideMenu message={m} />
        </div>
        <div className="msg-body pre">{m.text}</div>
        {m.evidence ? (
          <p className="src small">
            出どころ：{m.evidence.path}
            {m.evidence.lines
              ? m.evidence.lines[0] === m.evidence.lines[1]
                ? `（${m.evidence.lines[0]} 行目）`
                : `（${m.evidence.lines[0]}〜${m.evidence.lines[1]} 行目）`
              : ''}
            {m.evidence.outdated ? <span className="warn-text">・資料の今の版にこの文がありません</span> : null}
          </p>
        ) : null}
      </article>
      {decisions.map((d) => (
        <DecisionCard key={d.id} view={view} decision={d} primary={d.id === primary} />
      ))}
    </>
  );
}

/** 発言の「…」：隠す（元に戻せる） */
function HideMenu({ message }: { readonly message: ViewMessage }) {
  const store = useRontenStore();
  const can = useCanAct();
  if (!can) return null;
  return (
    <span className="msg-more">
      <Menu
        label="発言の操作"
        className="icon-btn small-icon"
        button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
        choices={[
          {
            key: 'hide',
            label: '隠す',
            onSelect: () =>
              void store
                .getState()
                .act(
                  { op: 'hide_message', message: message.id },
                  { text: '隠しました', about: message.text, ops: [{ op: 'unhide_message', message: message.id }] },
                ),
          },
        ]}
      />
    </span>
  );
}

/** 隠した発言・AI が取り下げた文：畳んで 1 行。人が隠したものは「戻す」 */
function HiddenMessage({ message: m }: { readonly message: ViewMessage }) {
  const store = useRontenStore();
  const can = useCanAct();
  const withdrawn = m.author === 'ai' && m.reason !== null;
  return (
    <details className="msg-hidden" title={m.id}>
      <summary>{withdrawn ? `AI が取り下げた文（${m.reason}）` : '隠した発言'}</summary>
      <p className="pre small muted">{m.text}</p>
      {can && !withdrawn ? (
        <button
          type="button"
          className="btn quiet compact"
          onClick={() => void store.getState().run({ op: 'unhide_message', message: m.id })}
        >
          戻す
        </button>
      ) : null}
    </details>
  );
}

/** 送る文の下書き：宛先・本文（文字のまま）・コピー。きょうでは頭にパンくず。送ったとみなしたもの（done）は薄く */
export function DraftCard({
  view,
  thread,
  message: m,
  context = false,
}: {
  readonly view: View;
  readonly thread: ViewThread | null;
  readonly message: ViewMessage;
  readonly context?: boolean;
}) {
  const t = thread ?? view.threads.find((x) => x.id === m.thread) ?? null;
  const to = t ? withText(view, t) : '';
  return (
    <article className="msg draft" data-done={m.done ? '' : undefined} aria-label="送る文の下書き" title={m.id}>
      {context ? <Crumb view={view} issue={t?.issue ?? m.issue} thread={t?.id ?? null} /> : null}
      <div className="msg-meta">
        <Who view={view} by={null} ai />
        <span className="at">送る文の下書き{m.done ? '（送り済み）' : ''}</span>
        {to === '' ? null : <span className="at">宛先：{to}</span>}
      </div>
      <div className="msg-body pre">{m.text}</div>
      {m.done ? null : (
        <div className="actions">
          <CopyButton text={m.text} label="コピー" name="下書きをコピー" />
          <span className="small muted">相手の道具に貼って送ると、次の取り込みでこのスレッドに入ります</span>
        </div>
      )}
    </article>
  );
}

/** スレッドの外の問いと答え（論点・全体）。並びは view のまま（古い順） */
export function AskList({ view, asks }: { readonly view: View; readonly asks: readonly ViewMessage[] }) {
  if (asks.length === 0) return null;
  return (
    <div className="msgs">
      {asks.map((m) => (
        <MessageItem key={m.id} view={view} message={m} />
      ))}
    </div>
  );
}

type Mode = 'ask' | 'say';

/**
 * 入力：「AI に聞く」（ask_ai）と「発言を足す」（say。だれの発言か・いつかを選ぶ）。thread が null なら AI に聞くだけ（論点か全体）。
 * 書きかけは、スレッド（論点・全体）ごとに覚える
 */
export function Composer({
  view,
  thread,
  issue,
  about,
}: {
  readonly view: View;
  readonly thread: ThreadId | null;
  readonly issue: IssueId | null;
  /** 何について聞くか（入力の案内） */
  readonly about: string;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const working = useAiWorking(issue);
  const key = thread ?? issue ?? 'all';
  const [mode, setMode] = useState<Mode>('ask');
  const [text, setText] = useState(() => store.getState().draftOf(key));
  const [by, setBy] = useState<PersonId | ''>(view.me ?? '');
  const [at, setAt] = useState('');
  const pending = useRonten((s) => s.pending > 0);
  if (!can) return null;
  const write = (next: string) => {
    setText(next);
    store.getState().setDraft(key, next);
  };
  const ok = text.trim() !== '' && (mode === 'ask' || (thread !== null && by !== ''));
  const send = async () => {
    const body = text.trim();
    const done =
      mode === 'say' && thread !== null && by !== ''
        ? await store.getState().run({ op: 'say', thread, by, text: body, ...(at === '' ? {} : { at }) })
        : await store.getState().run({ op: 'ask_ai', thread, issue, text: body });
    if (done) {
      write('');
      setAt('');
    }
  };
  return (
    <form
      className="composer"
      aria-label="書く"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) void send();
      }}
    >
      <div className="composer-head">
        {thread === null ? (
          <span className="small muted">{about}について AI に聞く</span>
        ) : (
          <>
            <fieldset className="seg" aria-label="何を書くか">
              {(
                [
                  ['ask', 'AI に聞く'],
                  ['say', '発言を足す'],
                ] as const
              ).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>
                  {label}
                </button>
              ))}
            </fieldset>
            {mode === 'say' ? (
              <>
                <label className="inline-field">
                  <span className="small muted">だれの発言</span>
                  <select
                    value={by}
                    onChange={(e) => setBy(view.people.find((p) => p.id === e.target.value)?.id ?? '')}
                  >
                    <option value="">選ぶ</option>
                    {view.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.org === '' ? '' : `（${p.org}）`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-field">
                  <span className="small muted">日付</span>
                  <input type="date" value={at} onChange={(e) => setAt(e.target.value)} />
                </label>
              </>
            ) : null}
          </>
        )}
      </div>
      <div className="composer-box">
        <label className="sr-only" htmlFor={`composer-${key}`}>
          {mode === 'say' ? '発言の本文' : 'AI に聞くこと'}
        </label>
        <textarea
          id={`composer-${key}`}
          value={text}
          placeholder={
            mode === 'say'
              ? '会議・電話で言われたことなど、実際の発言を書きます'
              : working
                ? 'AI が考えています。続けて聞くこともできます'
                : '例：この返事から決まったことは？／山田さんに何を確かめればいい？'
          }
          onChange={(e) => write(e.target.value)}
        />
        <button type="submit" className="btn second" disabled={!ok || pending}>
          {mode === 'say' ? '足す' : '聞く'}
        </button>
      </div>
    </form>
  );
}
