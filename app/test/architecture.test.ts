// 依存の向き：web・server・cli → store → shared（web は shared だけ）。shared は DOM も node も使わない。
// ホスト型（host。Cloudflare Workers）は shared だけに依り、node を使わない。server（host dev）は host を使ってよい。
// import を正規表現で集めるだけ（ツールを増やさない）。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const EXTENSIONS = ['.ts', '.tsx'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const sources = walk(SRC).filter((f) => EXTENSIONS.some((ext) => f.endsWith(ext)));

// 行コメントを先に消す。先にブロックコメントを消すと、行コメントの中の `ops/*.ts` を `/*` の始まりとみなし、
// 次の `*/` までの import を見落とす
const withoutComments = (code: string): string =>
  code
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');

const IMPORT =
  /(?:\bimport|\bexport)\s+(?:type\s+)?(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

function specifiersOf(file: string): string[] {
  return [...withoutComments(readFileSync(file, 'utf8')).matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? '');
}

function resolveRelative(from: string, specifier: string): string | undefined {
  const base = resolve(dirname(from), specifier);
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => join(base, `index${e}`))];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile());
}

const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
const layerOf = (file: string): string => rel(file).split('/')[0] ?? '';
const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, '')));
const isNodeModule = (s: string): boolean => s.startsWith('node:') || NODE_BUILTINS.has(s.split('/')[0] ?? '');

/** 層 → import してよい層 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  shared: ['shared'],
  store: ['store', 'shared'],
  server: ['server', 'host', 'store', 'shared'],
  host: ['host', 'shared'],
  cli: ['cli', 'server', 'store', 'shared'],
  web: ['web', 'shared'],
};

describe('アーキテクチャ', () => {
  test('ソースが見つかる', () => {
    expect(sources.length).toBeGreaterThan(0);
  });

  test('層の依存の向きを守る', () => {
    const violations: string[] = [];
    for (const file of sources) {
      const allowed = ALLOWED[layerOf(file)];
      if (allowed === undefined) continue;
      for (const spec of specifiersOf(file)) {
        if (!spec.startsWith('.')) continue;
        const target = resolveRelative(file, spec);
        // src の外のデータ（JSON の見本など）は層の外。コードだけを見る
        if (target !== undefined && rel(target).startsWith('..') && !EXTENSIONS.some((e) => target.endsWith(e)))
          continue;
        const layer = target === undefined ? '?' : layerOf(target);
        if (!allowed.includes(layer)) violations.push(`${rel(file)} → ${spec}`);
      }
    }
    expect(violations).toEqual([]);
  });

  // web は shared の各ファイルを直接 import する（設計原則 8）。index を通すと、zod のスキーマ・marked の生成など
  // 画面に要らない処理まで画面の HTML に入りうる
  test('web は shared の index（まとめの口）を import しない', () => {
    const violations: string[] = [];
    for (const file of sources) {
      if (layerOf(file) !== 'web') continue;
      for (const spec of specifiersOf(file)) {
        if (!spec.startsWith('.')) continue;
        const target = resolveRelative(file, spec);
        if (target !== undefined && rel(target) === 'shared/index.ts') violations.push(`${rel(file)} → ${spec}`);
      }
    }
    expect(violations).toEqual([]);
  });

  test('shared は node・react・DOM の API を使わない', () => {
    const violations: string[] = [];
    for (const file of sources.filter((f) => layerOf(f) === 'shared')) {
      for (const spec of specifiersOf(file))
        if (isNodeModule(spec) || spec === 'react' || spec.startsWith('react'))
          violations.push(`${rel(file)} → ${spec}`);
      const code = withoutComments(readFileSync(file, 'utf8'));
      for (const g of ['document.', 'window.', 'process.', 'Buffer.', 'localStorage'])
        if (code.includes(g)) violations.push(`${rel(file)} が ${g} を使う`);
    }
    expect(violations).toEqual([]);
  });

  test('host（Workers）は node を使わない', () => {
    const violations: string[] = [];
    for (const file of sources.filter((f) => layerOf(f) === 'host')) {
      for (const spec of specifiersOf(file)) if (isNodeModule(spec)) violations.push(`${rel(file)} → ${spec}`);
      const code = withoutComments(readFileSync(file, 'utf8'));
      for (const g of ['process.', 'Buffer.']) if (code.includes(g)) violations.push(`${rel(file)} が ${g} を使う`);
    }
    expect(violations).toEqual([]);
  });

  test('web は node を使わない', () => {
    const violations = sources
      .filter((f) => layerOf(f) === 'web')
      .flatMap((f) =>
        specifiersOf(f)
          .filter(isNodeModule)
          .map((s) => `${rel(f)} → ${s}`),
      );
    expect(violations).toEqual([]);
  });

  test('src/ に循環 import がない', () => {
    const graph = new Map<string, string[]>();
    for (const file of sources)
      graph.set(
        file,
        specifiersOf(file)
          .filter((s) => s.startsWith('.'))
          .map((s) => resolveRelative(file, s))
          .filter((d): d is string => d !== undefined),
      );
    const cycles: string[] = [];
    const state = new Map<string, 'visiting' | 'done'>();
    const stack: string[] = [];
    const visit = (file: string): void => {
      if (state.get(file) === 'done') return;
      if (state.get(file) === 'visiting') {
        cycles.push([...stack.slice(stack.indexOf(file)), file].map(rel).join(' → '));
        return;
      }
      state.set(file, 'visiting');
      stack.push(file);
      for (const dep of graph.get(file) ?? []) visit(dep);
      stack.pop();
      state.set(file, 'done');
    };
    for (const file of graph.keys()) visit(file);
    expect(cycles).toEqual([]);
  });

  test('utils・helpers・common という名前のディレクトリがない', () => {
    const banned = new Set(['utils', 'helpers', 'common']);
    const dirs = new Set(sources.flatMap((f) => rel(f).split('/').slice(0, -1)));
    expect([...dirs].filter((d) => banned.has(d))).toEqual([]);
  });
});
