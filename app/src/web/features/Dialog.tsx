// ダイアログ（ブラウザ標準の `<dialog>`）。図の拡大（DiagramZoom）が使うので、Markdown の部品（AiText → RichText）とは別のファイルに置く（循環 import を作らない）。
import { X } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * ブラウザ標準の `<dialog>`（Esc・フォーカスの閉じ込め・背面の無効化は、標準に任せる）。body の直下に描く。
 * `variant="sheet"` は右から出るシート（狭い幅では全画面）。`variant="full"` は全画面（図の拡大）。`variant="confirm"` は小さな確かめ（AskDialog）。
 * `dismissOutside` は外側（背面）を押しても閉じる（書く欄の無い、見るだけのもの）。
 * `guard` は閉じる前に確かめる（Esc・×。false なら閉じない：作った秘密を写さずに閉じる、など）
 */
export function Dialog({
  title,
  subtitle = null,
  tools = null,
  onClose,
  children,
  variant = 'center',
  dismissOutside = false,
  guard,
}: {
  readonly title: string;
  /** 題の横に小さく添える文（図の拡大：資料の題） */
  readonly subtitle?: string | null;
  /** 頭の道具の列（題と「閉じる」の間。図の拡大の拡大・縮小） */
  readonly tools?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly variant?: 'center' | 'sheet' | 'full' | 'confirm';
  readonly dismissOutside?: boolean;
  readonly guard?: () => Promise<boolean>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => {
    if (!guard) return ref.current?.close();
    void guard().then((ok) => {
      if (ok) ref.current?.close();
    });
  };
  // 中の欄が自分でフォーカスする（子の useEffect）より先に開く：開いたあとでないとフォーカスできない
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは Esc（dialog の標準）と × で閉じる。ここは背面を押したときだけ
    <dialog
      ref={ref}
      className="dlg"
      data-variant={variant}
      aria-label={title}
      onClose={onClose}
      onCancel={
        guard
          ? (e) => {
              // Esc：標準では閉じる。確かめてから閉じる
              e.preventDefault();
              close();
            }
          : undefined
      }
      onClick={
        dismissOutside
          ? (e) => {
              // 背面を押すと、dialog 自身に、その枠の外の位置で届く（中の余白は枠の内なので閉じない）
              const box = e.currentTarget.getBoundingClientRect();
              const outside =
                e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
              if (e.target === e.currentTarget && outside) close();
            }
          : undefined
      }
    >
      <div className="dlg-head">
        {subtitle === null ? (
          <h2>{title}</h2>
        ) : (
          <div className="dlg-titles">
            <h2>{title}</h2>
            <span className="dlg-sub">{subtitle}</span>
          </div>
        )}
        {tools}
        <button type="button" className="icon-btn" aria-label="閉じる" title="閉じる" onClick={close}>
          <X className="ic" aria-hidden="true" />
        </button>
      </div>
      <div className="dlg-body">{children}</div>
    </dialog>,
    document.body,
  );
}
