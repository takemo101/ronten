// ストアを React に渡す（テストは、組み立てたストアを渡す）。AI が答えたときの知らせ（live だけ）と、
// 図・数式の部品（chunk）を読めるか（live・host の画面だけ。build の単体 HTML には chunk が無い）も、ここで渡す。
// AI のものを出すか（useAiReach）も、ここ 1 か所で決める。
import { createContext, type ReactNode, useContext } from 'react';
import { useStore } from 'zustand';
import type { ViewMode } from '../shared/model';
import { agentBusy, aiWorkingOn } from './aiTurn';
import type { Notifier } from './notify';
import type { RontenState, RontenStore } from './store';

const StoreContext = createContext<RontenStore | null>(null);
const NotifierContext = createContext<Notifier | null>(null);
const ChunksContext = createContext(false);

export function StoreProvider({
  store,
  notifier = null,
  chunks = false,
  children,
}: {
  readonly store: RontenStore;
  readonly notifier?: Notifier | null;
  /** 図・数式の部品（skills/ronten/public/assets/ の chunk）を読めるか。省くと読まない（図はコード・数式は書いた文字のまま） */
  readonly chunks?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <StoreContext value={store}>
      <NotifierContext value={notifier}>
        <ChunksContext value={chunks}>{children}</ChunksContext>
      </NotifierContext>
    </StoreContext>
  );
}

/** 図・数式の部品（chunk）を読めるか（StoreProvider の外では読まない） */
export function useChunks(): boolean {
  return useContext(ChunksContext);
}

export function useRontenStore(): RontenStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider の外では使えません');
  return store;
}

/** AI が答えたときの知らせ（音・通知）。見るだけの画面では null */
export function useNotifier(): Notifier | null {
  return useContext(NotifierContext);
}

/** 選んだ値が変わったときだけ描き直す（新しいオブジェクトを返す選び方はしない） */
export function useRonten<T>(selector: (s: RontenState) => T): T {
  return useStore(useRontenStore(), selector);
}

export function useLive(): boolean {
  return useRonten((s) => s.mode === 'live');
}

/** ホスト型の画面か（チームが共有の写しを見て人の op をする） */
export function useHost(): boolean {
  return useRonten((s) => s.mode === 'host');
}

/**
 * AI のものをどこまで出すか（分けるのはここ 1 か所）：ask＝AI に聞ける・頼める（live）、view＝AI とのやり取りを見るだけ（static）、
 * none＝出さない（host。AI に聞く欄・AI に頼むボタン・資料にする・AI の状態・ask_ai。AI は手元だけで、ホストの人の op は手元で取り込むと受け取る）。
 * すでにある AI の解説・案（データ）は、どれでも見せる
 */
export type AiReach = 'ask' | 'view' | 'none';

export function aiReachOf(mode: ViewMode): AiReach {
  return mode === 'live' ? 'ask' : mode === 'host' ? 'none' : 'view';
}

export function useAiReach(): AiReach {
  return useRonten((s) => aiReachOf(s.mode));
}

/** 決める・書くボタンを押せるか（live・host で、画面のサーバーにつながっている） */
export function useCanAct(): boolean {
  return useRonten((s) => s.mode !== 'static' && !s.offline);
}

/**
 * AI が実際に作業しているか（進行形の言葉はこのときだけ）。AI が画面を待っているだけ（`ai.live`）では作業中にしない。
 * `issue` を渡すと、その論点を作業しているか（渡した受信箱が触った論点・答えていない問いのある論点）。null は、どれかを作業している
 */
export function useAiWorking(issue: string | null): boolean {
  return useRonten((s) => aiWorkingOn(s.view, agentBusy(s.agent) ?? s.thinking, issue));
}
