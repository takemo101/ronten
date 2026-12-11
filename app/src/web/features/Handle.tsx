// 列の幅のつまみ：引いて変える・矢印のキーで 16px ずつ・ダブルクリックで既定に戻す（覚えるのは呼ぶ側）。
// grow は、どちらへ引くと広がるか（左の列の右の縁は right、右の欄の左の縁は left）。
import { type KeyboardEvent, type PointerEvent, useRef } from 'react';

/** ← → の 1 回 */
const STEP = 16;

export function Handle({
  label,
  width,
  set,
  className,
  grow = 'right',
}: {
  readonly label: string;
  readonly width: () => number;
  /** 新しい幅（null は既定）と、列が並ぶ所の幅 */
  readonly set: (width: number | null, room: number) => void;
  readonly className: string;
  readonly grow?: 'right' | 'left';
}) {
  const start = useRef<{ readonly x: number; readonly w: number; readonly room: number } | null>(null);
  const sign = grow === 'right' ? 1 : -1;
  // 列が並ぶ所の幅（測れない・隠れているときは画面の幅）
  const roomOf = (el: HTMLElement) => el.closest('.three')?.clientWidth || window.innerWidth;
  return (
    // biome-ignore lint/a11y/useSemanticElements: 引いて動かすつまみ（hr は動かせない）。値と矢印のキーは separator の作法
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width())}
      tabIndex={0}
      className={`handle ${className}`}
      title={`${label}（引いて変える・ダブルクリックで戻す）`}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width(), room: roomOf(e.currentTarget) };
      }}
      onPointerMove={(e: PointerEvent<HTMLDivElement>) => {
        const s = start.current;
        if (s) set(s.w + sign * (e.clientX - s.x), s.room);
      }}
      onPointerUp={(e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        start.current = null;
      }}
      onDoubleClick={(e) => set(null, roomOf(e.currentTarget))}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === 'ArrowLeft' ? -STEP : e.key === 'ArrowRight' ? STEP : 0;
        if (step === 0) return;
        e.preventDefault();
        set(width() + sign * step, roomOf(e.currentTarget));
      }}
    />
  );
}
