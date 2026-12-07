// 画面の全体：ヘッダ（画面の切り替え・AI に頼む・AI の状態・使い方・色・ベル）と、開いている画面（いま・論点・決まったこと・ルール）、
// 下に重ねて出すもの（エラー・押したあと 5 秒の「元に戻す」・AI が止まった知らせ。元に戻すと AI が止まったは積む）。AI に頼む欄は、ルームでは右に常設（ルームが描く）、
// ほかのページでは、ヘッダの「AI に頼む」で右から開く（対象は全体）。
// 枠は 2 行（ヘッダ・画面）。AI の状態はヘッダの印 1 か所に出す（帯を出し入れしない。画面の縦は中身や AI の状態で変わらない）。
import { X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import type { View } from '../shared/model';
import { SAY_CONTINUE, SAY_OPEN } from './aiTurn';
import { useRonten, useRontenStore } from './context';
import { AiPanel } from './features/AiPanel';
import { Header } from './features/Header';
import { HomePage } from './features/HomePage';
import { IssuesPage } from './features/IssuesPage';
import { KnowledgePage } from './features/KnowledgePage';
import { CopyButton } from './features/parts';
import { RulesPage } from './features/RulesPage';
import type { Page } from './store';
import { applyTheme } from './theme';

const PAGES: Readonly<Record<Page, (props: { readonly view: View }) => ReactNode>> = {
  home: HomePage,
  issues: IssuesPage,
  knowledge: KnowledgePage,
  rules: RulesPage,
};

/** 「元に戻す」を出しておく時間 */
const UNDO_MS = 5000;

export function App() {
  const store = useRontenStore();
  const view = useRonten((s) => s.view);
  const page = useRonten((s) => s.page);
  const pane = useRonten((s) => s.pane);
  const theme = useRonten((s) => s.theme);
  const opened = useRonten((s) => s.opened);
  const board = useRonten((s) => s.issuesView === 'board');
  useEffect(() => applyTheme(document.documentElement, theme), [theme]);
  // 図から飛んだとき（KnowledgeMap が履歴を 1 つ積む）、ブラウザの戻るで図へ戻す
  useEffect(() => {
    const onPop = () => store.getState().backToMap();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [store]);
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
  // ボードでは、カードから開いたルームを出している間だけルームにいる（ボードを見ている間は、全体の AI に頼む欄）
  const inRoom =
    page === 'issues' &&
    opened?.kind === 'issue' &&
    (!board || pane === 'detail') &&
    view.issues.some((i) => i.id === opened.id);
  return (
    <div className="shell" data-page={page} data-pane={pane} data-room={inRoom ? '' : undefined}>
      <Header view={view} />
      <div className="body">
        {/* 論点の画面は、一覧と詳細を自分で並べる（それぞれがスクロールする） */}
        {page === 'issues' ? (
          <Current view={view} />
        ) : (
          <main className="scroll">
            <Current view={view} />
          </main>
        )}
      </div>
      {inRoom ? null : <AiPanel view={view} issue={null} />}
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
      <CopyButton text={SAY_CONTINUE} label={`『${SAY_CONTINUE}』をコピー`} className="btn second compact" />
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
      {offline ? <CopyButton text={SAY_OPEN} label={`『${SAY_OPEN}』をコピー`} className="btn second compact" /> : null}
      <button type="button" className="icon-btn" aria-label="閉じる" onClick={() => store.getState().clearError()}>
        <X className="ic-s" aria-hidden="true" />
      </button>
    </div>
  );
}
