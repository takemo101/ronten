// ヘッダ：案件名・画面（いま・論点・決まったこと）・AI に頼む（どのページでも。対象は全体）・AI の状態の印・使い方・色のモード・
// ベル（AI のメッセージと最近の変化）。ダイアログは body の直下に描く（parts の Dialog）。1023px 以下は 2 段（上に案件名と道具、下に画面の切り替え）。
import { Bell, Bot, ChevronRight, CircleQuestionMark, Eye, SunMoon } from 'lucide-react';
import { useState } from 'react';
import { clip } from '../../shared/labels';
import { plainOf } from '../../shared/markdown';
import type { Message, View } from '../../shared/model';
import { useLive, useRonten, useRontenStore } from '../context';
import type { Page } from '../store';
import { THEME_LABELS, THEMES } from '../theme';
import { formatAt, formatWhen } from '../when';
import { AiStatus } from './AiStatus';
import { HelpDialog } from './Help';
import { AiText, Dialog, Menu, PlainText } from './parts';

const PAGES: readonly { readonly page: Page; readonly label: string }[] = [
  { page: 'home', label: 'いま' },
  { page: 'issues', label: '論点' },
  { page: 'knowledge', label: '決まったこと' },
];

export function Header({ view }: { readonly view: View }) {
  const live = useLive();
  const store = useRontenStore();
  const page = useRonten((s) => s.page);
  return (
    <header className="hd">
      <h1 className="hd-title">{view.project || 'ronten'}</h1>
      <nav className="hd-nav" aria-label="画面">
        {PAGES.map((p) => (
          <button
            key={p.page}
            type="button"
            className="nav-btn"
            aria-current={page === p.page ? 'page' : undefined}
            onClick={() => store.getState().go(p.page)}
          >
            {p.label}
          </button>
        ))}
      </nav>
      <div className="hd-tools">
        {live ? (
          <button
            type="button"
            className="btn quiet compact hd-ai"
            title="AI に頼む（全体）"
            aria-label="AI に頼む（全体）"
            onClick={() => store.getState().openAi({ all: true })}
          >
            <Bot className="ic-s" aria-hidden="true" />
            <span className="hd-ai-label">AI に頼む</span>
          </button>
        ) : null}
        {live ? (
          <AiStatus view={view} />
        ) : (
          <span className="hd-note" title="この画面は見るだけです（書き出したときの内容）">
            <Eye className="ic-s" aria-hidden="true" />
            <span className="hd-note-text">見るだけ（{formatAt(view.generatedAt)}）</span>
          </span>
        )}
        <HelpButton />
        <ThemeMenu />
        <MessageBell view={view} />
      </div>
    </header>
  );
}

/** 色のモード：半月のアイコン（固定）。押すと 3 つの選択肢（今のものに ✓） */
function ThemeMenu() {
  const store = useRontenStore();
  const theme = useRonten((s) => s.theme);
  return (
    <Menu
      label="色のモード"
      className="icon-btn"
      button={<SunMoon className="ic" aria-hidden="true" />}
      choices={THEMES.map((t) => ({
        key: t,
        label: THEME_LABELS[t],
        checked: t === theme,
        onSelect: () => store.getState().setTheme(t),
      }))}
    />
  );
}

