// 図の拡大・移動の計算（純粋）：まとめの図（features/IssueMap.tsx）と図の拡大（features/DiagramZoom.tsx）で共用する。
// 固定点での拡大・ホイールの倍率・2 本指（ピンチ）の距離と中心・地の点の格子の間隔と、図の拡大の枠の幾何（全体を表示・開いたときの見え方・
// 枠に入れる・はみ出すか）。倍率の上下限・点の上で押したときの扱い・ピンチで真ん中の移動を足すかなど、画面ごとの違いは部品に残す。
import type { Point } from './graphLayout';

/** 図の座標を画面へ：x * k + x0（k は拡大の倍率） */
export interface Transform {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** 倍率の上下限（画面ごとに違う） */
export interface ZoomRange {
  readonly min: number;
  readonly max: number;
}

export const clampScale = (k: number, range: ZoomRange): number => Math.min(range.max, Math.max(range.min, k));

/** 倍率を k にする。点 p（画面の位置）は動かない */
export const scaleAround = (t: Transform, p: Point, k: number): Transform => ({
  k,
  x: p.x - ((p.x - t.x) * k) / t.k,
  y: p.y - ((p.y - t.y) * k) / t.k,
});

/** 倍率を factor 倍にする（上下限の内で）。点 p は動かない */
export const zoomAround = (t: Transform, p: Point, factor: number, range: ZoomRange): Transform =>
  scaleAround(t, p, clampScale(t.k * factor, range));

/** ホイールの倍率（トラックパッドのピンチは ctrl つきのホイールで届くので、大きく効かせる） */
export const wheelFactor = (deltaY: number, ctrlKey: boolean): number => Math.exp(-deltaY * (ctrlKey ? 0.01 : 0.002));

/**
 * 2 本指の 1 歩：動いた指の前（prev）と今（next）、もう 1 本の指（other）から、倍率（指の間の距離の比）と、
 * 前と今の 2 本の指の真ん中
 */
export function pinch(
  prev: Point,
  next: Point,
  other: Point,
): { readonly factor: number; readonly from: Point; readonly to: Point } {
  const before = Math.max(Math.hypot(prev.x - other.x, prev.y - other.y), 1);
  return {
    factor: Math.hypot(next.x - other.x, next.y - other.y) / before,
    from: { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 },
    to: { x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 },
  };
}

/** 地の点の格子の間隔：拡大に合わせて変え、細かくなりすぎたら半分の数に（いつも base の 1〜2 倍） */
export function gridSpacing(k: number, base: number): number {
  let grid = base * k;
  while (grid < base) grid *= 2;
  while (grid >= base * 2) grid /= 2;
  return grid;
}

/** SVG の元の大きさ（viewBox の幅と高さ。無い・読めなければ null） */
export function viewBoxSize(viewBox: string | null): Size | null {
  const [, , width, height] = (viewBox ?? '')
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  return width && height && width > 0 && height > 0 ? { width, height } : null;
}

/** 図の拡大の枠：倍率の上下限と、全体を表示するときの周りの余白（px） */
export interface Frame {
  readonly range: ZoomRange;
  readonly margin: number;
}

/** 図を枠に収める倍率と位置（幅と高さの小さい方に合わせ、上下・左右の空白を均等に） */
export function fitTransform(port: Size, size: Size, frame: Frame): Transform {
  const k = clampScale(
    Math.min((port.width - frame.margin * 2) / size.width, (port.height - frame.margin * 2) / size.height),
    frame.range,
  );
  return { k, x: (port.width - size.width * k) / 2, y: (port.height - size.height * k) / 2 };
}

/**
 * 開いたときの見え方：「全体」か「字が readPx になる倍率」の大きい方（fontPx は図の字の大きさ）。
 * 枠より大きくなる向きは頭（左・上）から、収まる向きは真ん中に
 */
export function openingTransform(port: Size, size: Size, fontPx: number, readPx: number, frame: Frame): Transform {
  const fit = fitTransform(port, size, frame);
  const k = Math.min(frame.range.max, Math.max(fit.k, readPx / fontPx));
  const along = (room: number, length: number) => (length * k > room ? frame.margin : (room - length * k) / 2);
  return { k, x: along(port.width, size.width), y: along(port.height, size.height) };
}

/**
 * 倍率を変えたあと、図を枠に入れる：枠に収まる向きは枠の中（余白の内）、はみ出す向きは枠を図で埋める
 * （上に寄せた図を 100% にしたとき、図が枠の上へ出て見えなくならない）
 */
export function contain(port: Size, size: Size, t: Transform, margin: number): Transform {
  const along = (pos: number, room: number, length: number) => {
    const len = length * t.k;
    if (len + margin * 2 <= room) return Math.min(Math.max(pos, margin), room - len - margin);
    return Math.min(Math.max(pos, room - len - margin), margin);
  };
  return { k: t.k, x: along(t.x, port.width, size.width), y: along(t.y, port.height, size.height) };
}

/** 枠に図が収まらないか（全体図を出すか） */
export const overflows = (port: Size, size: Size, t: Transform): boolean =>
  size.width * t.k > port.width + 1 || size.height * t.k > port.height + 1;

/**
 * 道具・キーで拡大するときの中心：枠に見えている図の部分の真ん中（上に寄せた図を 100% にしても、図が枠の外へ出ない）。
 * 図が見えていなければ枠の真ん中
 */
export function visibleCenter(port: Size, size: Size, t: Transform): Point {
  const left = Math.max(0, t.x);
  const top = Math.max(0, t.y);
  const right = Math.min(port.width, t.x + size.width * t.k);
  const bottom = Math.min(port.height, t.y + size.height * t.k);
  return right > left && bottom > top
    ? { x: (left + right) / 2, y: (top + bottom) / 2 }
    : { x: port.width / 2, y: port.height / 2 };
}
