// ホストが保存したもの（Durable Object の ctx.storage・host dev の host.json）の形（zod）。読むときに境界で一度だけ parse する。
// 前の版で書いた形も読む：op の列は hostOpEntrySchema が今の名前にして読む。写しは、ホストを新しい版にする前に置いたもの
// （状態の版が違う）なら状態を読まずに版だけを返す（openCopy が version で止め、publish し直せば置き換わる）。
// 壊れていれば HostStoreCorrupt（保存先の破損。どこが壊れているかを日本語で）。
import { z } from 'zod';
import { configSchema, STATE_VERSION, stateSchema } from '../model';
import type { MaterialBody } from '../ops/context';
import { fail, ok, type Result } from '../result';
import type { HostData } from './memory';
import { parseHostInput } from './parse';
import { EMPTY_HOST_META, type HostMeta, type StoredCopy, type StoredKey } from './ports';
import { hostOpEntrySchema, KEY_SCOPES } from './wire';

/** 保存先の破損（想定外のデータ）。直すには、保存を消して publish し直す */
export class HostStoreCorrupt extends Error {
  override readonly name = 'HostStoreCorrupt';
}

const count = z.number().int().min(0);

export const hostMetaSchema = z.object({
  publishedAt: z.string().nullable(),
  revision: count,
  seq: count,
  acked: count,
}) satisfies z.ZodType<HostMeta>;

export const storedKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  keyHash: z.string(),
  prefix: z.string(),
  scope: z.enum(KEY_SCOPES),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
}) satisfies z.ZodType<StoredKey>;

export const materialBodySchema = z.object({
  text: z.string(),
  hash: z.string(),
  lines: count,
}) satisfies z.ZodType<MaterialBody>;

/** 総当たり対策の試行の時刻（ミリ秒） */
export const attemptTimesSchema = z.array(z.number());

const hostCopySchema = z.object({
  state: stateSchema,
  config: configSchema,
  // 欄を足す前に置いた写しは空
  conversationBasis: z.record(z.string(), z.number().int().min(1)).default({}),
});
const copyVersionSchema = z.object({ state: z.object({ version: z.number().int() }) });

/** 写し（状態と設定）。版の違う写しは `{ staleVersion }` */
export function parseStoredCopy(value: unknown, label: string): Result<StoredCopy, string> {
  const head = parseHostInput(copyVersionSchema, value, label);
  if (!head.ok) return head;
  if (head.value.state.version !== STATE_VERSION) return ok({ staleVersion: head.value.state.version });
  return parseHostInput(hostCopySchema, value, label);
}

/** host dev の保存の全体。欠けた欄は空（今までのファイルは、欄を足す前に書いたものも読める） */
const hostDataSchema = z.object({
  meta: hostMetaSchema.default(EMPTY_HOST_META),
  copy: z.unknown().default(null),
  materials: z.record(z.string(), materialBodySchema).default({}),
  ops: z.array(hostOpEntrySchema).default([]),
  keys: z.array(storedKeySchema).default([]),
  attempts: z.record(z.string(), attemptTimesSchema).default({}),
});

export function parseHostData(value: unknown, label: string): Result<HostData, string> {
  const data = parseHostInput(hostDataSchema, value, label);
  if (!data.ok) return data;
  const { copy, ...rest } = data.value;
  if (copy === null) return ok({ ...rest, copy: null });
  const parsed = parseStoredCopy(copy, `${label} の copy`);
  return parsed.ok ? ok({ ...rest, copy: parsed.value }) : fail(...parsed.errors);
}

/** 保存した値を parse する。壊れていれば HostStoreCorrupt を投げる（Durable Object のアダプタ用） */
export function parseStored<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  return mustStored(parseHostInput(schema, value, label));
}

/** parse した結果。壊れていれば HostStoreCorrupt を投げる */
export function mustStored<T>(r: Result<T, string>): T {
  if (!r.ok) throw new HostStoreCorrupt(`ホストの保存が壊れています：${r.errors.join('／')}`);
  return r.value;
}
