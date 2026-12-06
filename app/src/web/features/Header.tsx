// ヘッダ：案件名・画面（いま・論点・決まったこと）・AI に頼む（どのページでも。対象は全体）・AI の状態の印・使い方・色のモード・
// ベル（お知らせ：AI のメッセージと変化の記録。頭に「AI が答えたら知らせる」の設定）。ダイアログは body の直下に描く（parts の Dialog）。1023px 以下は 2 段（上に案件名と道具、下に画面の切り替え）。
import { Bell, Bot, ChevronRight, CircleQuestionMark, Eye, SunMoon } from 'lucide-react';
import { useState } from 'react';
import { clip, MESSAGE_CHANGE } from '../../shared/labels';
import { plainOf } from '../../shared/markdown';
import type { Message, View } from '../../shared/model';
import { useLive, useRonten, useRontenStore } from '../context';
import { titledText } from '../idText';
import type { Page } from '../store';
import { THEME_LABELS, THEMES } from '../theme';
import { byDay, formatAt, formatClock, formatWhen } from '../when';
import { AiStatus } from './AiStatus';
import { HelpDialog } from './Help';
import { NotifySetup } from './Notify';
import { AiText, Dialog, Menu, MoreRow, RoundDays } from './parts';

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
            <span className="hd-note-text">見るだけ（{formatWhen(view.generatedAt, new Date())}）</span>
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

/** 一度に見せる数（メッセージは件、変化の記録は往復）。一覧の最後の「さらに n 件」で、次の分を足す */
const MESSAGE_STEP = 10;
const ROUND_STEP = 5;

type BellTab = 'messages' | 'changes';

/** 変化の記録の往復（AI のメッセージ「メッセージ：…」は、メッセージの切り替えで読むので重ねない。それだけの往復は出さない） */
const changeRounds = (view: View): View['recent'] =>
  view.recent.flatMap((r) => {
    const changes = r.changes.filter((c) => !c.startsWith(MESSAGE_CHANGE));
    return changes.length > 0 ? [{ ...r, changes }] : [];
  });

/**
 * ベル（題は「お知らせ」）：右から出るシート（600px 以下は全画面。Esc・外側・× で閉じる）。頭の切り替えで「メッセージ」と「変化の記録」
 * （既定はメッセージ。新しいものがあれば数の札）。開くと未読を既読にする（この回は「新しい」のまま見せる）
 */
function MessageBell({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const live = useLive();
  const since = useRonten((s) => s.since);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<BellTab>('messages');
  // 開いたときに未読だったもの（既読にしたあとも、この回は「新しい」と示す）。メッセージは view.messages の位置で指す：
  // 追記だけで消えないので位置は変わらない。round と at は、同じ apply で書いた 2 つで同じになるので、見分けに使えない
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  const unread = view.messages.flatMap((m, n) => (m.read ? [] : [n]));
  const tabs: readonly { readonly value: BellTab; readonly label: string; readonly count: number }[] = [
    { value: 'messages', label: 'メッセージ', count: view.messages.filter((m, n) => !m.read || fresh.has(n)).length },
    {
      value: 'changes',
      label: '変化の記録',
      count: since === null ? 0 : changeRounds(view).filter((r) => r.n > since).length,
    },
  ];
  const now = new Date();
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        className="icon-btn bell"
        aria-label={unread.length > 0 ? `お知らせ（未読 ${unread.length} 件）` : 'お知らせ'}
        title={
          unread.length > 0
            ? `お知らせ（未読のメッセージ ${unread.length} 件）`
            : 'お知らせ（AI のメッセージと変化の記録）'
        }
        onClick={() => {
          setFresh(new Set(unread));
          setTab('messages');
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
        <Dialog title="お知らせ" variant="sheet" dismissOutside onClose={close}>
          <NotifySetup project={view.project || 'ronten'} />
          <fieldset className="segments bell-switch">
            <legend className="sr-only">見るもの</legend>
            {tabs.map((t) => (
              <button
                key={t.value}
                type="button"
                className="segment"
                aria-pressed={tab === t.value}
                onClick={() => setTab(t.value)}
              >
                {t.label}
                {t.count > 0 ? (
                  <>
                    <span className="seg-badge num" aria-hidden="true">
                      {t.count}
                    </span>
                    <span className="sr-only">（新しい {t.count} 件）</span>
                  </>
                ) : null}
              </button>
            ))}
          </fieldset>
          {tab === 'messages' ? (
            <MessageTab view={view} fresh={fresh} live={live} now={now} onLeave={close} />
          ) : (
            <ChangeTab view={view} since={since} now={now} onLeave={close} />
          )}
        </Dialog>
      ) : null}
    </>
  );
}

