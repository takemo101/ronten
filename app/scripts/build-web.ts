// 画面（src/web）を、1 つの `app.html`（JS・CSS を埋め込んだ「雛形」）にビルドして、埋め込んだ依存のライセンスを並べる。
//   pnpm exec tsx scripts/build-web.ts [--outdir <dir>]
// 既定の出力は skills/ronten/public/。**試すときは `--outdir /tmp/…` を付ける**。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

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

await build({
  configFile: path.join(appDir, 'vite.config.ts'),
  logLevel: 'warn',
  build: { outDir, emptyOutDir: false },
});

// 開発用の見本（test/fixtures/view-sample.json）が、本番の雛形に紛れ込んでいないこと
const html = fs.readFileSync(path.join(outDir, 'app.html'), 'utf8');
const sample = JSON.parse(fs.readFileSync(path.join(appDir, 'test', 'fixtures', 'view-sample.json'), 'utf8')) as {
  project: string;
};
if (html.includes(sample.project)) throw new Error('app.html に開発用の見本（view-sample.json）が入っています');

// app.html に埋め込んだ依存のライセンス。依存を足したら、ここにも足す
const BUNDLED_PACKAGES = ['react', 'react-dom', 'scheduler', 'zustand', 'lucide-react'] as const;

function packageDir(name: string): string {
  // scheduler は react-dom の依存（pnpm では、react-dom の隣）。直接の依存ではないので、react-dom の位置から探す
  if (name === 'scheduler')
    return path.join(fs.realpathSync(path.join(appDir, 'node_modules', 'react-dom')), '..', 'scheduler');
  return fs.realpathSync(path.join(appDir, 'node_modules', name));
}

function licenseText(name: string): string {
  const dir = packageDir(name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    version?: string;
    license?: string;
  };
  const file = fs.readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f));
  const body = file
    ? fs.readFileSync(path.join(dir, file), 'utf8').trim()
    : `（ライセンスのファイルが見つかりません。package.json の license: ${pkg.license ?? '不明'}）`;
  return `## ${name} ${pkg.version ?? ''}\n\n${body}\n`;
}

fs.writeFileSync(
  path.join(outDir, 'THIRD-PARTY-LICENSES.txt'),
  `app.html に埋め込んだ依存のライセンス（ビルドのたびに、生成する）\n\n${BUNDLED_PACKAGES.map(licenseText).join('\n')}`,
);

console.log(`画面をビルドしました: ${path.join(outDir, 'app.html')}`);
