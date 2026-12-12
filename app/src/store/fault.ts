// 想定する失敗（Fault）：環境のせいで操作ができない（書けない・排他が取れない・ポートが使えない・サーバーを起こせない・雛形が無い）。
// CLI はこれを {ok: false, errors} で返し、ほかの例外（Defect＝ronten の不具合）は「内部エラー」として分けて返す。
import { errnoOf } from './files';

/** 想定する失敗を、理由の文つきで投げる */
export class Fault extends Error {
  override readonly name = 'Fault';
}

/** 環境のせいで起きるファイル・ネットワークのエラー（書けない・無い・いっぱい・ポートが使えない） */
const FAULT_CODES: Readonly<Record<string, true>> = {
  EACCES: true,
  EPERM: true,
  EROFS: true,
  ENOSPC: true,
  EDQUOT: true,
  EIO: true,
  EBUSY: true,
  EMFILE: true,
  ENFILE: true,
  ENOENT: true,
  ENOTDIR: true,
  EISDIR: true,
  EEXIST: true,
  EADDRINUSE: true,
  EADDRNOTAVAIL: true,
};

/**
 * 資料のファイルが壊れている・未対応の形で読めない（想定する失敗。資料は利用者のデータで、壊れていることがある）。
 * renderFile（render.ts）だけが受け止めて「読めない資料」（理由つき）に縮退する。ronten の不具合（Defect）とは混ぜない
 */
export class Unreadable extends Error {
  override readonly name = 'Unreadable';
}

/**
 * ライブラリ（zip・deflate・base64・URI のほどき）に資料の中身を読ませる。ライブラリが投げたら、中身のせいとみなして
 * Unreadable にする（捕まえるのはライブラリの呼び出しだけ。そのあとの私たちの処理の失敗は Defect のまま上げる）
 */
export function readWithLibrary<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (e) {
    throw new Unreadable(`${what}（${e instanceof Error ? e.message : String(e)}）`);
  }
}

/** 想定する失敗か（そうでなければ Defect） */
export const isFault = (e: unknown): e is Error => {
  if (e instanceof Fault) return true;
  const code = errnoOf(e);
  return code !== undefined && Object.hasOwn(FAULT_CODES, code);
};
