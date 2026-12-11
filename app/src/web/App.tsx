// 画面の全体：ヘッダ（画面の切り替え・AI に聞く・AI の状態・使い方・色・ベル）と、開いている画面（きょう・論点・まとめ・人）、
// 下に重ねて出すもの（押したあと 5 秒の「元に戻す」・AI が止まった知らせ・エラー）。
// 枠は 2 行（ヘッダ・画面）。ページ全体はスクロールしない（中の欄だけ）。論点の画面は列を自分で並べる（それぞれがスクロールする。
// AI に聞く欄もその中）。ほかの画面では、AI に聞く欄は右から出るシート（対象は全体）。
import { X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import type { View } from '../shared/model';
import { SAY_CONTINUE, SAY_OPEN } from './aiTurn';
import { useRonten, useRontenStore } from './context';
import { AiPanel } from './features/AiPanel';
import { Header } from './features/Header';
import { HomePage } from './features/HomePage';
import { IssuesPage } from './features/IssuesPage';
import { PeoplePage } from './features/PeoplePage';
import { CopyButton } from './features/parts';
import { ReportPage } from './features/ReportPage';
import type { Page } from './store';
import { applyTheme } from './theme';

const PAGES: Readonly<Record<Page, (props: { readonly view: View }) => ReactNode>> = {
  home: HomePage,
  issues: IssuesPage,
  report: ReportPage,
  people: PeoplePage,
};

const PAGE_NAMES: Readonly<Record<Page, string>> = { home: 'きょう', issues: '論点', report: 'まとめ', people: '人' };

/** 「元に戻す」を出しておく時間 */
const UNDO_MS = 5000;

export function App() {
  const view = useRonten((s) => s.view);
  const page = useRonten((s) => s.page);
  const theme = useRonten((s) => s.theme);
  const aiOpen = useRonten((s) => s.aiOpen);
  useEffect(() => applyTheme(document.documentElement, theme), [theme]);
  if (!view) {
    return (
      <>
        <p className="loading">読み込んでいます…</p>
        <div className="toasts">
          <ErrorBar />
        </div>
      </>
    );
  }
  const Current = PAGES[page];
  return (
    <div className="shell" data-page={page}>
      <Header view={view} />
      <div className="body">
        {page === 'issues' ? (
          <main className="issues-main" aria-label={PAGE_NAMES[page]}>
            <Current view={view} />
          </main>
        ) : (
          <main className="scroll" aria-label={PAGE_NAMES[page]}>
            <Current view={view} />
          </main>
        )}
      </div>
      {page !== 'issues' && aiOpen ? <AiPanel view={view} thread={null} issue={null} /> : null}
      <div className="toasts">
        <UndoBar />
        <StoppedBar />
        <ErrorBar />
      </div>
    </div>
  );
}

function UndoBar() {
  const store = useRontenStore();
  const undo = useRonten((s) => s.undo);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => store.getState().dropUndo(), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo, store]);
  if (!undo) return null;
  return (
    <output className="toast undobar">
      <span className="toast-text">
        {undo.text}
        {undo.about ? <span className="undo-about">「{undo.about}」</span> : null}
      </span>
      <button type="button" className="btn second compact" onClick={() => void store.getState().runUndo()}>
        元に戻す
      </button>
    </output>
  );
}

/** AI が止まった（応答なし・接続が切れた）：戻し方と『続けて』のコピー。時間では消えない（つながり直すか × で消える） */
function StoppedBar() {
  const store = useRontenStore();
  const stopped = useRonten((s) => s.stopped);
  if (!stopped) return null;
  return (
    <output className="toast stopbar">
      <span className="toast-text">{stopped}</span>
      <CopyButton text={SAY_CONTINUE} label={`『${SAY_CONTINUE}』をコピー`} />
      <button type="button" className="icon-btn" aria-label="閉じる" onClick={() => store.getState().setStopped(null)}>
        <X className="ic-s" aria-hidden="true" />
      </button>
    </output>
  );
}

/** 失敗の 1 行。サーバーにつながらないときは、戻し方（エージェントに『論点ボードを開いて』）とそのコピー */
function ErrorBar() {
  const store = useRontenStore();
  const error = useRonten((s) => s.error);
  const offline = useRonten((s) => s.offline);
  if (!error) return null;
  return (
    <div className="toast errbar" role="alert">
      <span className="toast-text pre">{error.text}</span>
      {offline ? <CopyButton text={SAY_OPEN} label={`『${SAY_OPEN}』をコピー`} /> : null}
      <button type="button" className="icon-btn" aria-label="閉じる" onClick={() => store.getState().clearError()}>
        <X className="ic-s" aria-hidden="true" />
      </button>
    </div>
  );
}
