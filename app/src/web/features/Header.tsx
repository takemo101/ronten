// ヘッダ：案件名・画面の切り替え（きょう〈確認待ちの数〉・論点・まとめ・人）・「AI に聞く」（全体の問い。シート）・AI の状態の印・
// 使い方・色のモード・知らせの設定（ベル。live だけ）。1023px 以下は 2 段（上に案件名と道具、下に画面の切り替え）。
import { Bell, Bot, CircleQuestionMark, Eye, SunMoon } from 'lucide-react';
import { useState } from 'react';
import type { View } from '../../shared/model';
import { useLive, useRonten, useRontenStore } from '../context';
import type { Page } from '../store';
import { THEME_LABELS, THEMES } from '../theme';
import { formatWhen } from '../when';
import { AiStatus } from './AiStatus';
import { AskSheet } from './AskSheet';
import { HelpDialog } from './Help';
import { NotifySetup } from './Notify';
import { Dialog, Menu } from './parts';

const PAGES: readonly { readonly page: Page; readonly label: string }[] = [
  { page: 'home', label: 'きょう' },
  { page: 'issues', label: '論点' },
  { page: 'report', label: 'まとめ' },
  { page: 'people', label: '人' },
];

export function Header({ view }: { readonly view: View }) {
  const live = useLive();
  const store = useRontenStore();
  const page = useRonten((s) => s.page);
  const asking = useRonten((s) => s.asking);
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
            {p.page === 'home' && view.todo.length > 0 ? (
              <span className="count num" title="あなたの確認待ち">
                {view.todo.length}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <div className="hd-tools">
        {live ? (
          <button
            type="button"
            className="btn quiet compact hd-ai"
            title="AI に聞く（案件の全体）"
            aria-label="AI に聞く（案件の全体）"
            onClick={() => store.getState().setAsking(true)}
          >
            <Bot className="ic-s" aria-hidden="true" />
            <span className="hd-ai-label">AI に聞く</span>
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
        {live ? <NotifyButton project={view.project} /> : null}
      </div>
      {asking ? <AskSheet view={view} onClose={() => store.getState().setAsking(false)} /> : null}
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
      <button type="button" className="icon-btn" aria-label="使い方" title="使い方" onClick={() => setOpen(true)}>
        <CircleQuestionMark className="ic" aria-hidden="true" />
      </button>
      {open ? <HelpDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** 知らせの設定（音・通知）：ベルのアイコン。オンなら小さな点 */
function NotifyButton({ project }: { readonly project: string }) {
  const [open, setOpen] = useState(false);
  const on = useRonten((s) => s.notify.sound || s.notify.popup);
  return (
    <>
      <button
        type="button"
        className="icon-btn"
        aria-label={`知らせ（${on ? 'オン' : 'オフ'}）`}
        title="知らせ"
        onClick={() => setOpen(true)}
      >
        <Bell className="ic" aria-hidden="true" />
        {on ? <span className="on-dot" aria-hidden="true" /> : null}
      </button>
      {open ? (
        <Dialog title="知らせ" variant="sheet" dismissOutside onClose={() => setOpen(false)}>
          <NotifySetup project={project} />
        </Dialog>
      ) : null}
    </>
  );
}
