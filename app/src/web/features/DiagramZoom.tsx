// 図（Mermaid）の拡大：全画面のダイアログで、拡大・縮小・移動（ドラッグ・ホイール・2 本指）・「全体を表示」。Esc で閉じる（dialog の標準）。
// 操作感はまとめの図（IssueMap.tsx）と同じ。図は本文に描いた SVG（無害化したもの）の写しを、CSS の transform で動かす。
import { Minus, Plus } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Point } from '../graphLayout';
import type { Transform } from '../mapView';
import { Dialog } from './Dialog';

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
/** 全体を表示するときの周りの余白（px） */
const FIT_MARGIN = 24;
/** 開いたとき、全体を表示するとこれより小さくなる図（狭い画面の横長の図）は、元の大きさで頭から見せる（文字が読める） */
const READABLE = 0.5;

/** SVG の元の大きさ（viewBox の幅と高さ。無ければ null） */
export function naturalSize(svg: SVGSVGElement): { readonly width: number; readonly height: number } | null {
  const [, , width, height] = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  return width && height && width > 0 && height > 0 ? { width, height } : null;
}

export function DiagramZoom({ svg, onClose }: { readonly svg: SVGSVGElement; readonly onClose: () => void }) {
  const port = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const size = naturalSize(svg) ?? { width: 800, height: 600 };
  const [t, setT] = useState<Transform>({ k: 1, x: 0, y: 0 });

  /**
   * 全体を表示：枠に収まる倍率で真ん中に（小さい図は元の大きさの 2 倍まで）。`opening` のときは、それでは小さすぎる図を
   * 元の大きさで頭（左上）から見せる
   */
  const showWhole = (opening = false) => {
    const r = port.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return;
    const k = Math.min(
      2,
      Math.max(ZOOM_MIN, Math.min((r.width - FIT_MARGIN * 2) / size.width, (r.height - FIT_MARGIN * 2) / size.height)),
    );
    if (opening && k < READABLE) {
      setT({
        k: 1,
        x: size.width < r.width ? (r.width - size.width) / 2 : FIT_MARGIN,
        y: size.height < r.height ? (r.height - size.height) / 2 : FIT_MARGIN,
      });
      return;
    }
    setT({ k, x: (r.width - size.width * k) / 2, y: (r.height - size.height * k) / 2 });
  };
  const wholeRef = useRef(showWhole);
  wholeRef.current = showWhole;

  // 開いたら、図の写しを置いて全体を表示
  useLayoutEffect(() => {
    stage.current?.replaceChildren(svg.cloneNode(true));
    wholeRef.current(true);
  }, [svg]);

  /** 画面の位置（client）を、枠の中の位置に */
  const local = (clientX: number, clientY: number): Point => {
    const r = port.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };
  const zoomAt = (p: Point, factor: number) =>
    setT((cur) => {
      const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, cur.k * factor));
      return { k, x: p.x - ((p.x - cur.x) * k) / cur.k, y: p.y - ((p.y - cur.y) * k) / cur.k };
    });
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  const localRef = useRef(local);
  localRef.current = local;

  // ホイール（トラックパッドのピンチも ctrl つきのホイールで届く）。ページを動かさないよう passive にしない
  useEffect(() => {
    const el = port.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(localRef.current(e.clientX, e.clientY), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ドラッグで移動・2 本指で拡大縮小
  const pointers = useRef(new Map<number, Point>());
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e.clientX, e.clientY));
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = local(e.clientX, e.clientY);
    const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const before = Math.max(Math.hypot(prev.x - other.x, prev.y - other.y), 1);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      zoomAt({ x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 }, after / before);
    } else {
      setT((cur) => ({ ...cur, x: cur.x + next.x - prev.x, y: cur.y + next.y - prev.y }));
    }
    pointers.current.set(e.pointerId, next);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
  };

  const center = (): Point => {
    const r = port.current?.getBoundingClientRect();
    return { x: (r?.width ?? 0) / 2, y: (r?.height ?? 0) / 2 };
  };
  return (
    <Dialog title="図" variant="full" onClose={onClose}>
      <div className="zoom">
        <div className="zoom-tools">
          <span className="map-zoom">
            <button
              type="button"
              className="icon-btn"
              aria-label="拡大"
              title="拡大"
              onClick={() => zoomAt(center(), 1.25)}
            >
              <Plus className="ic-s" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="縮小"
              title="縮小"
              onClick={() => zoomAt(center(), 0.8)}
            >
              <Minus className="ic-s" aria-hidden="true" />
            </button>
            <button type="button" className="btn second compact" onClick={() => showWhole()}>
              全体を表示
            </button>
          </span>
          <span className="num small muted zoom-rate">{Math.round(t.k * 100)}%</span>
        </div>
        <div
          ref={port}
          className="zoom-port"
          role="img"
          aria-label="拡大した図（ドラッグで移動・ホイールで拡大縮小）"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div
            ref={stage}
            className="zoom-stage"
            style={{
              width: size.width,
              height: size.height,
              transform: `translate(${t.x}px, ${t.y}px) scale(${t.k})`,
            }}
          />
        </div>
      </div>
    </Dialog>
  );
}
