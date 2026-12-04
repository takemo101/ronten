// ストアを React に渡す（テストは、組み立てたストアを渡す）。
import { createContext, type ReactNode, useContext } from 'react';
import { useStore } from 'zustand';
import { aiWorkingOn } from './derive';
import type { RontenState, RontenStore } from './store';

const StoreContext = createContext<RontenStore | null>(null);

export function StoreProvider({ store, children }: { readonly store: RontenStore; readonly children: ReactNode }) {
  return <StoreContext value={store}>{children}</StoreContext>;
}

export function useRontenStore(): RontenStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider の外では使えません');
  return store;
}

/** 選んだ値が変わったときだけ描き直す（新しいオブジェクトを返す選び方はしない） */
export function useRonten<T>(selector: (s: RontenState) => T): T {
  return useStore(useRontenStore(), selector);
}

export function useLive(): boolean {
  return useRonten((s) => s.mode === 'live');
}

/**
 * AI が実際に作業しているか（進行形の言葉はこのときだけ）。AI が画面を待っているだけ（`ai.live`）では作業中にしない。
 * `issue` を渡すと、その論点を作業しているか（渡した受信箱が触った論点・答えていない依頼のある論点）。null は、どれかを作業している
 */
export function useAiWorking(issue: string | null): boolean {
  return useRonten((s) => aiWorkingOn(s.view, s.thinking, issue));
}
