// 画面の並び：論点の画面（一覧の幅・一覧を畳んだか・論点の列の幅・AI の欄の幅と畳んだか・一覧｜ボード）と、資料を直す画面の
// エディタの幅。ブラウザに覚える（人ごと・端末ごとの値で、状態には書かない）。どの幅で何を並べるかは CSS（styles/app.css の
// 「論点の画面の幅の決まり」）の 1 か所。JS が幅で見せ方を変えるとき（資料を直す画面）の境の数は、ここに置く。
// 列の既定の幅は表示の密度（density.ts）で変わる：CSS の --col-*・--ed-min・--pv-min と同じ数を、ふつう｜コンパクトの表に持つ。
import { browserMemory } from './memory';

/**
 * 幅の境（px）：スマホ（〜760px）・タブレット（〜1099px）。CSS の @media は変数を使えないので、styles/app.css の
 * `@media (max-width: 760px)`・`@media (max-width: 1099px)` と同じ数をここに置く（変えるときは両方を直す）
 */
export const PHONE_MAX = 760;
export const TABLET_MAX = 1099;
/** その境より広い幅の media query（`(min-width: 761px)`） */
export const widerThan = (max: number): string => `(min-width: ${max + 1}px)`;

/** 覚えた幅（px）。無い・読めない・0 以下は null */
function pxOf(raw: string | null): number | null {
  const w = Number(raw ?? Number.NaN);
  return Number.isFinite(w) && w > 0 ? w : null;
}
const pxText = (n: number | null): string | null => (n === null ? null : String(n));

/**
 * 今の表示の密度が詰めたもの（コンパクト）か。density.ts が `<html data-density>` に当てたものを読む
 * （JS が今の密度を知る道は、ここ 1 つ）
 */
export const compactNow = (): boolean => document.documentElement.dataset.density === 'compact';

/** 画面の幅に比べた幅（px）：画面の幅の share を min〜max に（CSS の clamp(min, share×100vw, max) と同じ） */
interface Share {
  readonly min: number;
  readonly share: number;
  readonly max: number;
}
const shareOf = (s: Share): number => Math.min(s.max, Math.max(s.min, Math.round(window.innerWidth * s.share)));

/** 列の既定の幅（px）と、エディタの最小・プレビューに残す幅。styles/app.css の :root（ふつう）と :root[data-density="compact"] の同じ名前の変数と同じ数（変えるときは両方） */
interface Sizes {
  /** --col-side */
  readonly side: Share;
  /** --col-mat-side */
  readonly matSide: Share;
  /** --col-mid */
  readonly mid: number;
  /** --col-ai */
  readonly ai: number;
  /** --ed-min */
  readonly editorMin: number;
  /** --pv-min */
  readonly previewKeep: number;
}
const SIZES: Readonly<Record<'comfortable' | 'compact', Sizes>> = {
  comfortable: {
    side: { min: 220, share: 0.17, max: 300 },
    matSide: { min: 260, share: 0.24, max: 360 },
    mid: 360,
    ai: 360,
    editorMin: 280,
    previewKeep: 320,
  },
  compact: {
    side: { min: 200, share: 0.16, max: 250 },
    matSide: { min: 220, share: 0.2, max: 300 },
    mid: 320,
    ai: 320,
    editorMin: 240,
    previewKeep: 280,
  },
};
const sizes = (): Sizes => SIZES[compactNow() ? 'compact' : 'comfortable'];

/** 一覧の幅：既定（CSS の --col-side と同じ）と最小（最大は画面の幅の 3 分の 1） */
const SIDE_MIN = 200;
export const sideDefault = (): number => shareOf(sizes().side);
const sideMax = (): number => Math.max(SIDE_MIN, Math.floor(window.innerWidth / 3));
export const clampSide = (width: number): number => Math.min(sideMax(), Math.max(SIDE_MIN, Math.round(width)));

/** 資料の一覧の幅：既定（CSS の --col-mat-side と同じ）。最小と最大は論点の一覧と同じ */
export const matSideDefault = (): number => shareOf(sizes().matSide);

/** 論点の列（中）の幅：既定（CSS の --col-mid と同じ）・最小・最大（スレッドの列が MID_KEEP 以上残る幅） */
export const midDefault = (): number => sizes().mid;
const MID_MIN = 300;
const MID_KEEP = 420;
const midMax = (room: number): number => Math.max(MID_MIN, Math.floor(room - MID_KEEP));
export const clampMid = (width: number, room: number): number =>
  Math.min(midMax(room), Math.max(MID_MIN, Math.round(width)));

/** AI の欄の幅：既定（CSS の --col-ai と同じ）・最小・最大（入れ物の幅の 40%、640px まで） */
export const aiDefault = (): number => sizes().ai;
const AI_MIN = 300;
const aiMax = (room: number): number => Math.max(AI_MIN, Math.min(640, Math.floor(room * 0.4)));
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
  return {
    recall: () => ({
      width: pxOf(width.read()),
      hidden: hidden.read() === '1',
      mid: pxOf(mid.read()),
      ai: pxOf(ai.read()),
      aiHidden: aiHidden.read() === '1',
      view: view.read() === 'board' ? 'board' : 'list',
    }),
    remember: (layout) => {
      width.write(pxText(layout.width));
      hidden.write(layout.hidden ? '1' : '0');
      mid.write(pxText(layout.mid));
      ai.write(pxText(layout.ai));
      aiHidden.write(layout.aiHidden ? '1' : '0');
      view.write(layout.view);
    },
  };
}

/**
 * 資料を直す画面のエディタの列の幅（2 列のとき）を、最小と、入れ物の幅からプレビューに残す分を引いた幅の間に
 * （最小・残す幅は CSS の --ed-min・--pv-min と同じ）
 */
export const clampEditor = (width: number, room: number): number => {
  const { editorMin, previewKeep } = sizes();
  return Math.round(Math.min(Math.max(width, editorMin), Math.max(editorMin, room - previewKeep)));
};

/** 幅（px。null は既定）をこのブラウザに覚える 1 つの値 */
function widthMemory(key: string) {
  const memory = browserMemory(key);
  return {
    recall: (): number | null => pxOf(memory.read()),
    remember: (width: number | null): void => memory.write(pxText(width)),
  };
}
/** 資料を直す画面のエディタの幅 */
export const editorWidthMemory = widthMemory('ronten:material-editor-width');
/** 資料の一覧の幅 */
export const matSideWidthMemory = widthMemory('ronten:material-side-width');
