// ホスト型のビルド：worker.js は node:* を含まず、Durable Object のクラスを export する。wrangler の雛形は DO と静的アセットを結ぶ。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildHost } from '../../scripts/build-host';

let out = '';
beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'ronten-host-build-'));
  await buildHost(out);
}, 60_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

describe('build-host', () => {
  test('worker.js：node:* が無く、RontenHostDurableObject と既定の fetch を export する', () => {
    const code = fs.readFileSync(path.join(out, 'worker.js'), 'utf8');
    expect(code).not.toMatch(/["']node:/);
    expect(code).toMatch(/export\s*\{[^}]*\bRontenHostDurableObject\b/);
    expect(code).toMatch(/export\s*\{[^}]*\bas default\b/);
    expect(fs.readFileSync(path.join(out, 'THIRD-PARTY-LICENSES.txt'), 'utf8')).toContain('## hono');
  });

  test('wrangler.template.jsonc：Worker 名の印・DO のバインディングと migrations・静的アセット（public）', () => {
    const text = fs.readFileSync(path.join(out, 'wrangler.template.jsonc'), 'utf8');
    const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, '')) as {
      name: string;
      main: string;
      assets: { directory: string; binding: string; run_worker_first: boolean };
      durable_objects: { bindings: { name: string; class_name: string }[] };
      migrations: { new_sqlite_classes: string[] }[];
      vars: Record<string, string>;
    };
    expect(config.name).toBe('__WORKER_NAME__');
    expect(config.main).toBe('worker.js');
    expect(config.assets).toMatchObject({ directory: 'public', binding: 'ASSETS', run_worker_first: true });
    expect(config.durable_objects.bindings).toEqual([{ name: 'HOST', class_name: 'RontenHostDurableObject' }]);
    expect(config.migrations[0]?.new_sqlite_classes).toEqual(['RontenHostDurableObject']);
    expect(Object.keys(config.vars).sort()).toEqual(['RONTEN_ACCESS_AUD', 'RONTEN_ACCESS_TEAM', 'RONTEN_AUTH']);
    expect(text).not.toContain('RONTEN_USERS"');
  });
});
