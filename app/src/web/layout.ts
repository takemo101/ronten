// 論点の画面の並び（一覧の幅・一覧を畳んだか・論点の列の幅・AI の欄の幅と畳んだか・一覧｜ボード）。ブラウザに覚える
// （人ごと・端末ごとの値で、状態には書かない）。どの幅で何を並べるかは CSS（styles/app.css の「論点の画面の幅の決まり」）の 1 か所。
import { browserMemory } from './memory';

/** 一覧の幅：既定（画面の 17%。220〜300px。CSS の --side-w と同じ）と最小（最大は画面の幅の 3 分の 1） */
export const SIDE_MIN = 200;
export const sideDefault = (): number => Math.min(300, Math.max(220, Math.round(window.innerWidth * 0.17)));
export const sideMax = (): number => Math.max(SIDE_MIN, Math.floor(window.innerWidth / 3));
export const clampSide = (width: number): number => Math.min(sideMax(), Math.max(SIDE_MIN, Math.round(width)));

/** 論点の列（中）の幅：既定（CSS の --mid-w と同じ）・最小・最大（スレッドの列が MID_KEEP 以上残る幅） */
export const MID_DEFAULT = 360;
export const MID_MIN = 300;
const MID_KEEP = 420;
export const midMax = (room: number): number => Math.max(MID_MIN, Math.floor(room - MID_KEEP));
export const clampMid = (width: number, room: number): number =>
  Math.min(midMax(room), Math.max(MID_MIN, Math.round(width)));

/** AI の欄の幅：既定（CSS の --ai-w と同じ）・最小・最大（入れ物の幅の 40%、640px まで） */
export const AI_DEFAULT = 360;
export const AI_MIN = 300;
export const aiMax = (room: number): number => Math.max(AI_MIN, Math.min(640, Math.floor(room * 0.4)));
export const clampAi = (width: number, room: number): number =>
  Math.min(aiMax(room), Math.max(AI_MIN, Math.round(width)));

/** 論点の画面の見せ方：一覧（列）か、ボード（列は状態から） */
export type IssuesView = 'list' | 'board';

export interface Layout {
  /** 一覧の幅（px）。null は既定 */
  readonly width: number | null;
  /** 一覧を畳んだ（広い幅のとき） */
  readonly hidden: boolean;
  /** 論点の列の幅（px）。null は既定 */
  readonly mid: number | null;
  /** AI の欄の幅（px）。null は既定 */
  readonly ai: number | null;
  /** AI の欄を畳んだ（4 列のとき） */
  readonly aiHidden: boolean;
  readonly view: IssuesView;
}

export const DEFAULT_LAYOUT: Layout = {
  width: null,
  hidden: false,
  mid: null,
  ai: null,
  aiHidden: false,
  view: 'list',
};

export interface LayoutMemory {
  recall(): Layout;
  remember(layout: Layout): void;
}

export function browserLayoutMemory(): LayoutMemory {
  const width = browserMemory('ronten:side-width');
  const hidden = browserMemory('ronten:side-hidden');
  const mid = browserMemory('ronten:mid-width');
  const ai = browserMemory('ronten:ai-width');
  const aiHidden = browserMemory('ronten:ai-hidden');
  const view = browserMemory('ronten:issues-view');
  const px = (raw: string | null): number | null => {
    const w = Number(raw ?? Number.NaN);
    return Number.isFinite(w) && w > 0 ? w : null;
  };
  const size = (n: number | null) => (n === null ? null : String(n));
  return {
    recall: () => ({
      width: px(width.read()),
      hidden: hidden.read() === '1',
      mid: px(mid.read()),
      ai: px(ai.read()),
      aiHidden: aiHidden.read() === '1',
      view: view.read() === 'board' ? 'board' : 'list',
    }),
    remember: (layout) => {
      width.write(size(layout.width));
      hidden.write(layout.hidden ? '1' : '0');
      mid.write(size(layout.mid));
      ai.write(size(layout.ai));
      aiHidden.write(layout.aiHidden ? '1' : '0');
      view.write(layout.view);
    },
  };
}
