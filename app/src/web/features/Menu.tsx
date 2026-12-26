// 小さなメニュー（押すと選択肢を重ねて出す。見出しつきのまとまりに分けてもよい）と、外を押す・Esc で閉じる決まり（メニュー・AI の状態の重ね表示）。
import { Check } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** 開いている間、外（`ref` の外）を押す・Esc で閉じる（`setOpen(false)`）。小さなメニュー・重ね表示 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [ref, open, setOpen]);
}

export interface MenuChoice {
  readonly key: string;
  readonly label: string;
  /** 選んでいるもの（✓ を付ける）。省くと、選ぶものでなく操作（menuitem） */
  readonly checked?: boolean;
  /** まとまりの見出し（続けて同じ見出しの選択肢を 1 つのまとまりに。表示の「色のモード」「表示の密度」など） */
  readonly group?: string;
  readonly onSelect: () => void;
}

/** メニューの出し方：既定はボタンの右端にそろえて下へ。はみ出すなら左端にそろえる（start）・上へ（up） */
interface MenuPlace {
  readonly start: boolean;
  readonly up: boolean;
}
const PLACE_DEFAULT: MenuPlace = { start: false, up: false };
/** はみ出しを見るときの余白（px） */
const EDGE = 4;

/** 画面の座標の矩形（px） */
interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** el を切り取る範囲：画面と、overflow が visible でない祖先の矩形の重なり */
function clipBounds(el: HTMLElement): Bounds {
  const b: Bounds = { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const r = p.getBoundingClientRect();
    b.left = Math.max(b.left, r.left);
    b.right = Math.min(b.right, r.right);
    b.top = Math.max(b.top, r.top);
    b.bottom = Math.min(b.bottom, r.bottom);
  }
  return b;
}

/** 既定の出し方で測った矩形から、はみ出さない出し方を決める（両方へはみ出すなら、広い方へ） */
function placeOf(menu: DOMRect, button: DOMRect, b: Readonly<Bounds>): MenuPlace {
  const roomLeft = button.right - b.left;
  const roomRight = b.right - button.left;
  const start = menu.left < b.left + EDGE && roomRight > roomLeft;
  const roomBelow = b.bottom - button.bottom;
  const roomAbove = button.top - b.top;
  const up = menu.bottom > b.bottom - EDGE && roomAbove > roomBelow;
  return { start, up };
}

interface MenuRun {
  readonly group: string | undefined;
  readonly choices: MenuChoice[];
}

/** 続けて同じ見出しの選択肢を 1 つのまとまりに（見出しの無いものは、見出しの無いまとまり） */
function runsOf(choices: readonly MenuChoice[]): MenuRun[] {
  const runs: MenuRun[] = [];
  for (const c of choices) {
    const last = runs.at(-1);
    if (last && last.group === c.group) last.choices.push(c);
    else runs.push({ group: c.group, choices: [c] });
  }
  return runs;
}

/** 押すと小さな選択肢を重ねて出すボタン（ページを押し下げない）。外を押す・Esc・選ぶと閉じる */
export function Menu({
  label,
  button,
  className,
  choices,
  disabled = false,
  onOpen,
  note,
  search,
}: {
  /** 読み上げの名前（ボタンとメニュー） */
  readonly label: string;
  readonly button: ReactNode;
  readonly className: string;
  readonly choices: readonly MenuChoice[];
  readonly disabled?: boolean;
  readonly onOpen?: () => void;
  /** 選択肢の代わりに出す文（読み込んでいる・選ぶものが無い） */
  readonly note?: string | null;
  /** 選択肢を言葉でしぼる欄の名前（省くと出さない） */
  readonly search?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<MenuPlace>(PLACE_DEFAULT);
  const [query, setQuery] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useDismiss(wrap, open, setOpen);
  // 開いたら既定の出し方で測り、列や画面の外へはみ出すなら向きを変える（狭い列の右寄せの吹き出しの「…」など）
  useLayoutEffect(() => {
    if (!open) {
      setPlace(PLACE_DEFAULT);
      return;
    }
    const menu = pop.current;
    const button = wrap.current;
    if (!menu || !button) return;
    setPlace(placeOf(menu.getBoundingClientRect(), button.getBoundingClientRect(), clipBounds(menu)));
  }, [open]);
  const item = (c: MenuChoice) => {
    const select = () => {
      setOpen(false);
      c.onSelect();
    };
    return c.checked === undefined ? (
      <button key={c.key} type="button" className="menu-item" role="menuitem" onClick={select}>
        <span className="menu-check" aria-hidden="true" />
        {c.label}
      </button>
    ) : (
      <button
        key={c.key}
        type="button"
        className="menu-item"
        role="menuitemradio"
        aria-checked={c.checked}
        onClick={select}
      >
        <span className="menu-check" aria-hidden="true">
          {c.checked ? <Check className="ic-s" /> : null}
        </span>
        {c.label}
      </button>
    );
  };
  const words = query.toLowerCase().split(/\s+/u);
  const shown = search
    ? choices.filter((c) => words.every((w) => `${c.group ?? ''} ${c.label}`.toLowerCase().includes(w)))
    : choices;
  const message = note ?? (shown.length === 0 ? '合うものがありません' : null);
  return (
    <div ref={wrap} className="menu-wrap">
      <button
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!open) {
            setQuery('');
            onOpen?.();
          }
          setOpen(!open);
        }}
      >
        {button}
      </button>
      {open ? (
        <div
          ref={pop}
          className="menu"
          role="menu"
          aria-label={label}
          data-start={place.start ? '' : undefined}
          data-up={place.up ? '' : undefined}
        >
          {search && !note ? (
            <span className="search menu-search">
              <input
                type="search"
                aria-label={search}
                placeholder={search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </span>
          ) : null}
          {message ? (
            <p className="menu-note small muted" role="status">
              {message}
            </p>
          ) : null}
          {runsOf(shown).map((run) =>
            run.group === undefined ? (
              run.choices.map(item)
            ) : (
              <fieldset key={run.group} className="menu-group" aria-label={run.group}>
                <span className="menu-group-label" aria-hidden="true">
                  {run.group}
                </span>
                {run.choices.map(item)}
              </fieldset>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
