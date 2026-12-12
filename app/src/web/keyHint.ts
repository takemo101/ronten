// ⌘/Ctrl+Enter で送る・記録する欄の案内（AI に聞く・発言を記録）。キーボードの無い指の画面では出さない。
/** ⌘/Ctrl+Enter の案内（`⌘Enter で送る`。Mac は ⌘・ほかは Ctrl。キーボードの無い指の画面では空） */
export function enterKeyHint(action: string): string {
  if (window.matchMedia('(pointer: coarse)').matches) return '';
  return `${/Mac|iPhone|iPad/u.test(navigator.userAgent) ? '⌘Enter' : 'Ctrl+Enter'} で${action}`;
}
