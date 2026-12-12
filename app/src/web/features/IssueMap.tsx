// まとめの「図」：論点と章を点に、論点どうしの関連（関連・前提・置き換え）と章の所属を線に（SVG を React の要素で描く。文字は文字で）。
// 論点の点の形で結論の進み具合（まだ＝白抜きの丸・案＝芯のある丸・確定＝塗った丸・見直し＝朱のひし形）。章は札。
// 拡大・縮小は「意味の拡大」：変わるのは点どうしの距離だけで、丸・文字・線・札は画面の px のまま（拡大するほど間が開き、隠れていた題が出る）。
// 点に当てる・選ぶと、その点と隣だけを明るく。ホイール・ピンチ・＋−で拡大縮小、ドラッグで移動、「全体を表示」で戻す。
// 論点の点を押すと小窓（結論の進み具合・結論・関係する論点の数）→「論点を見る ›」。章の札を押すと、その章で絞った論点の一覧へ。
import { ChevronRight, Minus, Plus } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { LINK_LABELS, type View, type ViewIssue } from '../../shared/model';
import { useRontenStore } from '../context';
import { layoutGraph, type Point } from '../graphLayout';
import { issueMap, type MapEdge, type MapNode } from '../issueMap';
import { type ConclusionMark, chapterLabel, conclusionMark } from '../issues';
import {
  type Box,
  type LabelCandidate,
  type PlacedLabel,
  pickLabels,
  placeLabels,
  type Transform,
  toScreen,
} from '../mapView';
import { Dialog } from './Dialog';
import { AiText } from './parts';

/** 測る前（と測れない環境）の図の大きさ（px。viewBox も同じにして、1 単位を画面の 1 px にする） */
const DEFAULT_SIZE = { width: 960, height: 600 } as const;
const ZOOM_MIN = 0.4;
const ZOOM_MAX = 6;
/** 線の曲げ具合（線の長さに対する、横へのずれ） */
const BEND = 0.12;
/** 章の札の高さ・字の大きさ・字間（em） */
const TAG_H = 22;
const TAG_FONT = 12;
const TAG_TRACK = 0.04;
/** 論点の題の字の大きさ・行の高さ・点から離す幅・出す字数 */
const LABEL_FONT = 12;
const LABEL_H = 15;
const LABEL_GAP = 4;
const LABEL_CHARS = 14;
const EDGE_FONT = 11;
/** 図の上の操作の帯の高さ（点をその下に並べる） */
const TOOLS_H = 40;
/** 背景の点の格子の間隔（拡大に合わせて動き、この幅の 1〜2 倍に収める） */
const GRID = 20;

/** 結論の進み具合の言い方（図の凡例と小窓） */
export const MAP_MARK_LABELS: Readonly<Record<ConclusionMark, string>> = {
  none: 'まだ',
  proposed: '案',
  approved: '確定',
  review: '見直し',
};
const MARKS: readonly ConclusionMark[] = ['none', 'proposed', 'approved', 'review'];

/** 線の形で種類を示す（色だけに頼らない）。向きのある関係（前提・置き換え）には矢印 */
const EDGE_DASH: Readonly<Record<MapEdge['type'], string | undefined>> = {
  relates: undefined,
  premise: '1 3',
  supersedes: '8 4',
  chapter: '2 3',
};
const DIRECTED: Readonly<Record<MapEdge['type'], boolean>> = {
  relates: false,
  premise: true,
  supersedes: true,
  chapter: false,
};

const WHOLE: Transform = { k: 1, x: 0, y: 0 };

/** 点の半径：スレッドと決定の数で少しだけ大きく（上限あり） */
const issueRadius = (weight: number): number => 7 + Math.min(5, Math.sqrt(weight) * 1.5);
/** 文字の幅のおおよそ（全角は 1 字、半角は 0.6 字。字間 track は em） */
const textWidth = (text: string, size: number, track = 0): number =>
  [...text].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0xff ? size : size * 0.6) + size * track, 0);
