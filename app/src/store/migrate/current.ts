// 版 10〜16（0.2）の移行：0.2 の形の中で、欄を足して埋める。
import { fill, isObject, type JsonObject, objectsIn } from './json';

/** 版 10 → 11：論点に関連（links）を足す（0.2.0 の論点は関連を持たない。版 9 からの移行は先に持つ） */
export function upgradeFrom10(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) fill(issue, { links: [] });
  s.version = 11;
  return s;
}

/** 版 11 → 12：メッセージの種類に人のメモ（`memo`）を足した。形は変えない */
export function upgradeFrom11(s: JsonObject): JsonObject {
  s.version = 12;
  return s;
}

/** 版 12 → 13：資料（Markdown にした写し）を足す。採番・一覧は空、メッセージは資料についてのものではない */
export function upgradeFrom12(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { material: 0 });
  fill(s, { materials: {} });
  for (const m of objectsIn(s.messages)) fill(m, { material: null });
  s.version = 13;
  return s;
}

/** 版 13 → 14：資料に種類（kind）・もとにしたもの（basis）・添付されたメッセージ（attached）を足す。前の資料はすべて写し */
export function upgradeFrom13(s: JsonObject): JsonObject {
  // 資料ごとに新しい値で埋める（同じ配列を共有しない）
  for (const m of objectsIn(s.materials))
    fill(m, { kind: 'copy', basis: { messages: [], decisions: [], materials: [] }, attached: [] });
  s.version = 14;
  return s;
}

/** 版 14 → 15：受信箱の 1 件に任意の by（ホストで受けた op のだれ）を足した。前の受信箱はすべて手元の op なので、形は変えない */
export function upgradeFrom14(s: JsonObject): JsonObject {
  s.version = 15;
  return s;
}

/**
 * 版 15 → 16：メッセージに、問いの対象の発言（about）と、送った発言のもとの下書き（draft）を足す。
 * 前の問いは発言についてのものではなく、前の発言は下書きから送ったものではない（受信箱の op の欄は、読むときに既定で埋まる）
 */
export function upgradeFrom15(s: JsonObject): JsonObject {
  for (const m of objectsIn(s.messages)) fill(m, { about: null, draft: null });
  s.version = 16;
  return s;
}
