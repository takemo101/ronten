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

/** 想定する失敗か（そうでなければ Defect） */
export const isFault = (e: unknown): e is Error => {
  if (e instanceof Fault) return true;
  const code = errnoOf(e);
  return code !== undefined && Object.hasOwn(FAULT_CODES, code);
};
