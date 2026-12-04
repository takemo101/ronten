// 確認先の名前：設定の `parties`（名前と別名）と `internalParty` で、そろえる。
import type { Config } from './model';
import { fail, ok, type Result } from './result';

const key = (s: string): string => s.normalize('NFKC').trim().toLowerCase();

/** 設定にある確認先の正式な名前（`internalParty` は含めない） */
export function partyNames(config: Config): string[] {
  return config.parties.map((p) => p.name);
}

/** 名前・別名 → 正式な名前 */
function aliasTable(config: Config): Map<string, string> {
  const table = new Map<string, string>([[key(config.internalParty), config.internalParty]]);
  for (const p of config.parties) for (const n of [p.name, ...p.aliases]) table.set(key(n), p.name);
  return table;
}

/** 知っている名前なら正式な名前、知らなければ null（表の取り込みに使う） */
export function lookupParty(config: Config): (name: string) => string | null {
  const table = aliasTable(config);
  return (name) => table.get(key(name)) ?? null;
}

/**
 * op の確認先をそろえる。設定に `parties` があれば、知らない名前はエラー。
 * `parties` が空の案件は、書かれた名前をそのまま使う。
 */
export function partyNormalizer(config: Config): (name: string) => Result<string, string> {
  const lookup = lookupParty(config);
  const known = [...partyNames(config), config.internalParty];
  return (name) => {
    const trimmed = name.trim();
    if (!trimmed) return fail('確認先が空です（外すときは null）');
    const found = lookup(trimmed);
    if (found !== null) return ok(found);
    if (config.parties.length === 0) return ok(trimmed);
    return fail(`知らない確認先です：「${trimmed}」（使える名前：${known.join('・')}）`);
  };
}
