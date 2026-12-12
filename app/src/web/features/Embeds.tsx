// Markdown の中の図（```mermaid・```drawio）と数式（`$…$`・`$$…$$`・```math）。描く部品（Mermaid・draw.io・KaTeX）は別のビルドの chunk
// （markdown/diagramChunk.ts・drawioChunk.ts・mathChunk.ts → skills/ronten/public/assets/。vite.assets.config.ts）にし、図・数式が画面に出たときだけ、
// その URL（画面の HTML からの相対 `./assets/…`。サーバーが配る）を動的 import で読む。KaTeX の CSS は <link> で足す。
// 開発（vite の dev）とテストでは src を直に読む（本番のビルドでは、その枝ごと消え、本体に Mermaid・KaTeX が入らない）。
// 描いたもの（無害化した DocumentFragment・DOM で組んだ draw.io の SVG）は ref の要素に付ける（React はその要素の中身を持たない。
// dangerouslySetInnerHTML は使わない）。
// chunk を読めない画面（build の単体 HTML）では読まず、図はコード・数式は書いた文字のまま出す（useChunks）。
import { Maximize2 } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useChunks } from '../context';
import type * as DiagramModule from '../markdown/diagramChunk';
import type * as DrawioModule from '../markdown/drawioChunk';
import type * as MathModule from '../markdown/mathChunk';
import { type DiagramLang, DiagramZoom, naturalSize } from './DiagramZoom';
import { ScrollBox } from './ScrollBox';

type DiagramChunk = typeof DiagramModule;
type DrawioChunk = typeof DrawioModule;
type MathChunk = typeof MathModule;

/** chunk を 1 度だけ読む（失敗したら、次に描くときに読み直す） */
function loader<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null;
  return () => {
    const next = loading ?? load();
    loading = next;
    next.catch(() => {
      if (loading === next) loading = null;
    });
    return next;
  };
}
/** assets/ の chunk の URL（画面の HTML からの相対） */
const assetUrl = (file: string): string => new URL(`./assets/${file}`, document.baseURI).href;

/** CSS を <link> で足し、読み終わるまで待つ（足してあれば、そのまま） */
function loadCss(href: string): Promise<void> {
  if ([...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some((l) => l.href === href))
    return Promise.resolve();
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.onload = () => resolve();
  link.onerror = () => {
    link.remove();
    reject(new Error(`${href} を読めませんでした`));
  };
  document.head.append(link);
  return promise;
}

const loadDiagram = loader<DiagramChunk>(() =>
  import.meta.env.DEV
    ? import('../markdown/diagramChunk')
    : (import(/* @vite-ignore */ assetUrl('diagramChunk.js')) as Promise<DiagramChunk>),
);
const loadDrawio = loader<DrawioChunk>(() =>
  import.meta.env.DEV
    ? import('../markdown/drawioChunk')
    : (import(/* @vite-ignore */ assetUrl('drawioChunk.js')) as Promise<DrawioChunk>),
);

/** 描いた図：置く物と、図の下に添える注記（draw.io の代用・無視した指定） */
interface Picture {
  readonly node: Node;
  readonly notes: readonly string[];
}

/** 図を描く（描けなければ reject。draw.io は理由つきの DrawioError） */
function drawPicture(lang: DiagramLang, code: string, dark: boolean): Promise<Picture> {
  if (lang === 'drawio')
    return loadDrawio()
      .then((m) => m.renderDrawio(code, dark))
      .then((d) => ({ node: d.svg, notes: d.notes }));
  return loadDiagram()
    .then((m) => m.renderDiagram(code, dark))
    .then((frag) => ({ node: frag, notes: [] }));
}

/** 描けなかった図のソースの見せる長さ（draw.io の XML は長い） */
const SOURCE_SHOWN = 3000;

/** 図の言葉の名前（拡大のソース・失敗の表示） */
const LANG_NAMES: Readonly<Record<DiagramLang, string>> = { mermaid: 'Mermaid', drawio: 'draw.io' };
const loadMath = loader<MathChunk>(() =>
  import.meta.env.DEV
    ? import('../markdown/mathChunk')
    : Promise.all([
        import(/* @vite-ignore */ assetUrl('mathChunk.js')) as Promise<MathChunk>,
        loadCss(assetUrl('mathChunk.css')),
      ]).then(([m]) => m),
);

/** 画面の色のモード（`<html data-theme>`。theme.ts が当てる）がダークか。変わったら描き直す */
function subscribeTheme(change: () => void): () => void {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
const useDark = (): boolean =>
  useSyncExternalStore(subscribeTheme, () => document.documentElement.dataset.theme === 'dark');

/** 文書の題（資料の題。図の拡大の頭に添える）。資料の本文を描く所が渡す */
export const DocTitleContext = createContext<string | null>(null);

/**
 * 値が `ms` のあいだ変わらなくなってから返す（最初の値はすぐ）。資料を直している間、打つたびに重い図・数式を描き直さない
 */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(value, settled)) return;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, settled, ms]);
  return settled;
}

/** 図・数式を描き直すまで待つ時間（打ち終わるのを待つ） */
const SETTLE_MS = 350;

type Drawn = { readonly kind: 'wait' } | { readonly kind: 'ok' } | { readonly kind: 'error'; readonly reason: string };

/**
 * 描いた SVG を元の大きさ（viewBox の幅と高さ）で置く（Mermaid は欄の幅に縮める指定で描くので、横長の図の文字が読めなくなる）。
 * 欄より広ければ、箱の中だけ横にスクロールする（ScrollBox の影で、続きがあると分かる）
 */