const tagWidth = (label: string): number => textWidth(label, TAG_FONT, TAG_TRACK) + 16;
const edgeRadius = (n: MapNode): number => (n.kind === 'issue' ? issueRadius(n.weight) : TAG_H / 2 + 2);
const short = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** 少し曲げた線：始まりと終わりは点の縁で止める。文字の位置（曲線の真ん中）も返す */
function curve(a: Point, b: Point, ra: number, rb: number): { d: string; mid: Point } {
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

export function IssueMap({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const [selected, setSelected] = useState<string | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  const [t, setT] = useState<Transform>(WHOLE);
  const [size, setSize] = useState<{ width: number; height: number }>(DEFAULT_SIZE);
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);

  const { nodes, edges } = issueMap(view);
  // 配置は、点と線の形と図の大きさが変わったときだけ求め直す（3 秒ごとの読み直しでは動かさない）
  const shape = `${size.width}x${size.height}|${nodes.map((n) => n.id).join(',')}|${edges.map((e) => `${e.from}>${e.to}`).join(',')}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 形（shape）が同じなら、同じ配置
  const points = useMemo(
    () =>
      layoutGraph(nodes.length, edges, { width: size.width, height: size.height - TOOLS_H, margin: 48 }).map((p) => ({
        x: p.x,
        y: p.y + TOOLS_H,
      })),
    [shape],
  );
  const at = points.map((p) => toScreen(p, t));
  // 明るくする点：当てた点。無ければ選んだ点（その点と隣の点・線だけ明るく、ほかは薄く）
  const selectedIndex = nodes.findIndex((n) => n.id === selected);
  const focus = hot ?? (selectedIndex >= 0 ? selectedIndex : null);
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
  // 論点の題はすべて出す：つながりの多い点から、下・上・右・左のうち重ならない所へ（当てても動かないよう、優先は数だけ）
  const labels = placeLabels(
    nodes.map((n, i) => {
      const p = at[i];
      if (!p || n.kind === 'chapter') return null;
      return {
        x: p.x,
        y: p.y,
        r: issueRadius(n.weight),
        width: textWidth(short(n.label, LABEL_CHARS), LABEL_FONT) + 4,
        height: LABEL_H,
        rank: degree[i] ?? 0,
      };
    }),
    shapes,
    size,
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
  // 線の種類の文字：明るい線（当てた・選んだ点の線）の関連だけ。点・札・出した題に重なるものは出さない
  const edgeLabeled = pickLabels(
    edges.map((e, i): LabelCandidate | null => {
      const mid = curves[i]?.mid;
      if (!mid || e.type === 'chapter' || focus === null || (e.from !== focus && e.to !== focus)) return null;
      const w = textWidth(LINK_LABELS[e.type], EDGE_FONT) + 4;
      return { box: { left: mid.x - w / 2, top: mid.y - 4 - EDGE_FONT, right: mid.x + w / 2, bottom: mid.y }, rank: 0 };
    }),
    [...shapes.flatMap((b) => (b ? [b] : [])), ...labels.flatMap((l) => (l ? [l.box] : []))],
  );

  // 図の大きさを、枠に合わせる（文字が画面の px のまま読めるように）
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      if (width > 0 && height > 0) setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** 画面の位置（client）を、図の座標（viewBox）に */
  const toView = (clientX: number, clientY: number): Point => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return { x: size.width / 2, y: size.height / 2 };
    return {
      x: ((clientX - rect.left) / rect.width) * size.width,
      y: ((clientY - rect.top) / rect.height) * size.height,
    };
  };
  const zoomAt = (p: Point, factor: number) =>
    setT((cur) => {
      const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, cur.k * factor));
      return { k, x: p.x - ((p.x - cur.x) * k) / cur.k, y: p.y - ((p.y - cur.y) * k) / cur.k };
    });
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  const toViewRef = useRef(toView);
  toViewRef.current = toView;

  // ホイール（トラックパッドのピンチも ctrl つきのホイールで届く）。ページを動かさないよう passive にしない
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(toViewRef.current(e.clientX, e.clientY), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ドラッグで移動・2 本指で拡大縮小（点の上で押したときは動かさない）
  const pointers = useRef(new Map<number, Point>());
  const moved = useRef(false);
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.target instanceof Element && e.target.closest('.map-node')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, toView(e.clientX, e.clientY));
    moved.current = false;
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = toView(e.clientX, e.clientY);
    const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const before = Math.max(Math.hypot(prev.x - other.x, prev.y - other.y), 1);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      zoomAt({ x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 }, after / before);
    } else {
      setT((cur) => ({ ...cur, x: cur.x + next.x - prev.x, y: cur.y + next.y - prev.y }));
    }
    if (Math.hypot(next.x - prev.x, next.y - prev.y) > 0.5) moved.current = true;
    pointers.current.set(e.pointerId, next);
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const was = pointers.current.delete(e.pointerId);
    // 何もないところを（動かさずに）押したら、選ぶのをやめる
    if (was && !moved.current && pointers.current.size === 0) setSelected(null);
  };

  const center = { x: size.width / 2, y: size.height / 2 };
  const issue = selected ? view.issues.find((i) => i.id === selected) : undefined;
  const press = (n: MapNode) => {
    if (n.kind === 'chapter') {
      const s = store.getState();
      s.setFilter({ chapter: n.chapter, show: 'all' });
      s.setIssuesView('list');
      s.go('issues');
    } else setSelected(n.id);
  };
  // 背景の点の格子：拡大に合わせて間隔を変え、細かくなりすぎたら半分の数に（いつも GRID の 1〜2 倍）
  let grid = GRID * t.k;
  while (grid < GRID) grid *= 2;
  while (grid >= GRID * 2) grid /= 2;
  const issueCount = nodes.filter((n) => n.kind === 'issue').length;
  const linkCount = edges.filter((e) => e.type !== 'chapter').length;

  if (issueCount === 0) return <p className="muted">まだ論点がありません。</p>;
  return (
    <div className="map-wrap">
      <div className="map-box" ref={box}>
        {/* biome-ignore lint/a11y/useSemanticElements: SVG の中身（点のボタン）をまとめる。fieldset は SVG に置けない */}
        <svg
          ref={svg}
          className="map-svg"
          viewBox={`0 0 ${size.width} ${size.height}`}
          role="group"
          aria-label={`論点のつながりの図：論点 ${issueCount}・章 ${nodes.length - issueCount}・関連 ${linkCount}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <pattern
              id="map-dots"
              x={t.x.toFixed(1)}
              y={t.y.toFixed(1)}
              width={grid.toFixed(2)}
              height={grid.toFixed(2)}
              patternUnits="userSpaceOnUse"
            >
              <circle cx="1" cy="1" r="0.9" className="map-dot" />
            </pattern>
            <marker
              id="map-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M0,1.5 L9,5 L0,8.5 z" className="map-arrow" />
            </marker>
          </defs>
          <rect width="100%" height="100%" fill="url(#map-dots)" />
          <g className="map-scene">
            {edges.map((e, i) => {
              const c = curves[i];
              const na = nodes[e.from];
              const nb = nodes[e.to];
              if (!c || !na || !nb) return null;
              const lit = neighbors ? e.from === focus || e.to === focus : null;
              return (
                <g
                  key={`${e.from}>${e.to}>${e.type}`}
                  className="map-edge"
                  data-type={e.type}
                  data-lit={lit === true ? '' : undefined}
                  data-dim={lit === false ? '' : undefined}
                >
                  {e.type === 'chapter' ? null : (
                    <title>{`「${na.label}」→「${nb.label}」：${LINK_LABELS[e.type]}（${e.note}）`}</title>
                  )}
                  <path
                    d={c.d}
                    strokeDasharray={EDGE_DASH[e.type]}
                    markerEnd={DIRECTED[e.type] ? 'url(#map-arrow)' : undefined}
                  />
                  {edgeLabeled.has(i) && e.type !== 'chapter' ? (
                    <text x={c.mid.x} y={c.mid.y - 4} textAnchor="middle" className="map-edge-label">
                      {LINK_LABELS[e.type]}
                    </text>
                  ) : null}
                </g>
              );
            })}
            {nodes.map((n, i) => {
              const p = at[i];
              if (!p) return null;
              return (
                <MapPoint
                  key={n.id}
                  node={n}
                  at={p}
                  label={labels[i] ?? null}
                  selected={n.id === selected}
                  dim={neighbors ? !neighbors.has(i) : false}
                  onHot={(on) => setHot(on ? i : (h) => (h === i ? null : h))}
                  onPress={() => press(n)}
                />
              );
            })}
          </g>
        </svg>
        <div className="map-tools">
          <span className="map-zoom">
            <button
              type="button"
              className="icon-btn"
              aria-label="拡大"
              title="拡大"
              onClick={() => zoomAt(center, 1.25)}
            >
              <Plus className="ic-s" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="縮小"
              title="縮小"
              onClick={() => zoomAt(center, 0.8)}
            >
              <Minus className="ic-s" aria-hidden="true" />
            </button>
            <button type="button" className="btn second compact" onClick={() => setT(WHOLE)}>
              全体を表示
            </button>
          </span>
        </div>
      </div>
      {issue ? (
        <MapDetail
          view={view}
          issue={issue}
          onOpen={() => store.getState().openIssue(issue.id)}
          onClose={() => {
            // 閉じたら、押した点へフォーカスを戻す
            const id = issue.id;
            setSelected(null);
            svg.current?.querySelector<SVGGElement>(`[data-id="${id}"]`)?.focus();
          }}
        />
      ) : null}
      <p className="map-legend small muted">
        <span className="legend-item">結論</span>
        {MARKS.map((m) => (
          <span key={m} className="legend-item">
            <svg className="legend-shape" viewBox="0 0 14 14" aria-hidden="true" data-mark={m}>
              <Shape mark={m} x={7} y={7} r={5} />
            </svg>
            {MAP_MARK_LABELS[m]}
          </span>
        ))}
        <span className="legend-item">
          <span className="legend-tag">章</span>
        </span>
        <span className="legend-item">線：実線＝関連・点線＝前提（→）・破線＝置き換え（→）</span>
      </p>
    </div>
  );
}

