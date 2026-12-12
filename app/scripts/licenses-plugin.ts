// 画面のバンドル（app.html と assets/ の chunk）に入った npm のパッケージのライセンスを集め、`THIRD-PARTY-LICENSES.txt` に書く。
// 入ったモジュールの置き場（node_modules/.pnpm/<名前@版>/node_modules/<名前>/）から集めるので、依存を足しても、ここを直さなくてよい。
// ビルドは 2 つ（本体の app.html と assets/ の chunk。scripts/build-web.ts）なので、両方に同じ plugin を付けて集め、最後に 1 度書く。
// 並べ順を決め、同じ入力なら同じ内容にする。KaTeX のフォント（woff2 を assets/ に出す）は、コードとは別のライセンス（SIL OFL 1.1）を足す。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const KATEX_FONTS_LICENSE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'katex-fonts-license.txt');

interface Found {
  readonly name: string;
  readonly version: string;
  readonly dir: string;
  readonly license: string | undefined;
}

/** モジュールの置き場から、パッケージ（名前・版・置き場）を読む。node_modules の外なら null */
function packageOf(id: string): Found | null {
  const at = id.lastIndexOf('node_modules/');
  if (at < 0 || id.includes('\0')) return null;
  const name = /^((?:@[^/]+\/)?[^/]+)\//u.exec(id.slice(at + 'node_modules/'.length))?.[1];
  if (!name) return null;
  const dir = path.join(id.slice(0, at + 'node_modules/'.length), name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    version?: string;
    license?: string;
  };
  return { name, version: pkg.version ?? '', dir, license: pkg.license };
}

function section(p: Found): string {
  const file = fs.readdirSync(p.dir).find((f) => /^(licen[sc]e|copying)/iu.test(f));
  const text = file
    ? fs.readFileSync(path.join(p.dir, file), 'utf8').trim()
    : `ライセンス：${p.license ?? '（不明）'}（パッケージに全文のファイルが無い。package.json の license）`;
  const fonts =
    p.name === 'katex'
      ? `\n### katex ${p.version} のフォント\n\n${fs.readFileSync(KATEX_FONTS_LICENSE, 'utf8').trim()}\n`
      : '';
  return `### ${p.name} ${p.version}\n\n${text}\n${fonts}`;
}

/** ライセンスを集める plugin（ビルドに付ける）と、集めたものを書く関数 */
export function createLicenses(): { readonly plugin: Plugin; write(file: string): void } {
  // 鍵は「名前@版」（同じ名前の別の版が 2 つ入ることがある）
  const found = new Map<string, Found>();
  return {
    plugin: {
      name: 'ronten-licenses',
      apply: 'build',
      generateBundle(_options, bundle) {
        for (const item of Object.values(bundle)) {
          if (item.type !== 'chunk') continue;
          for (const id of item.moduleIds) {
            const p = packageOf(id);
            if (p) found.set(`${p.name}@${p.version}`, p);
          }
        }
      },
    },
    write(file) {
      const ordered = [...found.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, 'en', { numeric: true }),
      );
      fs.writeFileSync(
        file,
        `画面（app.html と assets/）にバンドルした依存のライセンス（ビルドのたびに生成する）\n\n${ordered.map(section).join('\n')}`,
      );
    },
  };
}
