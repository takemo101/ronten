// 画面の重い部品（図の Mermaid・draw.io・数式の KaTeX）のビルド。出力は skills/ronten/public/assets/（127.0.0.1 のサーバーが GET /assets/:file で配る）。
// 本体（vite.config.ts の app.html）とは別のビルドにする：同じビルドで分けると、chunk が本体（埋め込んで消えるファイル）から共通の部品を
// import してしまう。ここの chunk は本体に頼らず、互いの間だけで import する。
// - 入口：diagramChunk.js（markdown/diagramChunk.ts）・drawioChunk.js（markdown/drawioChunk.ts。依存なし。rikai から移した描画）・
//   mathChunk.js（markdown/mathChunk.ts）と、KaTeX の CSS（mathChunk.css。画面が <link> で読む）・
//   フォント（woff2 だけ）。Mermaid の図の種類ごとの chunk は、図を描くときに Mermaid が読む。
// - 名前に内容のハッシュを付けない（コミットする public/ の差分を、変わったファイルだけにする）。古いものは scripts/build-web.ts が消す。
// - 流すのは scripts/build-web.ts（本体のあとに、ライセンスを集める plugin を付けて）。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * KaTeX の CSS のフォントの指定を woff2 だけにする（`katex.min.css` の @font-face は woff2・woff・ttf を並べる。そのままでは 3 形式すべてを
 * 出す）。今のブラウザは woff2 を読める。KaTeX の更新で書式が変わって除けなかったら、ビルドを失敗させる（黙って重くしない）
 */
const katexWoff2Only: Plugin = {
  name: 'ronten-katex-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]katex[\\/]dist[\\/]katex\.min\.css(?:\?|$)/u.test(id)) return null;
    const out = code.replace(
      /,url\(fonts\/[\w-]+\.woff\) format\("woff"\),url\(fonts\/[\w-]+\.ttf\) format\("truetype"\)/gu,
      '',
    );
    if (/\.(?:woff|ttf)\b/u.test(out.replace(/\.woff2\b/gu, '')))
      throw new Error('katex.min.css の @font-face から woff・ttf を除けませんでした（vite.assets.config.ts を直す）');
    return { code: out, map: null };
  },
};

const appDir = path.dirname(fileURLToPath(import.meta.url));
const markdown = path.join(appDir, 'src', 'web', 'markdown');

export default defineConfig({
  root: markdown,
  base: './',
  publicDir: false,
  plugins: [katexWoff2Only],
  build: {
    outDir: path.join(appDir, '..', 'skills', 'ronten', 'public', 'assets'),
    emptyOutDir: false,
    copyPublicDir: false,
    // フォント（woff2）はファイルのまま（data: にしない）
    assetsInlineLimit: 0,
    // Mermaid の図の種類ごとの chunk は大きい（描くときだけ読む）
    chunkSizeWarningLimit: 3000,
    modulePreload: false,
    rolldownOptions: {
      input: {
        diagramChunk: path.join(markdown, 'diagramChunk.ts'),
        drawioChunk: path.join(markdown, 'drawioChunk.ts'),
        mathChunk: path.join(markdown, 'mathChunk.ts'),
      },
      // 入口の export（renderDiagram・renderDrawio・DrawioError・renderMath・MathError）を残す（画面が読む）
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: '[name].js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' },
    },
  },
});
