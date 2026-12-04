// テスト用の一時プロジェクト（作り物の資料だけ）と、止まった時計。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import type { Clock } from '../../src/shared';
import { configSchema } from '../../src/shared';

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

export function tempDir(prefix = 'ronten-test-'): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

/** 資料を置いて、`.ronten/config.json` を書く（config は configSchema の入力） */
export function makeProject(files: Record<string, string | Uint8Array>, config: Record<string, unknown> = {}): string {
  const root = tempDir();
  for (const [rel, data] of Object.entries(files)) writeFile(root, rel, data);
  fs.mkdirSync(path.join(root, '.ronten'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ronten', 'config.json'),
    JSON.stringify(configSchema.parse({ name: '見本案件', sources: [{ glob: '**/*' }], ...config }), null, 2),
  );
  return root;
}

export function writeFile(root: string, rel: string, data: string | Uint8Array): void {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

export const readJson = (root: string, rel: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

/** 決まった時刻を返す時計（set で進める） */
export function fixedClock(iso = '2026-04-01T09:00:00.000Z'): Clock & { set(iso: string): void } {
  let now = iso;
  return {
    now: () => now,
    set: (v) => {
      now = v;
    },
  };
}