function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="icon-btn help-btn"
        aria-label="使い方"
        title="使い方"
        onClick={() => setOpen(true)}
      >
        <CircleQuestionMark className="ic" aria-hidden="true" />
      </button>
      {open ? <HelpDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const RECENT_FEW = 5;

/**
 * ベル：右から出るシート（600px 以下は全画面。Esc・外側・× で閉じる）。AI のメッセージは新しい順で、
 * 「新しい」（開いたときに未読だったもの。全文を開いて出す）と「これまで」（題・日時・1 行の頭だけ。押すと全文）に分ける。
 * 開くと未読を既読にする（この回は「新しい」のまま見せる）。最近の変化（履歴。ID は題に読み替える）は畳んで下に
 */
function MessageBell({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const live = useLive();
  const [open, setOpen] = useState(false);
  // 開いたときに未読だったもの（既読にしたあとも、この回は「新しい」と示す）。メッセージは view.messages の位置で指す：
  // 追記だけで消えないので位置は変わらない。round と at は、同じ apply で書いた 2 つで同じになるので、見分けに使えない
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  const numbered = view.messages.map((m, n) => ({ m, n }));
  const unread = numbered.filter(({ m }) => !m.read);
  const newest = numbered.reverse();
  const news = newest.filter(({ m, n }) => !m.read || fresh.has(n));
  const past = newest.filter((e) => !news.includes(e));
  const now = new Date();
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        className="icon-btn bell"
        aria-label={unread.length > 0 ? `AI のメッセージ（未読 ${unread.length} 件）` : 'AI のメッセージ'}
        title={unread.length > 0 ? `AI のメッセージ（未読 ${unread.length} 件）` : 'AI のメッセージと最近の変化'}
        onClick={() => {
          setFresh(new Set(unread.map(({ n }) => n)));
          setOpen(true);
          if (live && unread.length > 0) void store.getState().run({ op: 'read_messages' });
        }}
      >
        <Bell className="ic" aria-hidden="true" />
        {unread.length > 0 ? (
          <span className="bell-count num" aria-hidden="true">
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        ) : null}
      </button>
      {open ? (
        <Dialog title="AI のメッセージ" variant="sheet" dismissOutside onClose={close}>
          {view.messages.length === 0 ? (
            <p className="muted">
              AI からのメッセージは、まだありません。AI が伝えたいことがあると、ここに届き、ベルに数が付きます。
            </p>
          ) : null}
          {news.length > 0 ? (
            <section className="msg-group" aria-labelledby="msg-new-h">
              <div className="msg-group-head">
                <h3 id="msg-new-h" className="part-h">
                  新しいメッセージ <span className="num">{news.length}</span>
                </h3>
                {live && fresh.size > 0 ? <span className="small muted">開いたので既読にしました</span> : null}
              </div>
              <ol className="message-list">
                {news.map(({ m, n }) => (
                  <MessageItem key={n} view={view} m={m} now={now} fresh onLeave={close} />
                ))}
              </ol>
            </section>
          ) : view.messages.length > 0 ? (
            <p className="muted">新しいメッセージはありません。</p>
          ) : null}
          {past.length > 0 ? (
            <section className="msg-group" aria-labelledby="msg-past-h">
              <h3 id="msg-past-h" className="part-h">
                これまでのメッセージ <span className="num">{past.length}</span>
              </h3>
              <ol className="message-list">
                {past.map(({ m, n }) => (
                  <MessageItem key={n} view={view} m={m} now={now} fresh={false} onLeave={close} />
                ))}
              </ol>
            </section>
          ) : null}
          <RecentChanges view={view} now={now} />
        </Dialog>
      ) : null}
    </>
  );
}

/**
 * メッセージ 1 件：頭（どの論点の話か・日時）を押すと開閉。新しいものは開いて、これまでのものは閉じて始める
 * （閉じている間は本文の頭 1 行）。対象の論点があれば「ルームで見る」でそこへ（ダイアログを閉じる）
 */
function MessageItem({
  view,
  m,
  now,
  fresh,
  onLeave,
}: {
  readonly view: View;
  readonly m: Message;
  readonly now: Date;
  readonly fresh: boolean;
  readonly onLeave: () => void;
}) {
  const store = useRontenStore();
  const [shown, setShown] = useState(fresh);
  const issue = m.issue === null ? undefined : view.issues.find((i) => i.id === m.issue);
  const about = issue ? issue.title : m.issue === null ? '案件の全体' : m.issue;
  return (
    <li className="msg" data-new={fresh ? '' : undefined} aria-label={`${about}（${formatAt(m.at)}）`}>
      <details open={shown} onToggle={(e) => setShown(e.currentTarget.open)}>
        <summary className="msg-head">
          <ChevronRight className="ic-s msg-chev" aria-hidden="true" />
          <span className="msg-about">{about}</span>
          <time className="msg-at num" dateTime={m.at} title={formatAt(m.at)}>
            {formatWhen(m.at, now)}
          </time>
          {shown ? null : <span className="msg-preview">{clip(plainOf(m.text), 80)}</span>}
        </summary>
        <div className="msg-body">
          <AiText view={view} text={m.text} onOpen={onLeave} />
          {issue ? (
            <button
              type="button"
              className="btn second compact"
              onClick={() => {
                store.getState().openIssue(issue.id, m.item);
                onLeave();
              }}
            >
              ルームで見る
            </button>
          ) : null}
        </div>
      </details>
    </li>
  );
}

/** 最近の変化（往復ごと。新しい順）：畳んで始め、頭に新しい往復の数。開くと 5 件、「もっと見る」で全部 */
function RecentChanges({ view, now }: { readonly view: View; readonly now: Date }) {
  const since = useRonten((s) => s.since);
  const [all, setAll] = useState(false);
  if (view.recent.length === 0) return null;
  const recent = all ? view.recent : view.recent.slice(0, RECENT_FEW);
  const fresh = since === null ? 0 : view.recent.filter((r) => r.n > since).length;
  return (
    <section className="recent" aria-labelledby="recent-h">
      <details className="fold">
        <summary>
          <span id="recent-h">最近の変化</span>
          {fresh > 0 ? <span className="new-mark recent-new">新しい {fresh}</span> : null}
        </summary>
        <ol className="recent-list">
          {recent.map((r) => (
            <li key={r.n} aria-label={`往復 ${r.n}`}>
              <p className="small muted">
                {since !== null && r.n > since ? <span className="new-mark">新しい</span> : null}
                <span>{r.by === 'ai' ? 'AI' : 'あなた'}</span>
                <span>・</span>
                <time className="num" dateTime={r.at} title={formatAt(r.at)}>
                  {formatWhen(r.at, now)}
                </time>
              </p>
              <ul className="change-list">
                {r.changes.map((c, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 往復の記録は追記だけ（並びは変わらない）
                  <li key={i} className="pre">
                    <PlainText view={view} text={c} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {view.recent.length > RECENT_FEW ? (
          <button type="button" className="btn quiet" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? '少なく見る' : `もっと見る（${view.recent.length - RECENT_FEW}）`}
          </button>
        ) : null}
      </details>
    </section>
  );
}
