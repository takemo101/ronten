// 状態の版の移行の入口（ここだけに置く。内側は今の版の形だけを扱う。設計原則 7）。
// 版 2〜9 は 0.1 の移行（legacy.ts）、9 → 10 は 0.1 → 0.2 の作り直し（to02.ts）、10〜18 は 0.2 の移行（current.ts）。
import { fail, invariant, type Result, STATE_VERSION, type State, stateSchema } from '../../shared';
import { parseWith } from '../parse';
import {
  upgradeFrom10,
  upgradeFrom11,
  upgradeFrom12,
  upgradeFrom13,
  upgradeFrom14,
  upgradeFrom15,
  upgradeFrom16,
  upgradeFrom17,
} from './current';
import { isObject, type JsonObject } from './json';
import {
  upgradeFrom2,
  upgradeFrom3,
  upgradeFrom4,
  upgradeFrom5,
  upgradeFrom6,
  upgradeFrom7,
  upgradeFrom8,
} from './legacy';
import { upgradeFrom9 } from './to02';

/** 版 n → n+1 の移行（キーは前の版）。版を上げたら、ここに足す。now は移行の時刻 */
const UPGRADES: Readonly<Record<number, (s: JsonObject, now: string) => JsonObject>> = {
  2: upgradeFrom2,
  3: upgradeFrom3,
  4: upgradeFrom4,
  5: upgradeFrom5,
  6: upgradeFrom6,
  7: upgradeFrom7,
  8: upgradeFrom8,
  9: upgradeFrom9,
  10: upgradeFrom10,
  11: upgradeFrom11,
  12: upgradeFrom12,
  13: upgradeFrom13,
  14: upgradeFrom14,
  15: upgradeFrom15,
  16: upgradeFrom16,
  17: upgradeFrom17,
};

/**
 * 読んだ状態（JSON）を今の版（STATE_VERSION）の形にして parse する。前の版は 1 版ずつ上げる。
 * 版 1 と、移行の無い版は作らず、作り直しを促す（判断 14）。今より新しい版は、この ronten では読めないので、ronten を新しくするよう促す
 * （状態は消させない）。now は移行の時刻（版 9 → 10 の人・スレッドの読んだ時刻）。
 * 往復の記録（rounds/）の op は、その時の版の op の形のまま残るので、形を問わずに読む（`pastOpSchema`）
 */
export function upgradeState(raw: unknown, now: string): Result<State, string> {
  const given = isObject(raw) ? raw.version : undefined;
  if (Number.isInteger(given) && Number(given) > STATE_VERSION)
    return fail(
      `state.json は新しい ronten で書かれています（状態の版 ${String(given)}。この ronten は版 ${STATE_VERSION} まで）。この ronten を新しくしてください`,
    );
  if (!isObject(raw) || typeof given !== 'number' || (given !== STATE_VERSION && UPGRADES[given] === undefined))
    return fail(
      `state.json の形が古い（version ${String(given)}）。ronten ${STATE_VERSION} の形ではありません。.ronten/state.json と .ronten/rounds/ を消して作り直してください`,
    );
  let json = raw;
  for (let v = given; v < STATE_VERSION; v++) {
    const upgrade = UPGRADES[v];
    invariant(upgrade, `版 ${v} からの移行がありません`);
    json = upgrade(json, now);
  }
  return parseWith(stateSchema, json, 'state.json');
}
