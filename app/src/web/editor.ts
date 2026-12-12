// 資料を直す画面のエディタの、本文の文字の処理（純粋）：Tab・Shift+Tab の字下げ。部品（features/MaterialEditor.tsx）は表示とイベントだけ。
import { lineOf, offsetOfLine } from './markdown/sourceMap';

/** 字下げの 1 段 */
const INDENT = '  ';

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
