// 資料を直す画面：エディタ（Markdown）とプレビューを並べ、同期して見る。保存は edit_material（本文の全体）。
// - 並べ方：広い幅（1100px〜）は左にエディタ・右にプレビューの 2 列（境は引いて変えられ、このブラウザに覚える）。
//   中くらいの幅は「書く｜プレビュー｜並べる」、狭い幅（〜760px）は「書く｜プレビュー」の切り替え。
// - 同期：打つとプレビューがすぐ変わる（重い図・数式は Embeds.tsx が打ち終わるのを待って描く）。スクロールは、エディタの行と
//   プレビューの塊（marked の頭の段のトークンの元の行：markdown/sourceMap.ts）を対応の点にして、触っている側からもう片方へ写す
//   （片方向ずつなので揺れない）。カーソルのある塊をプレビューで薄く示し、プレビューの塊を押すとエディタのその行へ。
// - エディタ：等幅・行番号・Tab で字下げ（Shift+Tab で戻す）・長い行は折り返す。行番号と行の高さは、textarea の後ろに同じ文字を
//   同じ折り返しで置いた写し（ed-mirror）で揃える（写しの行の位置が、スクロールの対応にも使える）。
// - 頭：← ・題・未保存の印・切り替え・「やめる」（直していれば確かめる）・「保存」（主ボタン。⌘/Ctrl+S）。
import { ArrowLeft } from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { MaterialId } from '../../shared/ids';
import { useRonten, useRontenStore } from '../context';
import { lexRich } from '../markdown/lex';
import { type Anchor, blockOfLine, blockStarts, lineOf, mapScroll, offsetOfLine } from '../markdown/sourceMap';
import { browserMemory } from '../memory';
import { DocTitleContext } from './Embeds';
import { Handle } from './Handle';
import { RichText } from './RichText';

/** 並べ方：書く・プレビュー・並べる */
export type EditorMode = 'write' | 'preview' | 'split';

const MODE_LABELS: Readonly<Record<EditorMode, string>> = { write: '書く', preview: 'プレビュー', split: '並べる' };

/** 2 列にする幅・「並べる」を選べる幅 */
const WIDE = '(min-width: 1100px)';
const MEDIUM = '(min-width: 761px)';

/** エディタの列の幅（2 列のとき）：最小・プレビューに残す幅。このブラウザに覚える */
const EDITOR_MIN = 280;
const PREVIEW_KEEP = 320;
const widthMemory = browserMemory('ronten:material-editor-width');

/** 字下げの 1 段 */
const INDENT = '  ';

