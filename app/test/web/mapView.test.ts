// 図の見え方（web/mapView.ts）：意味の拡大と、重なる題を出さない選び方。
import { describe, expect, it } from 'vitest';
import { type Box, pickLabels, toScreen } from '../../src/web/mapView';

/** 点の下に置く、幅 w・高さ 14 の題の箱 */
const below = (p: { x: number; y: number }, w: number): Box => ({
  left: p.x - w / 2,
  top: p.y + 10,
  right: p.x + w / 2,
  bottom: p.y + 24,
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
