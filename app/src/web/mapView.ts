// 図の見え方（意味の拡大）：拡大・移動で変えるのは点の位置だけ。丸・文字・線の太さは画面の px のまま。
// 点の題は必ず出す（placeLabels：下・上・右・左の順に、置いた題とほかの点に重ならない所を探す。どこも重なるなら下）。
// 線の種類の文字は、重なるものを出さない（pickLabels）。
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

/** 点の題を置く元：点の中心と半径、題の幅と高さ、優先（大きいほど先に置く） */
export interface LabelAnchor {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly width: number;
  readonly height: number;
  readonly rank: number;
}

/** 題の置き方：箱と、文字の基準（中央寄せの x と、文字の下端の y） */
export interface PlacedLabel {
  readonly box: Box;
  readonly x: number;
  readonly baseline: number;
}

/**
 * すべての点の題を置く。優先の高い順（同じなら番号の順）に、点の下・上・右・左の順で、すでに置いた題とほかの点（obstacles。
 * 自分の点は除く）に重ならない所を選ぶ。どこも重なるなら下に置く（題を消さない）。frame の外にはみ出す置き方は後回しにする
 */
export function placeLabels(
  anchors: readonly (LabelAnchor | null)[],
  obstacles: readonly (Box | null)[],
  frame: { readonly width: number; readonly height: number },
  gap = 4,
): (PlacedLabel | null)[] {
  const order = anchors
    .map((a, i) => ({ a, i }))
    .filter((x): x is { a: LabelAnchor; i: number } => x.a !== null)
    .sort((p, q) => q.a.rank - p.a.rank || p.i - q.i);
  const placed: Box[] = [];
  const out: (PlacedLabel | null)[] = anchors.map(() => null);
  for (const { a, i } of order) {
    const { x, y, r, width: w, height: h } = a;
    /** 題の中心が (cx, cy) の置き方 */
    const at = (cx: number, cy: number): PlacedLabel => ({
      box: { left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2 },
      x: cx,
      baseline: cy + h / 2 - 3,
    });
    const below = at(x, y + r + gap + h / 2);
    const options = [below, at(x, y - r - gap - h / 2), at(x + r + gap + w / 2, y), at(x - r - gap - w / 2, y)];
    const inside = (b: Box) => b.left >= 0 && b.top >= 0 && b.right <= frame.width && b.bottom <= frame.height;
    const free = (b: Box) =>
      !placed.some((p) => overlaps(p, b)) && !obstacles.some((o, n) => n !== i && o !== null && overlaps(o, b));
    const chosen = options.find((o) => free(o.box) && inside(o.box)) ?? options.find((o) => free(o.box)) ?? below;
    placed.push(chosen.box);
    out[i] = chosen;
  }
  return out;
}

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
