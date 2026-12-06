// 案件ごとの、決まったポートの候補：同じ案件は、起こし直しても、作り直しても、なるべく同じポート（＝同じオリジン）にする。
// オリジンが同じなら、ブラウザの localStorage（外観・はじめに・知らせの設定）と、通知の許可が引き継がれる（rikai と同じ考え）。
// 純粋な計算（パスの realpath は呼ぶ側が行う）。合言葉は、これとは関係なく、起動のたびに作る。
import crypto from 'node:crypto';

/** 候補の範囲：20000〜32767。OS が一時的に使う範囲（Linux の 32768 以降・macOS の 49152 以降）の外 */
export const PORT_MIN = 20000;
export const PORT_MAX = 32767;
const SPAN = PORT_MAX - PORT_MIN + 1;

/** 決まったポートが使われていたとき、次の番号を、続けて何個まで試すか（最初の 1 個を含む） */
export const PORT_TRIES = 8;

/**
 * 案件のルート（realpath した絶対パス）から、試すポートを順に返す：決まったポートと、そのあとの番号（範囲の中で巡る）。
 * sha256 の先頭 4 バイトで決める：Node の版・プロセスで変わらない（変えると、利用者のブラウザの設定が引き継がれなくなる）。
 */
export function portCandidates(realRoot: string, tries: number = PORT_TRIES): number[] {
  const start = crypto.createHash('sha256').update(realRoot).digest().readUInt32BE(0) % SPAN;
  return Array.from({ length: tries }, (_, i) => PORT_MIN + ((start + i) % SPAN));
}
