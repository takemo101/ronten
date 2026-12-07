// 論点の画面の並び（一覧の幅・一覧を畳んだか・AI に頼む欄の幅）と、論点・決まったことの見せ方。ブラウザに覚える（人ごと・端末ごとの値で、状態には書かない）。
import { browserMemory } from './memory';

/** 一覧の幅：既定（画面の 26%。260〜340px。CSS の --side-w と同じ）と最小（最大は画面の幅の半分） */
export const SIDE_MIN = 200;
export const sideDefault = (): number => Math.min(340, Math.max(260, Math.round(window.innerWidth * 0.26)));
export const sideMax = (): number => Math.max(SIDE_MIN, Math.floor(window.innerWidth / 2));
export const clampSide = (width: number): number => Math.min(sideMax(), Math.max(SIDE_MIN, Math.round(width)));

/** ルームの右に常設の AI に頼む欄の幅：既定（CSS の既定と同じ）・最小・最大（聞くことの列が AI_KEEP 以上残る幅） */
export const AI_DEFAULT = 360;
export const AI_MIN = 300;
const AI_KEEP = 420;
export const aiMax = (room: number): number => Math.max(AI_MIN, Math.floor(room - AI_KEEP));
export const clampAi = (width: number, room: number): number =>
  Math.min(aiMax(room), Math.max(AI_MIN, Math.round(width)));

export interface SideLayout {
  /** 一覧の幅（px）。null は既定 */
  readonly width: number | null;
  readonly hidden: boolean;
  /** ルームの右の AI に頼む欄の幅（px）。null は既定 */
  readonly ai: number | null;
}

export interface LayoutMemory {
  recall(): SideLayout;
  remember(layout: SideLayout): void;
}

export function browserLayoutMemory(): LayoutMemory {
  const width = browserMemory('ronten:side-width');
  const hidden = browserMemory('ronten:side-hidden');
  const ai = browserMemory('ronten:ai-width');
  const px = (raw: string | null): number | null => {
    const w = Number(raw ?? Number.NaN);
    return Number.isFinite(w) && w > 0 ? w : null;
  };
  return {
    recall: () => ({ width: px(width.read()), hidden: hidden.read() === '1', ai: px(ai.read()) }),
    remember: (layout) => {
      width.write(layout.width === null ? null : String(layout.width));
      hidden.write(layout.hidden ? '1' : '0');
      ai.write(layout.ai === null ? null : String(layout.ai));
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

/** 論点の見せ方：一覧とルームか、列に並べたボードか */
export type IssuesView = 'list' | 'board';

export interface IssuesViewMemory {
  recall(): IssuesView;
  remember(view: IssuesView): void;
}

export function browserIssuesViewMemory(): IssuesViewMemory {
  const memory = browserMemory('ronten:issues-view');
  return {
    // 覚えていない・読めないときは一覧から
    recall: () => (memory.read() === 'board' ? 'board' : 'list'),
    remember: (view) => memory.write(view),
  };
}
