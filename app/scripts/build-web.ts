// 画面（src/web）を、1 つの `app.html`（JS・CSS を埋め込んだ「雛形」。vite.config.ts）と、重い部品の chunk（assets/：図の Mermaid・
// draw.io・数式の KaTeX。vite.assets.config.ts）にビルドし、両方にバンドルした依存のライセンスを THIRD-PARTY-LICENSES.txt に書く。
//   pnpm exec tsx scripts/build-web.ts [--outdir <dir>]
// 既定の出力は skills/ronten/public/。**試すときは `--outdir /tmp/…` を付ける**。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { SAMPLE_PROJECT } from '../test/web/sample';
import { createLicenses } from './licenses-plugin';

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultOutDir = path.join(appDir, '..', 'skills', 'ronten', 'public');

function outDirFromArgs(args: readonly string[]): string {
  const at = args.indexOf('--outdir');
  if (at < 0) return defaultOutDir;
  const dir = args[at + 1];
  if (!dir) throw new Error('--outdir に、出力先のディレクトリを指定してください');
  return path.resolve(dir);
}

const outDir = outDirFromArgs(process.argv.slice(2));
fs.mkdirSync(outDir, { recursive: true });
// chunk の名前にハッシュを付けないので、前のビルドの chunk（もう使わない名前）が残らないよう、assets/ は毎回作り直す
const assetsDir = path.join(outDir, 'assets');
fs.rmSync(assetsDir, { recursive: true, force: true });

const licenses = createLicenses();
await build({
  configFile: path.join(appDir, 'vite.config.ts'),
  logLevel: 'warn',
  plugins: [licenses.plugin],
  build: { outDir, emptyOutDir: false },
});
await build({
  configFile: path.join(appDir, 'vite.assets.config.ts'),
  logLevel: 'warn',
  plugins: [licenses.plugin],
  build: { outDir: assetsDir, emptyOutDir: false },
});
licenses.write(path.join(outDir, 'THIRD-PARTY-LICENSES.txt'));

// 開発用の見本（test/web/sample.ts）が、本番の雛形に紛れ込んでいないこと
const html = fs.readFileSync(path.join(outDir, 'app.html'), 'utf8');
if (html.includes(SAMPLE_PROJECT)) throw new Error('app.html に開発用の見本（test/web/sample.ts）が入っています');
// 図・数式の部品が本体に紛れ込んでいないこと（入れば app.html が数 MB になる。Embeds.tsx の読み方を確かめる）
if (/securityLevel|katex-mathml|mxGraphModel/u.test(html))
  throw new Error('app.html に図・数式の部品（Mermaid・draw.io・KaTeX）が入っています');
// 画面が読む chunk の入口があること
for (const file of ['diagramChunk.js', 'drawioChunk.js', 'mathChunk.js', 'mathChunk.css']) {
  if (!fs.existsSync(path.join(assetsDir, file))) throw new Error(`assets/${file} がありません`);
}

// 外への URL（CDN・フォントの配り先）を読み込む書き方が無いこと（画面は 127.0.0.1 のサーバーの外へ通信しない）
const outFiles = [path.join(outDir, 'app.html'), ...fs.readdirSync(assetsDir).map((f) => path.join(assetsDir, f))];
for (const file of outFiles.filter((f) => /\.(?:html|js|css)$/u.test(f))) {
  const url = /https?:\/\/(?:cdn|unpkg|fonts)[\w.-]*/u.exec(fs.readFileSync(file, 'utf8'))?.[0];
  if (url) throw new Error(`${path.relative(outDir, file)} に外への URL（${url}）があります`);
}

const kb = (bytes: number) => `${Math.round(bytes / 1024).toLocaleString('en-US')} KB`;
const assetsSize = fs.readdirSync(assetsDir).reduce((n, f) => n + fs.statSync(path.join(assetsDir, f)).size, 0);
console.log(
  `画面をビルドしました: ${path.join(outDir, 'app.html')}（${kb(fs.statSync(path.join(outDir, 'app.html')).size)}）・assets/ ${fs.readdirSync(assetsDir).length} ファイル（${kb(assetsSize)}）`,
);
