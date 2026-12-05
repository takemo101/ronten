// 図の見え方（意味の拡大）：拡大・移動で変えるのは点の位置だけ。丸・文字・線の太さは画面の px のまま。
// 題の文字は、重なるものを出さない（優先の高い題から置き、置いた題・点に重なる題は隠す。拡大して間が開けば出る）。
import type { Point } from './graphLayout';

/** 図の座標を画面へ：x * k + x0（k は拡大の倍率） */
export interface Transform {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}

export const toScreen = (p: Point, t: Transform): Point => ({ x: p.x * t.k + t.x, y: p.y * t.k + t.y });

/** 画面の上の箱（px） */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** 題の候補：箱と優先（大きいほど先に置く）。pinned は、点に重なっても出す（当てた・選んだ点の題） */
export interface LabelCandidate {
  readonly box: Box;
  readonly rank: number;
  readonly pinned?: boolean;
}

/**
 * 出す題を選ぶ。優先の高い順（同じなら番号の順）に置き、すでに置いた題の箱か、点の箱（obstacles）に重なる題は出さない。
 * 返すのは、出す題の番号（candidates の位置）
 */
export function pickLabels(
  candidates: readonly (LabelCandidate | null)[],
  obstacles: readonly Box[] = [],
): Set<number> {
  const order = candidates
    .map((c, i) => ({ c, i }))
    .filter((x): x is { c: LabelCandidate; i: number } => x.c !== null)
    .sort((a, b) => Number(b.c.pinned ?? false) - Number(a.c.pinned ?? false) || b.c.rank - a.c.rank || a.i - b.i);
  const placed: Box[] = [];
  const shown = new Set<number>();
  for (const { c, i } of order) {
    if (placed.some((b) => overlaps(b, c.box))) continue;
    if (!c.pinned && obstacles.some((b) => overlaps(b, c.box))) continue;
    placed.push(c.box);
    shown.add(i);
  }
  return shown;
}
