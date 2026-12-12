// 小さなメニュー（押すと選択肢を重ねて出す。見出しつきのまとまりに分けてもよい）と、外を押す・Esc で閉じる決まり（メニュー・AI の状態の重ね表示）。
import { Check } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';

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

interface MenuChoice {
  readonly key: string;
  readonly label: string;
  /** 選んでいるもの（✓ を付ける）。省くと、選ぶものでなく操作（menuitem） */
  readonly checked?: boolean;
  /** まとまりの見出し（続けて同じ見出しの選択肢を 1 つのまとまりに。表示の「色のモード」「表示の密度」など） */
  readonly group?: string;
  readonly onSelect: () => void;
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
}: {
  /** 読み上げの名前（ボタンとメニュー） */
  readonly label: string;
  readonly button: ReactNode;
  readonly className: string;
  readonly choices: readonly MenuChoice[];
  readonly disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(wrap, open, setOpen);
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
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open ? (
        <div className="menu" role="menu" aria-label={label}>
          {runsOf(choices).map((run) =>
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
