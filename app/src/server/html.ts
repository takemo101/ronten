// 画面の雛形（app.html）に、題と起動データを入れる。`build`（単体 HTML）とサーバー（GET /）が同じ関数を使う。
import fs from 'node:fs';
import path from 'node:path';
import type { Boot } from '../shared';
import { Fault } from '../store/fault';

export const TITLE_PLACEHOLDER = '__TITLE__';
export const BOOT_PLACEHOLDER = '<script type="application/json" id="ronten-boot">__BOOT_JSON__</script>';
const PLACEHOLDER_RE = /__TITLE__|<script type="application\/json" id="ronten-boot">__BOOT_JSON__<\/script>/g;

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** `<script type="application/json">` に入れる JSON（`<` を \u003c に） */
export const jsonForHtml = (v: unknown): string =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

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
  for (const p of [TITLE_PLACEHOLDER, BOOT_PLACEHOLDER])
    if (!text.includes(p)) throw new Fault(`画面の雛形 ${file} に ${p} がありません`);
  return text;
}

/** 1 回の走査で、関数で置き換える（`$` の特殊な展開を避ける）。起動データは最初の 1 つだけ */
export function renderPage(template: string, title: string, boot: Boot): string {
  const bootTag = `<script type="application/json" id="ronten-boot">${jsonForHtml(boot)}</script>`;
  let booted = false;
  return template.replace(PLACEHOLDER_RE, (m) => {
    if (m === TITLE_PLACEHOLDER) return escapeHtml(title);
    if (booted) return m;
    booted = true;
    return bootTag;
  });
}
