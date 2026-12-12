// ヘッダ：案件名・画面の切り替え（きょう〈確認待ちの数〉・論点・資料・まとめ・人）・「AI に聞く」（AI に聞く欄を開く。論点の画面では
// 今の対象、ほかの画面では全体）・AI の状態の印・使い方・色のモード・ベル（お知らせ。AI から｜最近の変化と知らせ方）。
// 1023px 以下は 2 段（上に案件名と道具、下に画面の切り替え）。
import { Bot, CircleQuestionMark, Eye, SunMoon } from 'lucide-react';
import { useState } from 'react';
import type { View } from '../../shared/model';
import { useLive, useRonten, useRontenStore } from '../context';
import type { Page } from '../store';
import { THEME_LABELS, THEMES } from '../theme';
import { formatWhen } from '../when';
import { AiStatus } from './AiStatus';
import { Bell } from './Bell';
import { HelpDialog } from './Help';
import { Menu } from './parts';

const PAGES: readonly { readonly page: Page; readonly label: string }[] = [
  { page: 'home', label: 'きょう' },
  { page: 'issues', label: '論点' },
  { page: 'materials', label: '資料' },
  { page: 'report', label: 'まとめ' },
  { page: 'people', label: '人' },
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
            title="AI に聞く"
            aria-label="AI に聞く"
            onClick={() => store.getState().openAi()}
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
        <Bell view={view} />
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
      <button type="button" className="icon-btn" aria-label="使い方" title="使い方" onClick={() => setOpen(true)}>
        <CircleQuestionMark className="ic" aria-hidden="true" />
      </button>
      {open ? <HelpDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
