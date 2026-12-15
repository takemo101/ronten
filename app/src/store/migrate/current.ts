// 版 10〜17（0.2）の移行：0.2 の形の中で、欄を足して埋める。
import { renamedOp } from '../../shared';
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

/** 受信箱の隠す op（版 16 の名前）が指した ID → その時刻（あとの op ほど新しい。最後の隠す op の時刻） */
function hiddenAt(inbox: readonly JsonObject[], op: string, key: string): Map<unknown, string> {
  const at = new Map<unknown, string>();
  for (const e of inbox) if (isObject(e.op) && e.op.op === op && typeof e.at === 'string') at.set(e.op[key], e.at);
  return at;
}

/**
 * 版 16 → 17：「隠す」と「削除」を 1 つにした（ゴミ箱）。論点・スレッドに削除の印（deleted: null）を足し、
 * メッセージと資料の hidden・reason を削除の印にする（時刻は受信箱の隠す op の時刻、無ければメッセージは入った時刻・資料は更新した時刻。
 * 理由があるのは AI の取り下げなので by は ai、ほかは人）。受信箱の op の古い名前（hide_message など）は今の名前にする
 */
export function upgradeFrom16(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) fill(issue, { deleted: null });
  for (const t of objectsIn(s.threads)) fill(t, { deleted: null });
  const inbox = objectsIn(s.inbox);
  const tables = [
    { list: objectsIn(s.messages), at: hiddenAt(inbox, 'hide_message', 'message'), time: 'created' },
    { list: objectsIn(s.materials), at: hiddenAt(inbox, 'hide_material', 'material'), time: 'updated' },
  ];
  for (const { list, at, time } of tables)
    for (const r of list) {
      const reason = typeof r.reason === 'string' ? r.reason : null;
      r.deleted =
        r.hidden === true
          ? { at: at.get(r.id) ?? r[time], by: reason !== null && r.author !== 'human' ? 'ai' : 'human', reason }
          : null;
      delete r.hidden;
      delete r.reason;
    }
  for (const e of inbox) e.op = renamedOp(e.op);
  s.version = 17;
  return s;
}

/** 版 17 → 18：AI との会話のクリア（区切りの番号）の欄を足す（まだどの会話もクリアしていない） */
export function upgradeFrom17(s: JsonObject): JsonObject {
  fill(s, { aiCleared: {} });
  s.version = 18;
  return s;
}
