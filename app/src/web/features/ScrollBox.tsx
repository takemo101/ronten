// 横にスクロールする箱（Markdown の表・図）：欄より広い中身は箱の中だけ横に動き、左右に続きがあるときは、その端に影を出す
// （スクロールの端まで行くと消える）。影は枠（.scroll-frame）の ::before・::after で、data-more-left・data-more-right で出す。
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';

export function ScrollBox({
  frame,
  className,
  children,
  inner,
  watch,
  extra,
}: {
  /** 枠（影を出す要素）のクラス */
  readonly frame: string;
  /** スクロールする箱のクラス */
  readonly className: string;
  readonly children?: ReactNode;
  /** スクロールする箱の ref（中身を ref で付けるとき：図） */
  readonly inner?: RefObject<HTMLDivElement | null>;
  /** 変わったら測り直す値（中身を ref で付け替えたとき） */
  readonly watch?: unknown;
  /** 枠の上に重ねるもの（スクロールしない：図の「拡大」） */
  readonly extra?: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const box = inner ?? own;
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, [box]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 中身を付け替えたとき（watch）も測り直す
  useEffect(() => {
    measure();
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, watch]);
  return (
    <div
      className={`scroll-frame ${frame}`}
      data-more-left={edges.left ? '' : undefined}
      data-more-right={edges.right ? '' : undefined}
    >
      <div ref={box} className={className} onScroll={measure}>
        {children}
      </div>
      {extra}
    </div>
  );
}
