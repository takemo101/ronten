// 画面の雛形（app.html）を読む。置き換え（renderPage）は shared/page.ts（ホスト型と共用）。
import fs from 'node:fs';
import path from 'node:path';
import { missingPlaceholder } from '../shared';
import { Fault } from '../store/fault';

/** 雛形の場所：環境変数 RONTEN_PUBLIC_DIR、無ければ既定（ronten.js の横の public/） */
export const publicDirFrom = (fallback: string): string =>
  process.env.RONTEN_PUBLIC_DIR ? path.resolve(process.env.RONTEN_PUBLIC_DIR) : fallback;

/** 雛形を読む。置き換える文字列が足りなければ投げる */
export function loadTemplate(publicDir: string): string {
  const file = path.join(publicDir, 'app.html');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Fault(`画面の雛形 ${file} を読めません：${e instanceof Error ? e.message : String(e)}`);
  }
  const missing = missingPlaceholder(text);
  if (missing !== undefined) throw new Fault(`画面の雛形 ${file} に ${missing} がありません`);
  return text;
}
