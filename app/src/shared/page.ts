// 画面の雛形（app.html）に題と起動データを入れる（純粋）。build の単体 HTML・手元のサーバー・ホスト型（Worker）が同じ関数を使う。
import type { Boot } from './model';

const TITLE_PLACEHOLDER = '__TITLE__';
const BOOT_PLACEHOLDER = '<script type="application/json" id="ronten-boot">__BOOT_JSON__</script>';
const PLACEHOLDER_RE = /__TITLE__|<script type="application\/json" id="ronten-boot">__BOOT_JSON__<\/script>/g;

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** `<script type="application/json">` に入れる JSON（`<` を \u003c に） */
const jsonForHtml = (v: unknown): string =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/** 雛形に足りない置き換えの印（無ければ undefined） */
export const missingPlaceholder = (template: string): string | undefined =>
  [TITLE_PLACEHOLDER, BOOT_PLACEHOLDER].find((p) => !template.includes(p));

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
