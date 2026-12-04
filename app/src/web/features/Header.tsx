// ヘッダ：案件名・画面（いま・論点・決まったこと）・AI に頼む（どのページでも。対象は全体）・AI の状態の印・使い方・色のモード・
// ベル（AI のメッセージと最近の変化）。ダイアログは body の直下に描く（parts の Dialog）。1023px 以下は 2 段（上に案件名と道具、下に画面の切り替え）。
import { Bell, Bot, CircleQuestionMark, Eye, SunMoon } from 'lucide-react';
import { useState } from 'react';
import type { View } from '../../shared/model';
import { useLive, useRonten, useRontenStore } from '../context';
import { formatAt } from '../derive';
import type { Page } from '../store';
import { THEME_LABELS, THEMES } from '../theme';
import { AiStatus } from './AiStatus';
import { HelpDialog } from './Help';
import { Dialog, LinkedText, Menu, PlainText } from './parts';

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

/** ベル：AI のメッセージ（新しい順）と、最近の変化（履歴。ID は題に読み替える） */
function MessageBell({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const live = useLive();
  const since = useRonten((s) => s.since);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // 開いたときに未読だったもの（既読にしたあとも、この回は「新しい」と示す）
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const unread = view.messages.filter((m) => !m.read);
  const key = (m: View['messages'][number]) => `${m.round}:${m.at}`;
  const recent = all ? view.recent : view.recent.slice(0, RECENT_FEW);

  return (
    <>
      <button
        type="button"
        className="icon-btn bell"
        aria-label={unread.length > 0 ? `AI のメッセージ（未読 ${unread.length} 件）` : 'AI のメッセージ'}
        title="AI のメッセージと最近の変化"
        onClick={() => {
          setFresh(new Set(unread.map(key)));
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
        <Dialog title="AI のメッセージ" onClose={() => setOpen(false)}>
          {view.messages.length === 0 ? <p className="muted">まだありません。</p> : null}
          <ol className="message-list">
            {[...view.messages].reverse().map((m) => (
              <li key={key(m)}>
                <p className="small muted">
                  {fresh.has(key(m)) ? <span className="new-mark">新しい</span> : null}
                  <span className="num">{formatAt(m.at)}</span>
                </p>
                <LinkedText view={view} text={m.text} onOpen={() => setOpen(false)} />
                {m.issue && view.issues.some((i) => i.id === m.issue) ? (
                  <button
                    type="button"
                    className="btn quiet"
                    onClick={() => {
                      if (m.issue) store.getState().openIssue(m.issue, m.item);
                      setOpen(false);
                    }}
                  >
                    ルームで見る
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
          {view.recent.length > 0 ? (
            <section className="recent" aria-labelledby="recent-h">
              <h3 id="recent-h" className="part-h">
                最近の変化
              </h3>
              <ol className="recent-list">
                {recent.map((r) => {
                  const isNew = since !== null && r.n > since;
                  return (
                    <li key={r.n} aria-label={`往復 ${r.n}`}>
                      <p className="small muted">
                        {isNew ? <span className="new-mark">新しい</span> : null}
                        <span>{r.by === 'ai' ? 'AI' : 'あなた'}</span>
                        <span className="num">・{formatAt(r.at)}</span>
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
                  );
                })}
              </ol>
              {view.recent.length > RECENT_FEW ? (
                <button type="button" className="btn quiet" aria-expanded={all} onClick={() => setAll(!all)}>
                  {all ? '少なく見る' : `もっと見る（${view.recent.length - RECENT_FEW}）`}
                </button>
              ) : null}
            </section>
          ) : null}
        </Dialog>
      ) : null}
    </>
  );
}
