// 論点の画面の並び（一覧の幅・一覧を畳んだか・論点の列の幅）。ブラウザに覚える（人ごと・端末ごとの値で、状態には書かない）。
import { browserMemory } from './memory';

/** 一覧の幅：既定（画面の 20%。220〜300px。CSS の --side-w と同じ）と最小（最大は画面の幅の 3 分の 1） */
export const SIDE_MIN = 200;
export const sideDefault = (): number => Math.min(300, Math.max(220, Math.round(window.innerWidth * 0.2)));
export const sideMax = (): number => Math.max(SIDE_MIN, Math.floor(window.innerWidth / 3));
export const clampSide = (width: number): number => Math.min(sideMax(), Math.max(SIDE_MIN, Math.round(width)));

/** 論点の列（中）の幅：既定（CSS の --mid-w と同じ）・最小・最大（スレッドの列が MID_KEEP 以上残る幅） */
export const MID_DEFAULT = 380;
export const MID_MIN = 300;
const MID_KEEP = 420;
export const midMax = (room: number): number => Math.max(MID_MIN, Math.floor(room - MID_KEEP));
export const clampMid = (width: number, room: number): number =>
  Math.min(midMax(room), Math.max(MID_MIN, Math.round(width)));

export interface SideLayout {
  /** 一覧の幅（px）。null は既定 */
  readonly width: number | null;
  readonly hidden: boolean;
  /** 論点の列の幅（px）。null は既定 */
  readonly mid: number | null;
}

export const DEFAULT_LAYOUT: SideLayout = { width: null, hidden: false, mid: null };

export interface LayoutMemory {
  recall(): SideLayout;
  remember(layout: SideLayout): void;
}

export function browserLayoutMemory(): LayoutMemory {
  const width = browserMemory('ronten:side-width');
  const hidden = browserMemory('ronten:side-hidden');
  const mid = browserMemory('ronten:mid-width');
  const px = (raw: string | null): number | null => {
    const w = Number(raw ?? Number.NaN);
    return Number.isFinite(w) && w > 0 ? w : null;
  };
  return {
    recall: () => ({ width: px(width.read()), hidden: hidden.read() === '1', mid: px(mid.read()) }),
    remember: (layout) => {
      width.write(layout.width === null ? null : String(layout.width));
      hidden.write(layout.hidden ? '1' : '0');
      mid.write(layout.mid === null ? null : String(layout.mid));
    },
  };
}
