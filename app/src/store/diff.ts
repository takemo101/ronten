// 変わった資料の差分（読み終えた版 → 今の版）。行番号は今の版のもの（根拠に、そのまま書ける）。
type Op = { readonly t: ' ' | '+' | '-'; readonly text: string; readonly line: number | null };

/** 真ん中（前後の同じ行を除いた部分）が、この大きさを超えたら、全部を入れ替えとして出す */
const MAX_CELLS = 4_000_000;
const CONTEXT = 2;

function middleOps(a: readonly string[], b: readonly string[], bStart: number): Op[] {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS || n === 0 || m === 0) {
    return [
      ...a.map((text) => ({ t: '-' as const, text, line: null })),
      ...b.map((text, j) => ({ t: '+' as const, text, line: bStart + j })),
    ];
  }
  // 最長共通部分列（後ろから）
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] =
        a[i] === b[j]
          ? (lcs[(i + 1) * w + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * w + j] ?? 0, lcs[i * w + j + 1] ?? 0);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: ' ', text: b[j] ?? '', line: bStart + j });
      i++;
      j++;
    } else if ((lcs[(i + 1) * w + j] ?? 0) >= (lcs[i * w + j + 1] ?? 0))
      ops.push({ t: '-', text: a[i++] ?? '', line: null });
    else {
      ops.push({ t: '+', text: b[j] ?? '', line: bStart + j });
      j++;
    }
  }
  while (i < n) ops.push({ t: '-', text: a[i++] ?? '', line: null });
  while (j < m) {
    ops.push({ t: '+', text: b[j] ?? '', line: bStart + j });
    j++;
  }
  return ops;
}

/** 差分の行（変わったところの前後 2 行つき）。同じなら空 */
export function lineDiff(before: readonly string[], after: readonly string[]): string[] {
  let pre = 0;
  while (pre < before.length && pre < after.length && before[pre] === after[pre]) pre++;
  let suf = 0;
  while (
    suf < before.length - pre &&
    suf < after.length - pre &&
    before[before.length - 1 - suf] === after[after.length - 1 - suf]
  )
    suf++;
  const ops: Op[] = [
    ...after.slice(0, pre).map((text, k) => ({ t: ' ' as const, text, line: k + 1 })),
    ...middleOps(before.slice(pre, before.length - suf), after.slice(pre, after.length - suf), pre + 1),
    ...after.slice(after.length - suf).map((text, k) => ({ t: ' ' as const, text, line: after.length - suf + k + 1 })),
  ];
  const keep = new Uint8Array(ops.length);
  ops.forEach((op, k) => {
    if (op.t === ' ') return;
    for (let c = Math.max(0, k - CONTEXT); c <= Math.min(ops.length - 1, k + CONTEXT); c++) keep[c] = 1;
  });
  const out: string[] = [];
  let gap = false;
  ops.forEach((op, k) => {
    if (!keep[k]) {
      gap = true;
      return;
    }
    if (gap || out.length === 0) out.push('…');
    gap = false;
    out.push(`${op.t} ${op.line === null ? '    ' : String(op.line).padStart(4)}| ${op.text}`);
  });
  return out;
}
