// 図（Mermaid・draw.io。両方で共用）の拡大：全画面のダイアログ。図は本文に描いた SVG（無害化したもの）の写しを、CSS の transform で動かす。
// - 頭の 1 本の道具の列：題（図の直前の見出し。無ければ「図」）と資料の題｜− ％ ＋｜全体を表示｜100%｜ソース｜閉じる。
// - 動かす：ドラッグ・ホイール（トラックパッドのピンチも）・2 本指（ピンチで拡大・2 本指で移動）・ダブルクリック（ダブルタップ）でその場所を拡大。
//   キー：+ − 0（100%）F（全体）矢印（移動）Esc（閉じる：dialog の標準）。操作感はまとめの図（IssueMap.tsx）と同じ。
// - 開いたとき：どの幅でも「全体」か「字が 14px になる倍率」の大きい方。縦は真ん中（はみ出すなら頭から）、横ははみ出すなら左から。
//   はみ出す分は、全体図と動かして見る。
// - 地はまとめの図と同じ点の格子（動かすと一緒に動く）。図が枠より大きいときは右下に全体図（今見ている枠つき。押すとそこへ）。
// - 最初の 1 回だけ「ドラッグ・ホイールで動かす／拡大」（狭い画面は「ドラッグ・ピンチで動かす／拡大」）の案内（ブラウザに覚える）。「ソース」で図のソース（Mermaid・draw.io の XML。コピーできる）。
import { Check, Code, Copy, Minus, Plus, X } from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Point } from '../graphLayout';
import { browserZoomHint } from '../seen';
import {
  clampScale,
  contain,
  type Frame,
  fitTransform,
  gridSpacing,
  openingTransform,
  overflows,
  pinch,
  type Size,
  scaleAround,
  type Transform,
  viewBoxSize,
  visibleCenter,
  wheelFactor,
  zoomAround,
} from '../zoom';
import { Dialog } from './Dialog';

/** 枠：倍率の上下限と、全体を表示するときの周りの余白（px） */
const FRAME: Frame = { range: { min: 0.05, max: 8 }, margin: 16 };
/** 開いたときに読める字の大きさ（px） */
const READ_PX = 14;
/** これより狭い枠は「狭い画面」（% を省く・案内を指の言い方に・全体図を小さく） */
const NARROW = 600;
/** 矢印のキーで動かす量（px） */
const PAN_STEP = 60;
/** 地の点の間隔（px。拡大に合わせて、この 1〜2 倍に保つ） */
const GRID = 20;
/** 全体図の最大の大きさ（px） */
const MINI_W = 240;
const MINI_H = 120;
/** ダブルタップとみなす間（ms）と距離（px） */
const TAP_MS = 320;
const TAP_PX = 24;

/** キーと操作：拡大・縮小・100%・全体・動かす量（x, y） */
type KeyAction = 'in' | 'out' | 'one' | 'whole' | readonly [number, number];
const KEYS: Readonly<Partial<Record<string, KeyAction>>> = {
  '+': 'in',
  '=': 'in',
  '-': 'out',
  _: 'out',
  '0': 'one',
  f: 'whole',
  F: 'whole',
  ArrowLeft: [PAN_STEP, 0],
  ArrowRight: [-PAN_STEP, 0],
  ArrowUp: [0, PAN_STEP],
  ArrowDown: [0, -PAN_STEP],
};

/** Markdown の図の言葉（```mermaid・```drawio） */
export type DiagramLang = 'mermaid' | 'drawio';

/** 案内を見たか（このブラウザに覚える） */
const hintMemory = browserZoomHint();

/** SVG の元の大きさ（viewBox の幅と高さ。無ければ null） */
export const naturalSize = (svg: SVGSVGElement): Size | null => viewBoxSize(svg.getAttribute('viewBox'));

/** 図の字の大きさ（px。SVG の座標で。読めなければ 16） */
function fontPxOf(svg: Element): number {
  const text = svg.querySelector('text');
  const px = text ? Number.parseFloat(getComputedStyle(text).fontSize) : Number.NaN;
  return Number.isFinite(px) && px > 0 ? px : 16;
}

