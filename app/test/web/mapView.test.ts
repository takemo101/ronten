// 図の見え方（web/mapView.ts）：意味の拡大と、点の題の置き方（消さない）と、重なる線の文字を出さない選び方。
import { describe, expect, it } from 'vitest';
import type { MapEdge, MapNode } from '../../src/web/issueMap';
import { type Box, mapScene, pickLabels, placeLabels, toScreen } from '../../src/web/mapView';

/** 点の下に置く、幅 w・高さ 14 の題の箱 */
const below = (p: { x: number; y: number }, w: number): Box => ({
  left: p.x - w / 2,
  top: p.y + 10,
  right: p.x + w / 2,
  bottom: p.y + 24,
});

describe('placeLabels', () => {
  it('どの点の題も消さない：下が塞がっていれば上・右・左へ、どこも塞がっていれば下に置く', () => {
    const anchor = (x: number, y: number, rank: number) => ({ x, y, r: 6, width: 80, height: 14, rank });
    const frame = { width: 600, height: 400 };
    // 2 つの点が縦に近い：上の点の題（下）は下の点に当たるので、上へ
    const disc = (x: number, y: number): Box => ({ left: x - 6, top: y - 6, right: x + 6, bottom: y + 6 });
    const [top, bottom] = placeLabels(
      [anchor(100, 100, 0), anchor(100, 124, 1)],
      [disc(100, 100), disc(100, 124)],
      frame,
    );
    expect(bottom?.box.top).toBe(124 + 6 + 4);
    expect(top?.box.bottom).toBe(100 - 6 - 4);
    // 枠の右の縁の点：下・上・右は枠の外にはみ出すので、左へ
    const [edge] = placeLabels([anchor(595, 200, 0)], [], frame);
    expect(edge?.box.right).toBe(595 - 6 - 4);
    // 四方を塞がれても出す（下）
    const wall: Box = { left: 0, top: 0, right: 600, bottom: 400 };
    // 障害物は点と同じ並び（自分の点は避けない）：ほかの何かが全体を塞いでいる
    const [blocked] = placeLabels([anchor(300, 200, 0)], [null, wall], frame);
    expect(blocked?.box.top).toBe(200 + 6 + 4);
  });
});

describe('pickLabels', () => {
  it('重なる題は、優先の高い 1 つだけ出す（同じ優先なら番号の若い方）', () => {
    const a = below({ x: 100, y: 100 }, 80);
    const b = below({ x: 130, y: 104 }, 80);
    const far = below({ x: 400, y: 100 }, 80);
    expect(
      pickLabels([
        { box: a, rank: 1 },
        { box: b, rank: 5 },
        { box: far, rank: 0 },
      ]),
    ).toEqual(new Set([1, 2]));
    expect(
      pickLabels([
        { box: a, rank: 2 },
        { box: b, rank: 2 },
      ]),
    ).toEqual(new Set([0]));
  });

  it('ほかの点に重なる題は出さない。ただし当てた・選んだ点（pinned）の題は出す', () => {
    const label = below({ x: 100, y: 100 }, 80);
    const disc: Box = { left: 110, top: 108, right: 130, bottom: 128 };
    expect(pickLabels([{ box: label, rank: 9 }], [disc])).toEqual(new Set());
    expect(
      pickLabels(
        [
          { box: label, rank: 0, pinned: true },
          { box: label, rank: 9 },
        ],
        [disc],
      ),
    ).toEqual(new Set([0]));
  });

  it('拡大すると点の間だけが開き（題の大きさはそのまま）、重なって隠れていた題が出る', () => {
    const points = [
      { x: 100, y: 100 },
      { x: 140, y: 100 },
    ];
    const shown = (k: number) => {
      const at = points.map((p) => toScreen(p, { k, x: 0, y: 0 }));
      return {
        gap: (at[1]?.x ?? 0) - (at[0]?.x ?? 0),
        shown: pickLabels(at.map((p) => ({ box: below(p, 60), rank: 0 }))),
      };
    };
    expect(shown(1)).toEqual({ gap: 40, shown: new Set([0]) });
    expect(shown(2)).toEqual({ gap: 80, shown: new Set([0, 1]) });
  });
});

describe('mapScene', () => {
  // 論点 2 つ（前提の関係）と章 1 つ（論点 0 の章）。論点の点は重み 0＝半径 7
  const nodes: MapNode[] = [
    { kind: 'issue', id: 'I-1', label: '延滞の扱い', mark: 'none', weight: 0 },
    { kind: 'issue', id: 'I-2', label: '予約の連絡手段', mark: 'proposed', weight: 0 },
    { kind: 'chapter', id: 'chapter:貸出', label: '貸出', chapter: '貸出' },
  ];
  const edges: MapEdge[] = [
    { from: 0, to: 1, type: 'premise', note: '延滞の扱いが決まってから' },
    { from: 2, to: 0, type: 'chapter', note: '' },
  ];
  const at = [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    { x: 200, y: 300 },
  ];
  const frame = { width: 600, height: 400 };

  it('明るくする点が無ければ、どれも薄くせず、線の種類の文字も出さない', () => {
    const scene = mapScene(nodes, edges, at, null, frame);
    expect(scene.neighbors).toBeNull();
    expect(scene.edgeLabeled).toEqual(new Set());
  });

  it('明るくする点と隣を返し、その点の関連の線にだけ種類の文字を出す（章の所属の線には出さない）', () => {
    const scene = mapScene(nodes, edges, at, 0, frame);
    expect(scene.neighbors).toEqual(new Set([0, 1, 2]));
    expect(scene.edgeLabeled).toEqual(new Set([0]));
    expect(mapScene(nodes, edges, at, 1, frame).neighbors).toEqual(new Set([1, 0]));
  });

  it('題は論点の点にだけ置き（章の札には置かない）、位置の無い点は題も線も無い', () => {
    const scene = mapScene(nodes, edges, at, null, frame);
    expect(scene.labels.map((l) => l !== null)).toEqual([true, true, false]);
    const missing = mapScene(nodes, edges, [at[0] ?? { x: 0, y: 0 }], null, frame);
    expect(missing.labels.map((l) => l !== null)).toEqual([true, false, false]);
    expect(missing.curves).toEqual([null, null]);
  });

  it('線は点の縁で止める（向きのある線は、矢印の分だけ手前で）', () => {
    const d = mapScene(nodes, edges, at, null, frame).curves[0]?.d ?? '';
    const [sx, sy, , , ex, ey] = (d.match(/-?\d+(\.\d+)?/gu) ?? []).map(Number);
    // 始まりは点 0 から 7＋2、終わりは点 1 から 7＋4（小数 1 桁に丸めた分だけずれる）
    expect(Math.hypot((sx ?? 0) - 100, (sy ?? 0) - 100)).toBeCloseTo(9, 1);
    expect(Math.hypot((ex ?? 0) - 300, (ey ?? 0) - 100)).toBeCloseTo(11, 1);
  });
});
