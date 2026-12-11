// 人の名簿の照らし合わせ（名前・別名 → 人）。取り込みの発言者・op の人の参照・だれか分からない発言者の束ね方は、ここだけで決める。
import { byId, type PersonId } from './ids';
import type { Person, State } from './model';
import { fail, ok, type Result } from './result';

/** 照らし合わせの形：NFKC・前後の空白を外し・続く空白を 1 つに・小文字（`Yamada ` と `ｙａｍａｄａ` は同じ人） */
export const nameKey = (name: string): string => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

/** その人に当たる名前（名前と別名）の照らし合わせの形 */
export const personKeys = (person: Pick<Person, 'name' | 'aliases'>): Set<string> =>
  new Set([person.name, ...person.aliases].map(nameKey));

/**
 * 名前か別名で人を引く。当たらなければ null。2 人に当たればエラー（別名の付け方が重なっている）。
 * `except` の人は見ない（名前を直すときに、その人自身と比べないため）
 */
export function personByName(state: State, name: string, except?: PersonId): Result<Person | null, string> {
  const key = nameKey(name);
  const hits = Object.values(state.people)
    .filter((p) => p.id !== except && personKeys(p).has(key))
    .sort(byId);
  if (hits.length > 1)
    return fail(`「${name}」は ${hits.map((p) => `${p.id}「${p.name}」`).join('・')} のどれか分かりません`);
  return ok(hits[0] ?? null);
}

/** あなた（立場が me の人）。名簿に無ければ null */
export const meOf = (state: State): Person | null =>
  Object.values(state.people)
    .sort(byId)
    .find((p) => p.side === 'me') ?? null;
