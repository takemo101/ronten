// 画面（React）の本体のビルドと、開発サーバー。
// - root は src/web。出力は skills/ronten/public/app.html（JS・CSS を、すべて 1 つの HTML に埋め込んだ「雛形」）。
//   CLI の build もサーバーも、この 1 ファイルの `__TITLE__`・`__BOOT_JSON__` を置き換えて使う。
// - 重い部品（図の Mermaid・数式の KaTeX）は本体に入れない：別のビルド（vite.assets.config.ts）で skills/ronten/public/assets/ に出し、
//   画面は図・数式が出たときだけ、その URL を動的 import で読む（web/features/Embeds.tsx。開発では src を直に読む）。
//   2 つのビルドを続けて流し、ライセンスを書くのは scripts/build-web.ts。
// - ファビコン（web/icon.ts）は、head に data: URL の `<link rel="icon">` として入れる（外のファイルを読まない）。
// - `pnpm dev`：置換されていない雛形は、見本の view（test/web/sample.ts。alias `ronten-dev-sample`）を見るだけの画面で開く
//   （main.tsx。本番には入らない）。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { ICON_HREF } from './src/web/icon';

/** head にファビコン（data: URL）を入れる */
const favicon: Plugin = {
  name: 'ronten-favicon',
  transformIndexHtml: () => [
    { tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href: ICON_HREF }, injectTo: 'head' },
  ],
};

const appDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(appDir, 'src', 'web');

export default defineConfig({
  root,
  base: './',
  plugins: [react(), tailwindcss(), viteSingleFile(), favicon],
  resolve: { alias: { 'ronten-dev-sample': path.join(appDir, 'test', 'web', 'sample.ts') } },
  build: {
    outDir: '../../../skills/ronten/public',
    emptyOutDir: false,
    rolldownOptions: {
      input: path.join(root, 'app.html'),
      // 画面は shared の型と純粋な関数を、モジュールを直に指して使う（バレルの index を通さない）。万一 zod のスキーマのモジュールを
      // import しても、その実行を引き込まない
      treeshake: { moduleSideEffects: [{ test: /[\\/]src[\\/]shared[\\/]/, sideEffects: false }] },
    },
  },
  // 開発のとき、見本（test/fixtures）を読めるように
  server: { host: '127.0.0.1', port: 5173, fs: { allow: [appDir] } },
});
