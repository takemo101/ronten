// 関連の図の配置：簡単な力学（Fruchterman–Reingold）。乱数を使わず、円の上の決まった位置から始めるので、同じ入力なら同じ結果になる。

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface LayoutSize {
  readonly width: number;
  readonly height: number;
  /** 縁から離す幅（点と文字が切れないように） */
  readonly margin: number;
}

const ROUNDS = 150;
/** 中心へ引く強さ（中心からの距離に比例） */
const GRAVITY = 1.5;

/** 点 n 個と、線（点の番号の組）から、点の位置を求める */
export function layoutGraph(
  count: number,
  edges: readonly { readonly from: number; readonly to: number }[],
  size: LayoutSize,
): Point[] {
  const { width, height, margin } = size;
  const cx = width / 2;
  const cy = height / 2;
  if (count === 0) return [];
  if (count === 1) return [{ x: cx, y: cy }];

  const radius = Math.min(width, height) / 2 - margin;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    xs[i] = cx + radius * Math.cos(angle);
    ys[i] = cy + radius * Math.sin(angle);
  }

  // 理想の距離：面積を点の数で分けた 1 辺の半分（そのままだと、点の少ない図で点が枠の隅へ押し出される）
  const k = Math.sqrt(((width - 2 * margin) * (height - 2 * margin)) / count) / 2;
  const dx = new Float64Array(count);
  const dy = new Float64Array(count);
  let temperature = Math.min(width, height) / 8;
  const cooling = temperature / ROUNDS;

  for (let round = 0; round < ROUNDS; round++) {
    dx.fill(0);
    dy.fill(0);
    // 退け合う力（どの 2 点も）
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        let ddx = (xs[i] ?? 0) - (xs[j] ?? 0);
        let ddy = (ys[i] ?? 0) - (ys[j] ?? 0);
        let d = Math.hypot(ddx, ddy);
        if (d < 0.01) {
          // 重なった点は、番号で決まる向きに離す
          ddx = Math.cos(i + j);
          ddy = Math.sin(i + j);
          d = 1;
        }
        const force = (k * k) / d;
        const fx = (ddx / d) * force;
        const fy = (ddy / d) * force;
        dx[i] = (dx[i] ?? 0) + fx;
        dy[i] = (dy[i] ?? 0) + fy;
        dx[j] = (dx[j] ?? 0) - fx;
        dy[j] = (dy[j] ?? 0) - fy;
      }
    }
    // 引き合う力（線でつながった 2 点）
    for (const e of edges) {
      const ddx = (xs[e.from] ?? 0) - (xs[e.to] ?? 0);
      const ddy = (ys[e.from] ?? 0) - (ys[e.to] ?? 0);
      const d = Math.max(Math.hypot(ddx, ddy), 0.01);
      const force = (d * d) / k;
      const fx = (ddx / d) * force;
      const fy = (ddy / d) * force;
      dx[e.from] = (dx[e.from] ?? 0) - fx;
      dy[e.from] = (dy[e.from] ?? 0) - fy;
      dx[e.to] = (dx[e.to] ?? 0) + fx;
      dy[e.to] = (dy[e.to] ?? 0) + fy;
    }
    // 中心へ引く力（つながりの無い点が枠の縁に貼りつかないように）
    for (let i = 0; i < count; i++) {
      dx[i] = (dx[i] ?? 0) - ((xs[i] ?? cx) - cx) * GRAVITY;
      dy[i] = (dy[i] ?? 0) - ((ys[i] ?? cy) - cy) * GRAVITY;
    }
    // 動かす（温度で一歩を抑え、枠の中に留める）
    for (let i = 0; i < count; i++) {
      const mx = dx[i] ?? 0;
      const my = dy[i] ?? 0;
      const len = Math.hypot(mx, my);
      if (len > 0) {
        const step = Math.min(len, temperature);
        xs[i] = (xs[i] ?? 0) + (mx / len) * step;
        ys[i] = (ys[i] ?? 0) + (my / len) * step;
      }
      xs[i] = Math.min(width - margin, Math.max(margin, xs[i] ?? 0));
      ys[i] = Math.min(height - margin, Math.max(margin, ys[i] ?? 0));
    }
    temperature = Math.max(temperature - cooling, 0.5);
  }
  // 枠いっぱいに広げる（中心へ引く力で寄った形を、縦横それぞれ枠の内側に合わせる。点が重なりにくく、文字が読める）
  const stretch = (vs: Float64Array, size: number, mid: number) => {
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const v of vs) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (hi - lo < 1) return vs.map(() => mid);
    return vs.map((v) => margin + ((v - lo) / (hi - lo)) * (size - 2 * margin));
  };
  const fx = stretch(xs, width, cx);
  const fy = stretch(ys, height, cy);
  return Array.from({ length: count }, (_, i) => ({ x: fx[i] ?? cx, y: fy[i] ?? cy }));
}
