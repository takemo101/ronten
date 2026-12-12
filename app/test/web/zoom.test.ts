// 図の拡大・移動の計算（web/zoom.ts）：固定点での拡大・2 本指の 1 歩・地の格子と、図の拡大の枠の幾何（開いたときの見え方・枠に入れる）。
import { describe, expect, it } from 'vitest';
import {
  contain,
  type Frame,
  fitTransform,
  gridSpacing,
  openingTransform,
  overflows,
  pinch,
  viewBoxSize,
  zoomAround,
} from '../../src/web/zoom';

/** 図の拡大の枠（DiagramZoom と同じ数） */
const FRAME: Frame = { range: { min: 0.05, max: 8 }, margin: 16 };

describe('拡大と移動', () => {
  it('拡大しても押さえた点は動かない。上下限で止まる', () => {
    const t = { k: 1, x: 40, y: -20 };
    const p = { x: 300, y: 200 };
    const z = zoomAround(t, p, 2, { min: 0.4, max: 6 });
    // 押さえた点の下の図の座標は、拡大の前後で同じ
    expect((p.x - z.x) / z.k).toBeCloseTo((p.x - t.x) / t.k, 9);
    expect((p.y - z.y) / z.k).toBeCloseTo((p.y - t.y) / t.k, 9);
    expect(zoomAround({ k: 5, x: 0, y: 0 }, p, 4, { min: 0.4, max: 6 }).k).toBe(6);
    expect(zoomAround({ k: 0.5, x: 0, y: 0 }, p, 0.1, { min: 0.4, max: 6 }).k).toBe(0.4);
  });

  it('2 本指：指の間の距離の比が倍率、真ん中は前と今の 2 つ', () => {
    const step = pinch({ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 0, y: 0 });
    expect(step.factor).toBe(2);
    expect(step.from).toEqual({ x: 50, y: 0 });
    expect(step.to).toEqual({ x: 100, y: 0 });
    // 指が重なっていても、倍率は有限
    expect(Number.isFinite(pinch({ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 0 }).factor)).toBe(true);
  });

  it('地の格子の間隔は、どの倍率でも元の 1〜2 倍', () => {
    for (const k of [0.05, 0.3, 1, 1.5, 7.9]) {
      const g = gridSpacing(k, 20);
      expect(g).toBeGreaterThanOrEqual(20);
      expect(g).toBeLessThan(40);
    }
  });

  it('SVG の元の大きさは viewBox から。無い・壊れた viewBox は null', () => {
    expect(viewBoxSize('0 0 640 480')).toEqual({ width: 640, height: 480 });
    expect(viewBoxSize('0,0,10,20')).toEqual({ width: 10, height: 20 });
    expect(viewBoxSize(null)).toBeNull();
    expect(viewBoxSize('0 0 0 10')).toBeNull();
  });
});

describe('図の拡大の枠', () => {
  it('開いたときの見え方：どの幅も「全体」か「字が 14px になる倍率」の大きい方（縦は真ん中・はみ出すなら頭から）', () => {
    const port = { width: 1400, height: 800 };
    const wide = { width: 2100, height: 300 };
    expect(fitTransform(port, wide, FRAME).k).toBeCloseTo(1368 / 2100, 3);
    const open = openingTransform(port, wide, 16, 14, FRAME);
    expect(open.k).toBeCloseTo(14 / 16, 3);
    expect(open.x).toBe(16);
    expect(open.y).toBeCloseTo((800 - 300 * open.k) / 2, 3);
    // 狭い枠も同じ決まり：字が読める倍率で、縦は真ん中・横は左から（はみ出す分は全体図と動かして見る）
    const small = openingTransform({ width: 390, height: 700 }, wide, 16, 14, FRAME);
    expect(small.k).toBeCloseTo(14 / 16, 3);
    expect(small.x).toBe(16);
    expect(small.y).toBeCloseTo((700 - 300 * small.k) / 2, 3);
    // 全体も上下の空白を均等に
    const whole = fitTransform({ width: 390, height: 700 }, wide, FRAME);
    expect(whole.y).toBeCloseTo((700 - 300 * whole.k) / 2, 3);
    expect(overflows(port, wide, open)).toBe(true);
    // 道具で倍率を変えたあと：収まる向きは枠の中、はみ出す向きは枠を埋める
    const phone = { width: 390, height: 700 };
    expect(contain(phone, wide, { k: 1, x: 100, y: -120 }, 16)).toEqual({ k: 1, x: 16, y: 16 });
    expect(contain(phone, wide, { k: 1, x: -5000, y: 900 }, 16)).toEqual({
      k: 1,
      x: 390 - 2100 - 16,
      y: 700 - 300 - 16,
    });
    const small400 = { width: 400, height: 200 };
    expect(overflows(port, small400, openingTransform(port, small400, 16, 14, FRAME))).toBe(false);
  });
});
