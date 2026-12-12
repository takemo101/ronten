// ファイルの読み書きの基本：原子的な書き込み（一時ファイル → rename）・ハッシュ・エラー番号。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const errnoOf = (e: unknown): string | undefined =>
  e instanceof Error && 'code' in e && typeof e.code === 'string' ? e.code : undefined;

export const sha256 = (data: Uint8Array | string): string => crypto.createHash('sha256').update(data).digest('hex');

/** 同じディレクトリの一時ファイルの名前（rename が同じファイルシステムの中で済む） */
export const tmpFileOf = (file: string): string =>
  `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;

/** 一時ファイルに書いてから rename する（途中で落ちても、元のファイルは壊れない） */
export function writeFileAtomic(file: string, data: string | Uint8Array, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpFileOf(file);
  try {
    fs.writeFileSync(tmp, data, mode === undefined ? undefined : { mode });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** ファイルを読む。無ければ undefined */
export function readIfExists(file: string): Buffer | undefined {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    if (errnoOf(e) === 'ENOENT') return undefined;
    throw e;
  }
}
