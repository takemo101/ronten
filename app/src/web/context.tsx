// ストアを React に渡す（テストは、組み立てたストアを渡す）。
import { createContext, type ReactNode, useContext } from 'react';
import { useStore } from 'zustand';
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

/** AI が実際に動いているか（画面を待っている（`ai.live`）か、受信箱を受け取って考えている）。進行形の言葉はこのときだけ */
export function useAiActive(): boolean {
  return useRonten((s) => (s.view?.ai.live ?? false) || s.thinking !== null);
}
