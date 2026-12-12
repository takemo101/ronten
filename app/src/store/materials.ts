// 資料（A-001）の本文のファイル `.ronten/materials/<ID>.md`：頭の front matter（状態の値から書く）＋本文（Markdown）。
// 人がファイルの front matter を直しても読まない（本文は front matter の後ろ）。本文のハッシュで外での直しを見つける。
// 読むのは画面の 3 秒ごとの更新でも呼ばれるので、ファイルの印（inode・更新時刻・大きさ）が同じなら読み直さない。
import fs from 'node:fs';
import path from 'node:path';
import {
  bodyLines,
  invariant,
  type Material,
  type MaterialBody,
  type MaterialId,
  type MaterialReader,
  type State,
} from '../shared';
import type { FileWrite } from './commit';
import { errnoOf, readIfExists, sha256 } from './files';
import { materialFile, RONTEN_DIR, sourcePath } from './paths';

/** 頭の front matter（YAML。文字は JSON の文字列＝YAML の二重引用符の形で書く） */
function frontMatter(m: Material): string {
  const str = (v: string | null): string => (v === null ? 'null' : JSON.stringify(v));
  return [
    '---',
    `id: ${m.id}`,
    `title: ${str(m.title)}`,
    `kind: ${m.kind}`,
    'from:',
    `  path: ${str(m.from.path)}`,
    `  note: ${str(m.from.note)}`,
    `issues: ${JSON.stringify(m.issues)}`,
    // 削除した資料（ゴミ箱）は、削除した時刻（ファイルは残す。戻すと null）
    `deleted: ${str(m.deleted?.at ?? null)}`,
    '---',
    '',
    '',
  ].join('\n');
}

/** 頭の front matter とその後ろの空行 1 つ（無ければファイルの全体が本文） */
const FRONT_MATTER = /^---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)(?:\r?\n)?/u;

/** ファイルの中身 → 本文（front matter の後ろ） */
export const bodyOf = (file: string): string => file.replace(FRONT_MATTER, '');

/** 本文のハッシュ（状態の hash と同じ作り方） */
export const materialHash = (text: string): string => sha256(text);

function bodyFrom(raw: Buffer): MaterialBody {
  const text = bodyOf(raw.toString('utf8'));
  return { text, hash: materialHash(text), lines: bodyLines(text) };
}

interface Cached {
  readonly ino: number;
  readonly mtimeMs: number;
  readonly size: number;
  readonly body: MaterialBody;
}
const cache = new Map<string, Cached>();

/** 資料の本文を読む（ファイルの印が同じなら前に読んだ本文）。無ければ null */
export function materialReader(root: string): MaterialReader {
  return (id) => {
    const file = materialFile(root, id);
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile()) {
      cache.delete(file);
      return null;
    }
    const hit = cache.get(file);
    if (hit && hit.ino === st.ino && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.body;
    const raw = readIfExists(file);
    if (raw === undefined) {
      cache.delete(file);
      return null;
    }
    const body = bodyFrom(raw);
    cache.set(file, { ino: st.ino, mtimeMs: st.mtimeMs, size: st.size, body });
    return body;
  };
}

/**
 * op が積んだ資料の本文のファイルの中身（排他の中で、op の検査がすべて通ったあとに作り、状態と同じコミットで書く）。
 * 本文が null は front matter だけ書き直す（本文はファイルのまま。ファイルが無ければ書かない）
 */
export function materialFileWrites(
  root: string,
  state: State,
  writes: ReadonlyMap<MaterialId, string | null>,
): FileWrite[] {
  const out: FileWrite[] = [];
  for (const [id, text] of writes) {
    const m = state.materials[id];
    invariant(m, `書く資料 ${id} が状態にありません`);
    const file = materialFile(root, id);
    let body = text;
    if (body === null) {
      const raw = readIfExists(file);
      if (raw === undefined) continue;
      body = bodyOf(raw.toString('utf8'));
    }
    out.push({ file, data: frontMatter(m) + body });
  }
  return out;
}

/**
 * root からの相対パス（`/` 区切り）が、root の中・`.ronten/` の外の在る通常のファイルか（資料の元の path）。
 * 実パスで確かめる：シンボリックリンクで root の外や `.ronten/` の中を指すものは、ファイルとみなさない
 */
export function isProjectFile(root: string): (rel: string) => boolean {
  let realRoot: string | undefined;
  return (rel) => {
    let real: string;
    try {
      real = fs.realpathSync(sourcePath(root, rel));
    } catch (e) {
      const code = errnoOf(e);
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return false;
      throw e;
    }
    realRoot ??= fs.realpathSync(root);
    const inside = path.relative(realRoot, real);
    const first = inside.split(path.sep)[0];
    if (inside === '' || path.isAbsolute(inside) || first === '..' || first === RONTEN_DIR) return false;
    return fs.statSync(real).isFile();
  };
}
