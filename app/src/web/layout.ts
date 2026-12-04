// 論点の画面の並び（一覧の幅・一覧を畳んだか）と、決まったことの見せ方。ブラウザに覚える（人ごと・端末ごとの値で、状態には書かない）。
import { browserMemory } from './memory';

/** 一覧の幅：既定（画面の 26%。260〜340px。CSS の --side-w と同じ）と最小（最大は画面の幅の半分） */
export const SIDE_MIN = 200;
export const sideDefault = (): number => Math.min(340, Math.max(260, Math.round(window.innerWidth * 0.26)));
export const sideMax = (): number => Math.max(SIDE_MIN, Math.floor(window.innerWidth / 2));
export const clampSide = (width: number): number => Math.min(sideMax(), Math.max(SIDE_MIN, Math.round(width)));

export interface SideLayout {
  /** 一覧の幅（px）。null は既定 */
  readonly width: number | null;
  readonly hidden: boolean;
}

export interface LayoutMemory {
  recall(): SideLayout;
  remember(layout: SideLayout): void;
}

export function browserLayoutMemory(): LayoutMemory {
  const width = browserMemory('ronten:side-width');
  const hidden = browserMemory('ronten:side-hidden');
  return {
    recall: () => {
      const w = Number(width.read() ?? Number.NaN);
      return { width: Number.isFinite(w) && w > 0 ? w : null, hidden: hidden.read() === '1' };
    },
    remember: (layout) => {
      width.write(layout.width === null ? null : String(layout.width));
      hidden.write(layout.hidden ? '1' : '0');
    },
  };
}

/** 決まったことの見せ方：結論の一覧か、つながりの図か */
export type KnowledgeView = 'list' | 'map';

export interface KnowledgeViewMemory {
  recall(): KnowledgeView;
  remember(view: KnowledgeView): void;
}

export function browserKnowledgeViewMemory(): KnowledgeViewMemory {
  const memory = browserMemory('ronten:knowledge-view');
  return {
    // 覚えていない・読めないときは一覧から
    recall: () => (memory.read() === 'map' ? 'map' : 'list'),
    remember: (view) => memory.write(view),
  };
}