function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (change: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', change);
      return () => list.removeEventListener('change', change);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/** Tab・Shift+Tab：選んだ行を字下げ・戻す（選んでいなければカーソルの所に字下げを入れる）。新しい本文と選び方を返す */
export function indent(
  text: string,
  start: number,
  end: number,
  back: boolean,
): { readonly text: string; readonly start: number; readonly end: number } {
  if (!back && start === end) {
    return {
      text: text.slice(0, start) + INDENT + text.slice(end),
      start: start + INDENT.length,
      end: start + INDENT.length,
    };
  }
  const from = offsetOfLine(text, lineOf(text, start));
  const lines = text.slice(from, end).split('\n');
  let first = 0;
  let total = 0;
  const next = lines.map((line, i) => {
    if (!back) {
      if (i === 0) first = INDENT.length;
      total += INDENT.length;
      return INDENT + line;
    }
    const cut = /^ {1,2}|^\t/u.exec(line)?.[0].length ?? 0;
    if (i === 0) first = -cut;
    total -= cut;
    return line.slice(cut);
  });
  return {
    text: text.slice(0, from) + next.join('\n') + text.slice(end),
    start: Math.max(from, start + first),
    end: end + total,
  };
}

export function MaterialEditor({
  id,
  title,
  initial,
  outline,
  onDone,
}: {
  readonly id: MaterialId;
  readonly title: string;
  readonly initial: string;
  readonly outline: string;
  readonly onDone: () => void;
}) {
  const store = useRontenStore();
  const pending = useRonten((s) => s.pending > 0);
  const wide = useMedia(WIDE);
  const medium = useMedia(MEDIUM);
  const [text, setText] = useState(initial);
  const [mode, setMode] = useState<EditorMode>('write');
  const [caretLine, setCaretLine] = useState(0);
  const [editorWidth, setEditorWidth] = useState<number | null>(() => {
    const w = Number(widthMemory.read() ?? Number.NaN);
    return Number.isFinite(w) && w > 0 ? w : null;
  });
  const area = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLElement>(null);
  /** いま触っている側（スクロールはこちらからもう片方へ写す） */
  const active = useRef<'editor' | 'preview'>('editor');
  const frame = useRef(0);

  // 見せ方：広い幅は 2 列。中くらいは選んだもの。狭い幅は「並べる」を「書く」に読み替える
  const layout: EditorMode = wide ? 'split' : mode === 'split' && !medium ? 'write' : mode;
  const choices: readonly EditorMode[] = wide ? [] : medium ? ['write', 'preview', 'split'] : ['write', 'preview'];
  const shown = useDeferredValue(text);
  const starts = useMemo(() => blockStarts(lexRich(shown)), [shown]);
  const current = blockOfLine(starts, caretLine);
  const dirty = text !== initial;
  const empty = text.trim() === '';
  const lines = text.split('\n');
  const digits = String(lines.length).length;

  const save = useCallback(async () => {
    if (empty || pending || !dirty) return;
    if (await store.getState().run({ op: 'edit_material', material: id, text })) onDone();
  }, [empty, pending, dirty, store, id, text, onDone]);
  const cancel = () => {
    if (dirty && !window.confirm('直した内容を保存せずに閉じますか？')) return;
    onDone();
  };

  // ⌘/Ctrl+S で保存（ブラウザの「ページを保存」にしない）
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [save]);

  /** エディタとプレビューの対応の点（塊の頭どうし・頭と終わり）。向きは from → to */
  const anchors = (from: 'editor' | 'preview'): Anchor[] => {
    const ed = editor.current;
    const pv = preview.current;
    const rows = mirror.current?.children;
    if (!ed || !pv || !rows) return [];
    const points: Anchor[] = [{ from: 0, to: 0 }];
    for (const block of pv.querySelectorAll<HTMLElement>('.md-block[data-line]')) {
      const row = rows[Number(block.dataset.line)];
      if (!(row instanceof HTMLElement)) continue;
      const e = row.offsetTop + (mirror.current?.offsetTop ?? 0);
      const p = block.offsetTop;
      points.push(from === 'editor' ? { from: e, to: p } : { from: p, to: e });
    }
    const edEnd = ed.scrollHeight - ed.clientHeight;
    const pvEnd = pv.scrollHeight - pv.clientHeight;
    points.push(from === 'editor' ? { from: edEnd, to: pvEnd } : { from: pvEnd, to: edEnd });
    return points;
  };
  /** 触っている側のスクロールを、もう片方へ写す（1 コマに 1 度） */
  const follow = (from: 'editor' | 'preview') => {
    if (layout !== 'split' || active.current !== from) return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const src = from === 'editor' ? editor.current : preview.current;
      const dst = from === 'editor' ? preview.current : editor.current;
      if (src && dst) dst.scrollTop = mapScroll(anchors(from), src.scrollTop);
    });
  };

  /** プレビューの塊を押した：エディタのその行へ（カーソルを置き、押した塊と同じ高さに） */
  const pick = (line: number) => {
    const el = area.current;
    const ed = editor.current;
    if (!el) return;
    const at = offsetOfLine(text, line);
    if (layout !== 'split') setMode('write');
    el.focus({ preventScroll: true });
    el.setSelectionRange(at, at);
    setCaretLine(line);
    const row = mirror.current?.children[line];
    const block = preview.current?.querySelector<HTMLElement>(`.md-block[data-line="${line}"]`);
    if (ed && row instanceof HTMLElement) {
      const rowTop = row.offsetTop + (mirror.current?.offsetTop ?? 0);
      const offset = block && preview.current ? block.offsetTop - preview.current.scrollTop : ed.clientHeight / 3;
      active.current = 'editor';
      ed.scrollTop = rowTop - offset;
    }
  };

  const noteCaret = () => {
    const el = area.current;
    if (el) setCaretLine(lineOf(el.value, el.selectionStart));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const el = e.currentTarget;
    const next = indent(el.value, el.selectionStart, el.selectionEnd, e.shiftKey);
    setText(next.text);
    requestAnimationFrame(() => el.setSelectionRange(next.start, next.end));
  };

  const style = {
    '--gutter': `calc(${digits + 1}ch + 20px)`,
    ...(editorWidth === null ? {} : { '--ed-w': `${editorWidth}px` }),
  } as CSSProperties;

  return (
    <section className="med" data-layout={layout} aria-label="資料を直す" style={style}>
      <header className="med-head">
        <button type="button" className="icon-btn" aria-label="直すのをやめて戻る" title="戻る" onClick={cancel}>
          <ArrowLeft className="ic" aria-hidden="true" />
        </button>
        <h2 className="med-title">
          <span className="med-title-text">{title}</span>
          <span className="small muted">を直す</span>
        </h2>
        {dirty ? (
          <span className="mat-mark" data-mark="dirty" title="まだ保存していません">
            未保存
          </span>
        ) : null}
        <span className="grow" />
        {choices.length > 0 ? (
          <fieldset className="seg" aria-label="見せ方">
            {choices.map((c) => (
              <button key={c} type="button" aria-pressed={layout === c} onClick={() => setMode(c)}>
                {MODE_LABELS[c]}
              </button>
            ))}
          </fieldset>
        ) : null}
        <button type="button" className="btn quiet compact" onClick={cancel}>
          やめる
        </button>
        <button
          type="button"
          className="btn primary compact"
          title="保存（⌘S・Ctrl+S）。AI が読み直します"
          disabled={empty || pending || !dirty}
          onClick={() => void save()}
        >
          保存
        </button>
      </header>
      <div className="med-panes">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 触っている側を覚えるだけ（スクロールの同期の向き） */}
        <div
          ref={editor}
          className="med-editor"
          hidden={layout === 'preview'}
          onScroll={() => follow('editor')}
          onPointerEnter={() => {
            active.current = 'editor';
          }}
          onWheel={() => {
            active.current = 'editor';
          }}
          onTouchStart={() => {
            active.current = 'editor';
          }}
          onFocus={() => {
            active.current = 'editor';
          }}
        >
          <div className="ed-box">
            <div ref={mirror} className="ed-mirror" aria-hidden="true">
              {lines.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 行の並び（行の番号が鍵）
                <div key={i} className="ed-line" data-n={i + 1} data-current={i === caretLine ? '' : undefined}>
                  {line === '' ? '\u00a0' : line}
                </div>
              ))}
            </div>
            <textarea
              ref={area}
              className="ed-input"
              aria-label="本文（Markdown）"
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setCaretLine(lineOf(e.target.value, e.target.selectionStart));
              }}
              onSelect={noteCaret}
              onKeyUp={noteCaret}
              onClick={noteCaret}
              onKeyDown={onKeyDown}
            />
          </div>
        </div>
        {layout === 'split' ? (
          <Handle
            label="エディタの幅"
            width={() => editor.current?.offsetWidth ?? editorWidth ?? 480}
            set={(w) => {
              const room = (editor.current?.parentElement?.clientWidth ?? window.innerWidth) - PREVIEW_KEEP;
              const next =
                w === null ? null : Math.round(Math.min(Math.max(w, EDITOR_MIN), Math.max(EDITOR_MIN, room)));
              widthMemory.write(next === null ? null : String(next));
              setEditorWidth(next);
            }}
            className="med-handle"
          />
        ) : null}
        <section
          ref={preview}
          className="med-preview"
          hidden={layout === 'write'}
          aria-label="プレビュー"
          onScroll={() => follow('preview')}
          onPointerEnter={() => {
            active.current = 'preview';
          }}
          onWheel={() => {
            active.current = 'preview';
          }}
          onTouchStart={() => {
            active.current = 'preview';
          }}
        >
          <DocTitleContext value={title}>
            <RichText
              text={shown}
              outline={`${outline}-preview`}
              className="mat-text"
              source={{ current, onPick: pick }}
            />
          </DocTitleContext>
        </section>
      </div>
    </section>
  );
}