export function DiagramZoom({
  svg,
  code,
  lang,
  title,
  subtitle,
  onClose,
}: {
  readonly svg: SVGSVGElement;
  /** 図のソース（「ソース」で見せる・コピーする） */
  readonly code: string;
  /** 図の言葉の名前（Mermaid・draw.io。「〜のソース」） */
  readonly lang: string;
  /** 図の直前の見出し（無ければ「図」） */
  readonly title: string;
  /** 資料の題（無ければ null） */
  readonly subtitle: string | null;
  readonly onClose: () => void;
}) {
  const port = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const mini = useRef<HTMLDivElement>(null);
  const size = naturalSize(svg) ?? { width: 800, height: 600 };
  const [t, setT] = useState<Transform>({ k: 1, x: 0, y: 0 });
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const [hint, setHint] = useState(() => !hintMemory.seen());
  const [source, setSource] = useState(false);
  const [copied, setCopied] = useState(false);

  const portSize = (): Size => {
    const r = port.current?.getBoundingClientRect();
    return { width: r?.width ?? 0, height: r?.height ?? 0 };
  };
  const showWhole = () => {
    dismissHint();
    const p = portSize();
    if (p.width > 0 && p.height > 0) setT(fitTransform(p, size, FRAME));
  };
  const zoomAt = (p: Point, factor: number) => setT((cur) => zoomAround(cur, p, factor, FRAME.range));
  /** 見えている図の真ん中を中心に、倍率を k に（道具・キー。図を枠に入れる） */
  const zoomTo = (k: number) => {
    const p = portSize();
    const c = visibleCenter(p, size, t);
    dismissHint();
    setT((cur) => {
      const next = scaleAround(cur, c, k);
      return p.width > 0 ? contain(p, size, next, FRAME.margin) : next;
    });
  };
  const clampK = (k: number) => clampScale(k, FRAME.range);
  const pan = (dx: number, dy: number) => setT((cur) => ({ ...cur, x: cur.x + dx, y: cur.y + dy }));
  const dismissHint = () => {
    if (!hint) return;
    hintMemory.markSeen();
    setHint(false);
  };

  // 開いたら、図の写し（拡大の面と全体図）を置き、開いたときの見え方にする。枠の大きさを追う
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いたときだけ
  useLayoutEffect(() => {
    stage.current?.replaceChildren(svg.cloneNode(true));
    mini.current?.replaceChildren(svg.cloneNode(true));
    const p = portSize();
    setBox(p);
    if (p.width > 0 && p.height > 0) setT(openingTransform(p, size, fontPxOf(svg), READ_PX, FRAME));
    const el = port.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setBox(portSize()));
    observer.observe(el);
    return () => observer.disconnect();
  }, [svg]);

  // 最新の操作（ホイール・キーは effect の中で 1 度だけ登録する）
  const zoomBy = (factor: number) => zoomTo(clampK(t.k * factor));
  const act = useRef({ zoomAt, zoomTo, zoomBy, showWhole, pan, dismissHint });
  act.current = { zoomAt, zoomTo, zoomBy, showWhole, pan, dismissHint };

  // ホイール（トラックパッドのピンチも ctrl つきのホイールで届く）。ページを動かさないよう passive にしない
  useEffect(() => {
    const el = port.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      act.current.dismissHint();
      act.current.zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, wheelFactor(e.deltaY, e.ctrlKey));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // キー：+ − 0 F 矢印（入力欄・修飾キーつきは除く。Esc は dialog の標準）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;
      const key = KEYS[e.key];
      if (!key) return;
      e.preventDefault();
      const a = act.current;
      a.dismissHint();
      if (key === 'in') a.zoomBy(1.25);
      else if (key === 'out') a.zoomBy(0.8);
      else if (key === 'one') a.zoomTo(1);
      else if (key === 'whole') a.showWhole();
      else a.pan(...key);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /** 画面の位置（client）を、枠の中の位置に */
  const local = (clientX: number, clientY: number): Point => {
    const r = port.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };
  // ドラッグで移動・2 本指で拡大と移動・ダブルタップで拡大
  const pointers = useRef(new Map<number, Point>());
  const lastTap = useRef<{ readonly at: number; readonly p: Point } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e.clientX, e.clientY));
    dismissHint();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = local(e.clientX, e.clientY);
    const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      // 2 本指：前の真ん中を中心に拡大し、真ん中が動いた分だけ動かす
      const { factor, from, to } = pinch(prev, next, other);
      setT((cur) => {
        const z = zoomAround(cur, from, factor, FRAME.range);
        return { k: z.k, x: z.x + to.x - from.x, y: z.y + to.y - from.y };
      });
    } else {
      pan(next.x - prev.x, next.y - prev.y);
    }
    pointers.current.set(e.pointerId, next);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (e.pointerType === 'mouse' || e.type === 'pointercancel') return;
    // 指のダブルタップ（マウスは onDoubleClick）
    const p = local(e.clientX, e.clientY);
    const now = e.timeStamp;
    const prev = lastTap.current;
    if (prev && now - prev.at < TAP_MS && Math.hypot(p.x - prev.p.x, p.y - prev.p.y) < TAP_PX) {
      zoomAt(p, 2);
      lastTap.current = null;
    } else lastTap.current = { at: now, p };
  };

  // 全体図：枠に図が収まらないときだけ。今見ている枠を重ね、押した所を真ん中に
  const showMini = box.width > 0 && overflows(box, size, t);
  const narrow = box.width > 0 && box.width < NARROW;
  const ms = Math.min(MINI_W / size.width, MINI_H / size.height) * (narrow ? 0.7 : 1);
  const view = {
    left: (-t.x / t.k) * ms,
    top: (-t.y / t.k) * ms,
    width: (box.width / t.k) * ms,
    height: (box.height / t.k) * ms,
  };
  const goTo = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dx = ((e.clientX - r.left) / Math.max(r.width, 1)) * size.width;
    const dy = ((e.clientY - r.top) / Math.max(r.height, 1)) * size.height;
    setT((cur) => ({ ...cur, x: box.width / 2 - dx * cur.k, y: box.height / 2 - dy * cur.k }));
  };

  // 地の点の格子：拡大に合わせて間隔を変える（いつも GRID の 1〜2 倍）
  const grid = gridSpacing(t.k, GRID);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // 写せないブラウザ：ソースを選んだ形にする（自分でコピーできる）
      const pre = document.querySelector('.zoom-source pre');
      if (pre) window.getSelection()?.selectAllChildren(pre);
    }
  };

  const tools = (
    <div className="zoom-bar" role="toolbar" aria-label="図の道具">
      <span className="zoom-rate-group">
        <button
          type="button"
          className="icon-btn"
          aria-label="縮小"
          title="縮小（−）"
          onClick={() => zoomTo(clampK(t.k * 0.8))}
        >
          <Minus className="ic-s" aria-hidden="true" />
        </button>
        {narrow ? null : <span className="num zoom-rate">{Math.round(t.k * 100)}%</span>}
        <button
          type="button"
          className="icon-btn"
          aria-label="拡大"
          title="拡大（＋）"
          onClick={() => zoomTo(clampK(t.k * 1.25))}
        >
          <Plus className="ic-s" aria-hidden="true" />
        </button>
      </span>
      <button
        type="button"
        className="btn second compact"
        aria-label="全体を表示"
        title="全体を表示（F）"
        onClick={showWhole}
      >
        {narrow ? '全体' : '全体を表示'}
      </button>
      <button type="button" className="btn second compact" title="元の大きさ（0）" onClick={() => zoomTo(1)}>
        100%
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={`${lang} のソースを見る`}
        title={`${lang} のソースを見る`}
        aria-pressed={source}
        onClick={() => setSource(!source)}
      >
        <Code className="ic-s" aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <Dialog title={title} subtitle={subtitle} tools={tools} variant="full" onClose={onClose}>
      <div className="zoom" data-source={source ? '' : undefined}>
        <div
          ref={port}
          className="zoom-port"
          role="img"
          aria-label={`拡大した図：${title}（ドラッグで移動・ホイールで拡大縮小・＋ − 0 F 矢印のキー）`}
          style={
            {
              '--grid': `${grid.toFixed(2)}px`,
              '--grid-x': `${t.x.toFixed(1)}px`,
              '--grid-y': `${t.y.toFixed(1)}px`,
            } as CSSProperties
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(e) => zoomAt(local(e.clientX, e.clientY), 2)}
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
          <div
            className="zoom-mini"
            hidden={!showMini}
            aria-hidden="true"
            title="全体図（押すとそこへ動く）"
            style={{ width: size.width * ms, height: size.height * ms }}
            onPointerDown={(e) => {
              e.stopPropagation();
              goTo(e);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <div
              ref={mini}
              className="zoom-mini-stage"
              style={{ width: size.width, height: size.height, transform: `scale(${ms})` }}
            />
            <span
              className="zoom-mini-view"
              style={{ left: view.left, top: view.top, width: view.width, height: view.height }}
            />
          </div>
          {hint ? (
            <p className="zoom-hint small">
              {narrow ? 'ドラッグ・ピンチで動かす／拡大' : 'ドラッグ・ホイールで動かす／拡大'}
              <button type="button" className="icon-btn" aria-label="案内を閉じる" onClick={dismissHint}>
                <X className="ic-s" aria-hidden="true" />
              </button>
            </p>
          ) : null}
        </div>
        {source ? (
          <section className="zoom-source" aria-label={`${lang} のソース`}>
            <div className="zoom-source-head">
              <span className="small muted">{lang} のソース</span>
              <button type="button" className="btn second compact" onClick={() => void copy()}>
                {copied ? <Check className="ic-s" aria-hidden="true" /> : <Copy className="ic-s" aria-hidden="true" />}
                {copied ? 'コピーしました' : 'コピー'}
              </button>
            </div>
            <pre className="zoom-source-code">
              <code>{code}</code>
            </pre>
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}
