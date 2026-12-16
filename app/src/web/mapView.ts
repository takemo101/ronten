// 図の見え方（意味の拡大）：拡大・移動で変えるのは点の位置だけ。丸・文字・線の太さは画面の px のまま。
// 点の題は必ず出す（placeLabels：下・上・右・左の順に、置いた題とほかの点に重ならない所を探す。どこも重なるなら下）。
// 線の種類の文字は、重なるものを出さない（pickLabels）。
// 点の大きさ・文字の幅・線の曲がり・明るくする隣・線の札の置き場も、ここで画面の点の位置から求める（mapScene。描くのは IssueMap）。
import { LINK_LABELS } from '../shared/model';
import type { Point } from './graphLayout';
import type { MapEdge, MapNode } from './issueMap';
import type { Transform } from './zoom';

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

/** 線の曲げ具合（線の長さに対する、横へのずれ） */
const BEND = 0.12;
/** 章の札の高さ・字の大きさ・字間（em） */
export const TAG_H = 22;
const TAG_FONT = 12;
const TAG_TRACK = 0.04;
/** 論点の題の字の大きさ・行の高さ・点から離す幅・出す字数 */
const LABEL_FONT = 12;
const LABEL_H = 15;
const LABEL_GAP = 4;
const LABEL_CHARS = 14;
const EDGE_FONT = 11;

/** 向きのある関係（前提・置き換え）。線の先に矢印を描き、矢印の分だけ線を手前で止める */
export const DIRECTED: Readonly<Record<MapEdge['type'], boolean>> = {
  relates: false,
  premise: true,
  supersedes: true,
  chapter: false,
};

/** 論点の点の半径：スレッドと決定の数で少しだけ大きく（上限あり） */
export const issueRadius = (weight: number): number => 7 + Math.min(5, Math.sqrt(weight) * 1.5);
/** 文字の幅のおおよそ（全角は 1 字、半角は 0.6 字。字間 track は em） */
const textWidth = (text: string, size: number, track = 0): number =>
  [...text].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0xff ? size : size * 0.6) + size * track, 0);
/** 章の札の幅 */
export const tagWidth = (label: string): number => textWidth(label, TAG_FONT, TAG_TRACK) + 16;
/** 論点の点に添える題（長いものは頭だけ） */
export const pointLabel = (label: string): string =>
  label.length > LABEL_CHARS ? `${label.slice(0, LABEL_CHARS)}…` : label;
const edgeRadius = (n: MapNode): number => (n.kind === 'issue' ? issueRadius(n.weight) : TAG_H / 2 + 2);

/** 線の形：SVG の道（d）と、線の種類の文字の位置（曲線の真ん中） */
export interface MapCurve {
  readonly d: string;
  readonly mid: Point;
}

/** 少し曲げた線：始まりと終わりは点の縁で止める */
function curve(a: Point, b: Point, ra: number, rb: number): MapCurve {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.max(Math.hypot(dx, dy), 1);
  const c = { x: (a.x + b.x) / 2 - (dy / len) * len * BEND, y: (a.y + b.y) / 2 + (dx / len) * len * BEND };
  const toward = (from: Point, to: Point, r: number): Point => {
    const l = Math.max(Math.hypot(to.x - from.x, to.y - from.y), 1);
    return { x: from.x + ((to.x - from.x) / l) * r, y: from.y + ((to.y - from.y) / l) * r };
  };
  const s = toward(a, c, ra);
  const e = toward(b, c, rb);
  const f = (n: number) => n.toFixed(1);
  return {
    d: `M${f(s.x)},${f(s.y)} Q${f(c.x)},${f(c.y)} ${f(e.x)},${f(e.y)}`,
    mid: { x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y },
  };
}

/** 図の一場面（画面の px）：明るくする点・論点の題の置き場・線の形・種類の文字を出す線 */
export interface MapScene {
  /** 明るくする点（明るくする点とその隣。明るくする点が無ければ null＝どれも薄くしない） */
  readonly neighbors: ReadonlySet<number> | null;
  /** 点ごとの題の置き場（章の札・位置の無い点は null） */
  readonly labels: readonly (PlacedLabel | null)[];
  /** 線ごとの形（両端の点の位置が無ければ null） */
  readonly curves: readonly (MapCurve | null)[];
  /** 種類の文字を出す線の番号 */
  readonly edgeLabeled: ReadonlySet<number>;
}

/**
 * 点の画面の位置（at）から、図の一場面を求める。focus は明るくする点（当てた点か、選んだ点）。
 * 論点の題はすべて出す（つながりの多い点から。当てても動かないよう、優先は数だけ）。
 * 線の種類の文字は、明るい線（focus の線）の関連だけで、点・札・出した題に重なるものは出さない
 */
export function mapScene(
  nodes: readonly MapNode[],
  edges: readonly MapEdge[],
  at: readonly Point[],
  focus: number | null,
  frame: { readonly width: number; readonly height: number },
): MapScene {
  const degree = nodes.map(() => 0);
  const neighbors: Set<number> | null = focus === null ? null : new Set([focus]);
  for (const e of edges) {
    degree[e.from] = (degree[e.from] ?? 0) + 1;
    degree[e.to] = (degree[e.to] ?? 0) + 1;
    if (e.from === focus) neighbors?.add(e.to);
    if (e.to === focus) neighbors?.add(e.from);
  }
  // 点と札の箱（題が避ける）
  const shapes = nodes.map((n, i): Box | null => {
    const p = at[i];
    if (!p) return null;
    const w = n.kind === 'chapter' ? tagWidth(n.label) / 2 : issueRadius(n.weight);
    const h = n.kind === 'chapter' ? TAG_H / 2 : issueRadius(n.weight);
    return { left: p.x - w, top: p.y - h, right: p.x + w, bottom: p.y + h };
  });
  const labels = placeLabels(
    nodes.map((n, i) => {
      const p = at[i];
      if (!p || n.kind === 'chapter') return null;
      return {
        x: p.x,
        y: p.y,
        r: issueRadius(n.weight),
        width: textWidth(pointLabel(n.label), LABEL_FONT) + 4,
        height: LABEL_H,
        rank: degree[i] ?? 0,
      };
    }),
    shapes,
    frame,
    LABEL_GAP,
  );
  const curves = edges.map((e) => {
    const a = at[e.from];
    const b = at[e.to];
    const na = nodes[e.from];
    const nb = nodes[e.to];
    if (!a || !b || !na || !nb) return null;
    return curve(a, b, edgeRadius(na) + 2, edgeRadius(nb) + (DIRECTED[e.type] ? 4 : 2));
  });
  const edgeLabeled = pickLabels(
    edges.map((e, i): LabelCandidate | null => {
      const mid = curves[i]?.mid;
      if (!mid || e.type === 'chapter' || focus === null || (e.from !== focus && e.to !== focus)) return null;
      const w = textWidth(LINK_LABELS[e.type], EDGE_FONT) + 4;
      return { box: { left: mid.x - w / 2, top: mid.y - 4 - EDGE_FONT, right: mid.x + w / 2, bottom: mid.y }, rank: 0 };
    }),
    [...shapes.flatMap((b) => (b ? [b] : [])), ...labels.flatMap((l) => (l ? [l.box] : []))],
  );
  return { neighbors, labels, curves, edgeLabeled };
}
