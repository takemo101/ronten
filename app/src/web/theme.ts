// 色のモード（ライト・ダーク・システム）。選んだものはブラウザ（localStorage）に覚える（人ごと・端末ごとの値で、状態には書かない）。
// 画面へは `<html data-theme="light|dark">` で渡す（システムは、OS の設定を読んで、変わったら追う）。CSS は data-theme だけを見る。
import { browserMemory } from './memory';

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Readonly<Record<Theme, string>> = {
  light: 'ライト',
  dark: 'ダーク',
  system: 'OS に合わせる',
};

export interface ThemeMemory {
  /** 覚えていなければ null（システムに従う） */
  recall(): Theme | null;
  remember(theme: Theme): void;
}

export function browserThemeMemory(): ThemeMemory {
  const memory = browserMemory('ronten:theme');
  return {
    recall: () => {
      const raw = memory.read();
      return THEMES.find((t) => t === raw) ?? null;
    },
    remember: (theme) => memory.write(theme),
  };
}

/** 色のモードを `<html>` に当てる。システムなら OS の設定を追う。止める関数を返す */
export function applyTheme(root: HTMLElement, theme: Theme): () => void {
  if (theme !== 'system') {
    root.dataset.theme = theme;
    return () => undefined;
  }
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const follow = () => {
    root.dataset.theme = query.matches ? 'dark' : 'light';
  };
  follow();
  query.addEventListener('change', follow);
  return () => query.removeEventListener('change', follow);
}