/**
 * メッセージ（新しい順）：上に「新しいメッセージ」（開いたときに未読だったもの。全文を開いて）、
 * 下に「これまでのメッセージ」（日ごとの見出しの下に、題・時刻・本文の頭 2 行。押すと全文）
 */
function MessageTab({
  view,
  fresh,
  live,
  now,
  onLeave,
}: {
  readonly view: View;
  readonly fresh: ReadonlySet<number>;
  readonly live: boolean;
  readonly now: Date;
  readonly onLeave: () => void;
}) {
  const [count, setCount] = useState(MESSAGE_STEP);
  if (view.messages.length === 0) {
    return (
      <p className="muted">
        AI からのメッセージは、まだありません。AI が伝えたいことがあると、ここに届き、ベルに数が付きます。
      </p>
    );
  }
  const newest = view.messages.map((m, n) => ({ m, n })).reverse();
  const news = newest.filter(({ m, n }) => !m.read || fresh.has(n));
  const past = newest.filter((e) => !news.includes(e));
  return (
    <>
      {news.length > 0 ? (
        <section className="msg-group" aria-labelledby="msg-new-h">
          <div className="msg-group-head">
            <h3 id="msg-new-h" className="part-h">
              新しいメッセージ
            </h3>
            {live && fresh.size > 0 ? <span className="small muted">開いたので既読にしました</span> : null}
          </div>
          <ol className="message-list">
            {news.map(({ m, n }) => (
              <MessageItem key={n} view={view} m={m} when={formatWhen(m.at, now)} fresh onLeave={onLeave} />
            ))}
          </ol>
        </section>
      ) : null}
      {past.length > 0 ? (
        <section className="msg-group" aria-labelledby="msg-past-h">
          <div className="msg-group-head">
            <h3 id="msg-past-h" className="part-h">
              これまでのメッセージ
            </h3>
          </div>
          {byDay(past.slice(0, count), (e) => e.m.at, now).map((d) => (
            <div key={d.day} className="day-group">
              <h4 className="day-h">{d.day}</h4>
              <ol className="message-list">
                {d.list.map(({ m, n }) => (
                  <MessageItem key={n} view={view} m={m} when={formatClock(m.at)} fresh={false} onLeave={onLeave} />
                ))}
              </ol>
            </div>
          ))}
          <MoreRow rest={past.length - count} step={MESSAGE_STEP} onMore={() => setCount(count + MESSAGE_STEP)} />
        </section>
      ) : null}
    </>
  );
}

/**
 * メッセージ 1 件：頭（どの論点の話かの札・時刻）を押すと開閉。札は論点があるときだけ（案件の全体の話には付けない）。
 * 新しいものは開いて、これまでのものは閉じて始める（閉じている間は本文の頭 2 行）。対象の論点があれば「ルームで見る ›」でそこへ（ダイアログを閉じる）
 */
function MessageItem({
  view,
  m,
  when,
  fresh,
  onLeave,
}: {
  readonly view: View;
  readonly m: Message;
  readonly when: string;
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
          {m.issue === null ? null : <span className="msg-about">{about}</span>}
          <time className="msg-at num" dateTime={m.at} title={formatAt(m.at)}>
            {when}
          </time>
          {shown ? null : <span className="msg-preview">{clip(titledText(view, plainOf(m.text)), 120)}</span>}
        </summary>
        <div className="msg-body">
          <AiText view={view} text={m.text} onOpen={onLeave} />
          {issue ? (
            <button
              type="button"
              className="jump"
              onClick={() => {
                store.getState().openIssue(issue.id, m.item);
                onLeave();
              }}
            >
              ルームで見る
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </details>
    </li>
  );
}

/**
 * 変化の記録（往復ごと。新しい順）：日ごとの見出しの下に、だれ（AI・あなた）と時刻、変化は箇条で 2 行まで。
 * 論点は題のリンク。前に開いたあとの往復には「新しい」の印
 */
function ChangeTab({
  view,
  since,
  now,
  onLeave,
}: {
  readonly view: View;
  readonly since: number | null;
  readonly now: Date;
  readonly onLeave: () => void;
}) {
  const [count, setCount] = useState(ROUND_STEP);
  const recent = changeRounds(view);
  if (recent.length === 0) return <p className="muted">変化の記録は、まだありません。</p>;
  return (
    <section className="msg-group" aria-label="変化の記録">
      <RoundDays
        view={view}
        now={now}
        level={3}
        onOpen={onLeave}
        rounds={recent.slice(0, count).map((r) => ({
          key: String(r.n),
          label: `往復 ${r.n}`,
          by: r.by,
          at: r.at,
          fresh: since !== null && r.n > since,
          changes: r.changes,
        }))}
      />
      <MoreRow rest={recent.length - count} step={ROUND_STEP} onMore={() => setCount(count + ROUND_STEP)} />
    </section>
  );
}