/** 結論の進み具合の形：まだ＝白抜きの丸・案＝芯のある丸・確定＝塗った丸・見直し＝ひし形 */
function Shape({
  mark,
  x,
  y,
  r,
}: {
  readonly mark: ConclusionMark;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}) {
  if (mark === 'review') {
    const d = r * 1.25;
    return <path className="map-disc" d={`M${x},${y - d} L${x + d},${y} L${x},${y + d} L${x - d},${y} z`} />;
  }
  return (
    <>
      <circle className="map-disc" cx={x} cy={y} r={r} />
      {mark === 'proposed' ? <circle className="map-core" cx={x} cy={y} r={r * 0.4} /> : null}
    </>
  );
}

function MapPoint({
  node,
  at,
  label,
  selected,
  dim,
  onHot,
  onPress,
}: {
  readonly node: MapNode;
  readonly at: Point;
  /** 題の置き場所（章の札は null） */
  readonly label: PlacedLabel | null;
  readonly selected: boolean;
  readonly dim: boolean;
  readonly onHot: (on: boolean) => void;
  readonly onPress: () => void;
}) {
  const name =
    node.kind === 'issue'
      ? `${node.label}（結論：${MAP_MARK_LABELS[node.mark]}）`
      : `章「${node.label}」の論点を一覧で見る`;
  const r = node.kind === 'issue' ? issueRadius(node.weight) : 0;
  const w = node.kind === 'chapter' ? tagWidth(node.label) : 0;
  return (
    // biome-ignore lint/a11y/useSemanticElements: SVG の中には button を置けない
    <g
      className="map-node"
      role="button"
      tabIndex={0}
      aria-label={name}
      aria-pressed={node.kind === 'issue' ? selected : undefined}
      data-id={node.id}
      data-kind={node.kind}
      data-mark={node.kind === 'issue' ? node.mark : undefined}
      data-selected={selected ? '' : undefined}
      data-dim={dim ? '' : undefined}
      onMouseEnter={() => onHot(true)}
      onMouseLeave={() => onHot(false)}
      onFocus={() => onHot(true)}
      onBlur={() => onHot(false)}
      onClick={onPress}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPress();
        }
      }}
    >
      {node.kind === 'chapter' ? (
        <>
          <rect x={at.x - w / 2} y={at.y - TAG_H / 2} width={w} height={TAG_H} rx={TAG_H / 2} />
          <text x={at.x} y={at.y + 4} textAnchor="middle" className="map-tag-text">
            {node.label}
          </text>
        </>
      ) : (
        <>
          <title>{node.label}</title>
          {/* 押せる広さ（見えない）と、当てた・選んだときの柔らかい光 */}
          <circle className="map-hit" cx={at.x} cy={at.y} r={r + 10} />
          <circle className="map-halo" cx={at.x} cy={at.y} r={r + 6} />
          <Shape mark={node.mark} x={at.x} y={at.y} r={r} />
          {label !== null ? (
            <text x={label.x} y={label.baseline} textAnchor="middle" className="map-label">
              {short(node.label, LABEL_CHARS)}
            </text>
          ) : null}
        </>
      )}
    </g>
  );
}

/** 選んだ論点の中身（小窓。ID は出さない）：結論の進み具合・章・結論・関係する論点の数と「論点を見る ›」 */
function MapDetail({
  view,
  issue,
  onOpen,
  onClose,
}: {
  readonly view: View;
  readonly issue: ViewIssue;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}) {
  const c = issue.conclusion;
  const mark = conclusionMark(issue);
  return (
    <Dialog title={issue.title} dismissOutside onClose={onClose}>
      <div className="map-detail">
        <p className="small">
          <svg className="legend-shape" viewBox="0 0 14 14" aria-hidden="true" data-mark={mark}>
            <Shape mark={mark} x={7} y={7} r={5} />
          </svg>
          結論：{MAP_MARK_LABELS[mark]}
          {issue.chapter === null ? null : `・章：${chapterLabel(issue.chapter)}`}
        </p>
        {c && c.state !== 'rejected' ? <AiText view={view} text={c.text} className="small" /> : null}
        {issue.links.length > 0 ? <p className="small muted">関係する論点 {issue.links.length}</p> : null}
        <button type="button" className="jump" onClick={onOpen}>
          論点を見る
          <ChevronRight className="ic-s" aria-hidden="true" />
        </button>
      </div>
    </Dialog>
  );
}