function atNaturalSize(svg: SVGSVGElement | null): void {
  const size = svg ? naturalSize(svg) : null;
  if (!svg || !size) return;
  svg.setAttribute('width', String(size.width));
  svg.setAttribute('height', String(size.height));
  svg.style.maxWidth = 'none';
}

/**
 * 図（Mermaid・draw.io）。元の大きさで置き（欄より広ければ横にスクロール）、右上の「拡大」で全画面の拡大・移動（DiagramZoom。両方で共用）。
 * 描けなければ「図を描けませんでした」（draw.io は「（draw.io）：理由」）とソース
 */
export function Diagram({
  code: typed,
  lang = 'mermaid',
  heading = null,
}: {
  readonly code: string;
  readonly lang?: DiagramLang;
  /** 図の直前の見出し（拡大の頭の題。無ければ「図」） */
  readonly heading?: string | null;
}) {
  const code = useSettled(typed, SETTLE_MS);
  const chunks = useChunks();
  const dark = useDark();
  const docTitle = useContext(DocTitleContext);
  const out = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<Drawn>({ kind: 'wait' });
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [zoom, setZoom] = useState<SVGSVGElement | null>(null);
  /** 描いた回（測り直す・写しを作り直す目印） */
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!chunks) return;
    let live = true;
    setDrawn({ kind: 'wait' });
    drawPicture(lang, code, dark).then(
      (picture) => {
        if (!live) return;
        out.current?.replaceChildren(picture.node);
        atNaturalSize(out.current?.querySelector('svg') ?? null);
        setNotes(picture.notes);
        setDrawn({ kind: 'ok' });
        setRound((n) => n + 1);
      },
      (fault: unknown) => {
        // 理由を持つのは draw.io の DrawioError だけ（Mermaid は理由を出さない）
        const reason = fault instanceof Error && fault.name === 'DrawioError' ? fault.message : '';
        if (live) setDrawn({ kind: 'error', reason });
      },
    );
    return () => {
      live = false;
    };
  }, [lang, code, dark, chunks]);
  const failed = drawn.kind === 'error';
  const failure =
    lang === 'drawio'
      ? `図を描けませんでした（draw.io）${failed && drawn.reason !== '' ? `：${drawn.reason}` : ''}`
      : '図を描けませんでした';
  return (
    <figure className="md-diagram" data-lang={lang} data-state={chunks ? drawn.kind : 'code'} aria-label="図">
      {chunks && !failed ? (
        <ScrollBox
          frame="md-diagram-frame"
          className="md-diagram-svg"
          inner={out}
          watch={round}
          extra={
            drawn.kind === 'ok' ? (
              <button
                type="button"
                className="icon-btn md-diagram-zoom"
                aria-label="図を拡大"
                title="図を拡大"
                onClick={() => setZoom(out.current?.querySelector('svg') ?? null)}
              >
                <Maximize2 className="ic-s" aria-hidden="true" />
              </button>
            ) : null
          }
        />
      ) : null}
      {zoom ? (
        <DiagramZoom
          svg={zoom}
          code={code}
          lang={LANG_NAMES[lang]}
          title={heading || '図'}
          subtitle={docTitle}
          onClose={() => setZoom(null)}
        />
      ) : null}
      {drawn.kind === 'ok' && notes.length > 0 ? (
        <p className="md-diagram-note small muted">※ {notes.join('／')}</p>
      ) : null}
      {failed ? <p className="md-embed-error">{failure}</p> : null}
      {chunks && drawn.kind === 'wait' ? <p className="md-embed-wait small muted">図を描いています…</p> : null}
      {!chunks || failed ? (
        <pre className="md-code">
          <code>
            {lang === 'drawio' && code.length > SOURCE_SHOWN ? `${code.slice(0, SOURCE_SHOWN)}\n…（以下省略）` : code}
          </code>
        </pre>
      ) : null}
    </figure>
  );
}

/** 数式（KaTeX）。`display` は別行。描けなければ、別行は理由と TeX、文中は書いた文字のまま（理由は title） */
export function MathView({
  tex: typed,
  raw,
  display,
}: {
  readonly tex: string;
  /** 書いた文字（`$x$`。描くまでと、描けないときに出す） */
  readonly raw: string;
  readonly display: boolean;
}) {
  const tex = useSettled(typed, SETTLE_MS);
  const chunks = useChunks();
  const out = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<Drawn>({ kind: 'wait' });
  useEffect(() => {
    if (!chunks) return;
    let live = true;
    setDrawn({ kind: 'wait' });
    loadMath().then(
      (m) => {
        if (!live) return;
        try {
          out.current?.replaceChildren(m.renderMath(tex, display));
          setDrawn({ kind: 'ok' });
        } catch (fault) {
          setDrawn({ kind: 'error', reason: fault instanceof m.MathError ? fault.message : '数式を描けませんでした' });
        }
      },
      () => {
        if (live) setDrawn({ kind: 'error', reason: '数式の部品を読めませんでした' });
      },
    );
    return () => {
      live = false;
    };
  }, [tex, display, chunks]);
  const state = chunks ? drawn.kind : 'code';
  const reason = drawn.kind === 'error' ? drawn.reason : undefined;
  if (display) {
    return (
      <div className="md-math" data-display="" data-state={state}>
        <span ref={out} className="md-math-out" />
        {drawn.kind === 'error' ? <p className="md-embed-error">数式を描けませんでした：{reason}</p> : null}
        {state === 'ok' ? null : (
          <pre className="md-code md-math-src">
            <code>{tex}</code>
          </pre>
        )}
      </div>
    );
  }
  return (
    <span className="md-math" data-state={state} title={reason}>
      <span ref={out} className="md-math-out" />
      {state === 'ok' ? null : <span className="md-math-src">{raw}</span>}
    </span>
  );
}
