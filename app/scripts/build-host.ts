// ホスト型（Cloudflare Workers）のビルド：`skills/ronten/host/` にデプロイの材料を出す。
//   worker.js                 Hono のアプリ＋Durable Object（RontenHostDurableObject）を esbuild で 1 つにしたもの（ESM。node:* を含まない）
//   wrangler.template.jsonc   Wrangler 設定の雛形（`ronten host init` が .ronten/host/wrangler.jsonc にする）
//   THIRD-PARTY-LICENSES.txt  worker.js にバンドルした依存のライセンス
// 画面（app.html と assets/）は skills/ronten/public/ を使う（build-web が作る。host init が .ronten/host/public/ に写す）。
// 使い方：`pnpm run build:host`。`--outdir <dir>` で出力先を変える（テストは一時ディレクトリに出す）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { bundledLicenses, readVersion, skillDir } from './build-cli';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const hostSrc = path.join(appDir, 'src', 'host');

/** `--outdir <dir>`・`--outdir=<dir>` */
function outdirArg(argv: readonly string[]): string {
  const i = argv.findIndex((a) => a === '--outdir' || a.startsWith('--outdir='));
  if (i < 0) return path.join(skillDir, 'host');
  const a = argv[i] ?? '';
  const value = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[i + 1];
  if (!value) throw new Error('--outdir には出力先のディレクトリが要ります');
  return path.resolve(process.cwd(), value);
}

/** worker.js・wrangler.template.jsonc・THIRD-PARTY-LICENSES.txt を outDir に書く。バンドルに入った npm のパッケージ名を返す */
export async function buildHost(outDir: string): Promise<string[]> {
  fs.mkdirSync(outDir, { recursive: true });
  const result = await build({
    entryPoints: { worker: path.join(hostSrc, 'worker.ts') },
    outdir: outDir,
    bundle: true,
    platform: 'neutral',
    format: 'esm',
    target: 'es2022',
    conditions: ['workerd', 'worker', 'browser'],
    mainFields: ['module', 'main'],
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
    metafile: true,
    absWorkingDir: appDir,
    define: { __RONTEN_VERSION__: JSON.stringify(readVersion()) },
  });
  const code = fs.readFileSync(path.join(outDir, 'worker.js'), 'utf8');
  const nodeImports = [...code.matchAll(/["']node:[a-z_/]+["']/g)].map((m) => m[0]);
  if (nodeImports.length > 0)
    throw new Error(
      `worker.js に node:* の import が入っています（Workers では動きません）：${[...new Set(nodeImports)].join(' ')}`,
    );
  // Wrangler は class_name のクラスを worker.js の export から探す（無ければデプロイが通らない）
  if (!/export\s*\{[^}]*\bRontenHostDurableObject\b[^}]*\}/.test(code))
    throw new Error('worker.js が RontenHostDurableObject を export していません');
  fs.copyFileSync(path.join(hostSrc, 'wrangler.template.jsonc'), path.join(outDir, 'wrangler.template.jsonc'));
  const { names, text } = bundledLicenses(Object.keys(result.metafile.inputs), 'worker.js');
  fs.writeFileSync(path.join(outDir, 'THIRD-PARTY-LICENSES.txt'), text);
  return names;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = outdirArg(process.argv.slice(2));
  const names = await buildHost(outDir);
  console.log(`ビルドしました：${outDir}\nバンドル：${names.join('、')}`);
}
