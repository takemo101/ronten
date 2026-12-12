// 表示の密度（自動・ふつう・コンパクト）。選んだものはブラウザ（localStorage）に覚える（人ごと・端末ごとの値で、状態には書かない）。
// 画面へは `<html data-density="comfortable|compact">` で渡す（自動は、画面の大きさを読んで、変わったら追う）。CSS は data-density だけを見る
// （詰めたときの数は styles/app.css の `:root[data-density="compact"]` の 1 か所）。JS が今の密度を知るのは layout.ts の compactNow だけ。
// スマホの幅（〜760px）は、どれを選んでも今の並びのまま（詰めない）。
import { PHONE_MAX, widerThan } from './layout';
import { browserMemory } from './memory';

export const DENSITIES = ['auto', 'comfortable', 'compact'] as const;
export type Density = (typeof DENSITIES)[number];

export const DENSITY_LABELS: Readonly<Record<Density, string>> = {
  auto: '自動（小さい画面で詰める）',
  comfortable: 'ふつう',
  compact: 'コンパクト',
};

/** 自動で詰める PC の画面：幅がこれ以下か、高さがこれ以下（スマホの幅より広いとき） */
export const AUTO_COMPACT_MAX_W = 1366;
export const AUTO_COMPACT_MAX_H = 800;

/** 詰める画面の media query（null は詰めない）。スマホの幅は、どれでも詰めない */
function compactQuery(density: Density): string | null {
  const pc = widerThan(PHONE_MAX);
  switch (density) {
    case 'comfortable':
      return null;
    case 'compact':
      return pc;
    case 'auto':
      return `${pc} and (max-width: ${AUTO_COMPACT_MAX_W}px), ${pc} and (max-height: ${AUTO_COMPACT_MAX_H}px)`;
  }
}

export interface DensityMemory {
  /** 覚えていなければ null（自動） */
  recall(): Density | null;
  remember(density: Density): void;
}

export function browserDensityMemory(): DensityMemory {
  const memory = browserMemory('ronten:density');
  return {
    recall: () => {
      const raw = memory.read();
      return DENSITIES.find((d) => d === raw) ?? null;
    },
    remember: (density) => memory.write(density),
  };
}

/** 表示の密度を `<html>` に当てる。画面の大きさで決まるものは、変わったら追う。止める関数を返す */
export function applyDensity(root: HTMLElement, density: Density): () => void {
  const query = compactQuery(density);
  if (query === null) {
    root.dataset.density = 'comfortable';
    return () => undefined;
  }
  const list = window.matchMedia(query);
  const follow = () => {
    root.dataset.density = list.matches ? 'compact' : 'comfortable';
  };
  follow();
  list.addEventListener('change', follow);
  return () => list.removeEventListener('change', follow);
}
