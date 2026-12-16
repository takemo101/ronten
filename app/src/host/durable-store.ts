// HostStore の Durable Object のアダプタ（`ctx.storage`。SQLite バックエンドのキーと値）。1 つの値は 2MB までなので、
// 状態の JSON と資料の本文は 1MB ごとの塊に分けて置く（文字で 512K＝UTF-16 で 1MiB）。
// キー：meta／copy（塊の数）と copy:<i>／mat:<ID>（ハッシュ・行数・塊の数）と matc:<ID>:<i>／op:<seq 15 桁>／key:<ID>／att:<キー>。
// commit は、先に要るものを読み、そのあと await を挟まずに書き・消す（Durable Object は、その間の書き込みを 1 つにまとめて書く）。
// 読んだ値は境界で parse する（shared/host/stored.ts の形。壊れていれば HostStoreCorrupt）。
import { z } from 'zod';
import {
  type AttemptLog,
  attemptTimesSchema,
  EMPTY_HOST_META,
  type HostMeta,
  type HostOpEntry,
  type HostStore,
  HostStoreCorrupt,
  type HostWrite,
  hostMetaSchema,
  hostOpEntrySchema,
  invariant,
  type MaterialBody,
  mustStored,
  parseStored,
  parseStoredCopy,
  type StoredCopy,
  type StoredKey,
  storedKeySchema,
  THROTTLE_WINDOW_MS,
} from '../shared';

/** `ctx.storage` のうち使う部分 */
export interface DurableStorageLike {
  get(key: string): Promise<unknown>;
  list(options: { prefix: string }): Promise<Map<string, unknown>>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(keys: string[]): Promise<number>;
}

/** 塊の大きさ（文字）。UTF-16 で 1MiB */
export const CHUNK_CHARS = 512 * 1024;
/** 1 回の put・delete に渡せるキーの数 */
const BATCH = 128;

const opKey = (seq: number): string => `op:${String(seq).padStart(15, '0')}`;
const OP_KEY = /^op:(\d+)$/u;

/** op のキーから seq（値を読まずに分かる） */
function seqOfKey(key: string): number {
  const digits = OP_KEY.exec(key)?.[1];
  if (digits === undefined) throw new HostStoreCorrupt(`ホストの保存が壊れています：op のキー ${key} の形が違います`);
  return Number(digits);
}

/** 文字列を塊に分ける（サロゲートの対の間では切らない） */
export function chunksOf(text: string): string[] {
  const out: string[] = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(text.length, at + CHUNK_CHARS);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

const chunkHeadSchema = z.object({ chunks: z.number().int().min(0) });
type ChunkHead = z.infer<typeof chunkHeadSchema>;
const materialHeadSchema = z.object({ ...chunkHeadSchema.shape, hash: z.string(), lines: z.number().int().min(0) });
type MaterialHead = z.infer<typeof materialHeadSchema>;

/** 保存した値を読む（無ければ undefined。あれば parse する） */
const storedOrUndefined = <T>(schema: z.ZodType<T>, value: unknown, key: string): T | undefined =>
  value === undefined ? undefined : parseStored(schema, value, key);

export class DurableHostStore implements HostStore {
  readonly attempts: AttemptLog;

  constructor(private readonly storage: DurableStorageLike) {
    const times = async (key: string): Promise<readonly number[]> =>
      storedOrUndefined(attemptTimesSchema, await storage.get(`att:${key}`), `att:${key}`) ?? [];
    this.attempts = {
      count: async (key, sinceMs) => (await times(key)).filter((t) => t >= sinceMs).length,
      record: async (key, atMs) => {
        const before = await times(key);
        await storage.put({ [`att:${key}`]: [...before.filter((t) => t >= atMs - THROTTLE_WINDOW_MS), atMs] });
      },
    };
  }

  private async readChunks(prefix: string, head: ChunkHead): Promise<string> {
    const parts = await Promise.all(Array.from({ length: head.chunks }, (_, i) => this.storage.get(`${prefix}${i}`)));
    return parts
      .map((p, i) => {
        invariant(typeof p === 'string', `保存の塊 ${prefix}${i} が読めません（保存先の破損）`);
        return p;
      })
      .join('');
  }

  private async readHead<T>(schema: z.ZodType<T>, key: string): Promise<T | undefined> {
    return storedOrUndefined(schema, await this.storage.get(key), key);
  }

  async readMeta(): Promise<HostMeta> {
    return (await this.readHead(hostMetaSchema, 'meta')) ?? EMPTY_HOST_META;
  }

  async readCopy(): Promise<StoredCopy | undefined> {
    const head = await this.readHead(chunkHeadSchema, 'copy');
    if (head === undefined) return undefined;
    const text = await this.readChunks('copy:', head);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new HostStoreCorrupt('ホストの保存が壊れています：copy が JSON として読めません', { cause: e });
    }
    return mustStored(parseStoredCopy(json, 'copy'));
  }

  async readMaterial(id: string): Promise<MaterialBody | undefined> {
    const head = await this.readHead(materialHeadSchema, `mat:${id}`);
    if (head === undefined) return undefined;
    return { text: await this.readChunks(`matc:${id}:`, head), hash: head.hash, lines: head.lines };
  }

  async readMaterials(): Promise<ReadonlyMap<string, MaterialBody>> {
    const heads = await this.storage.list({ prefix: 'mat:' });
    const out = new Map<string, MaterialBody>();
    for (const [key, raw] of heads) {
      const id = key.slice('mat:'.length);
      const head = parseStored(materialHeadSchema, raw, key);
      out.set(id, { text: await this.readChunks(`matc:${id}:`, head), hash: head.hash, lines: head.lines });
    }
    return out;
  }

  /** seq の順（キーが 15 桁の seq なので、キーの順）。前の版で積んだ op も今の形にして読む */
  async readOps(after: number): Promise<readonly HostOpEntry[]> {
    const all = await this.storage.list({ prefix: 'op:' });
    return [...all]
      .filter(([key]) => seqOfKey(key) > after)
      .map(([key, raw]) => parseStored(hostOpEntrySchema, raw, key));
  }

  async commit(w: HostWrite): Promise<void> {
    const puts: Record<string, unknown> = { meta: w.meta };
    const deletes: string[] = [];

    // 先に読む（古い塊の数・消す資料・消す op）
    if (w.copy !== undefined) {
      const old = await this.readHead(chunkHeadSchema, 'copy');
      const parts = chunksOf(JSON.stringify(w.copy));
      parts.forEach((p, i) => {
        puts[`copy:${i}`] = p;
      });
      puts.copy = { chunks: parts.length } satisfies ChunkHead;
      for (let i = parts.length; i < (old?.chunks ?? 0); i++) deletes.push(`copy:${i}`);
    }
    if (w.materials !== undefined) {
      const { replace, set } = w.materials;
      const oldHeads = replace
        ? await this.storage.list({ prefix: 'mat:' })
        : new Map(
            await Promise.all(
              [...set.keys()].map(async (id) => [`mat:${id}`, await this.storage.get(`mat:${id}`)] as const),
            ),
          );
      for (const [key, raw] of oldHeads) {
        if (raw === undefined) continue;
        const id = key.slice('mat:'.length);
        const keep = set.get(id);
        const kept = keep === undefined ? 0 : chunksOf(keep.text).length;
        if (keep === undefined) deletes.push(key);
        const old = parseStored(chunkHeadSchema, raw, key);
        for (let i = kept; i < old.chunks; i++) deletes.push(`matc:${id}:${i}`);
      }
      for (const [id, body] of set) {
        const parts = chunksOf(body.text);
        parts.forEach((p, i) => {
          puts[`matc:${id}:${i}`] = p;
        });
        puts[`mat:${id}`] = { chunks: parts.length, hash: body.hash, lines: body.lines } satisfies MaterialHead;
      }
    }
    if (w.dropThrough !== undefined) {
      const through = w.dropThrough;
      for (const key of (await this.storage.list({ prefix: 'op:' })).keys())
        if (seqOfKey(key) <= through) deletes.push(key);
    }
    if (w.appendOp !== undefined) puts[opKey(w.appendOp.seq)] = w.appendOp;

    // ここから await を挟まない（1 つの書き込みにまとまる）
    const jobs: Promise<unknown>[] = [];
    const putKeys = Object.keys(puts);
    const removing = deletes.filter((k) => !Object.hasOwn(puts, k));
    for (let i = 0; i < removing.length; i += BATCH) jobs.push(this.storage.delete(removing.slice(i, i + BATCH)));
    for (let i = 0; i < putKeys.length; i += BATCH)
      jobs.push(this.storage.put(Object.fromEntries(putKeys.slice(i, i + BATCH).map((k) => [k, puts[k]]))));
    await Promise.all(jobs);
  }

  async listKeys(): Promise<readonly StoredKey[]> {
    const all = [...(await this.storage.list({ prefix: 'key:' }))].map(([key, raw]) =>
      parseStored(storedKeySchema, raw, key),
    );
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  async findKeyByHash(keyHash: string): Promise<StoredKey | undefined> {
    return (await this.listKeys()).find((k) => k.keyHash === keyHash);
  }

  async addKey(key: StoredKey): Promise<boolean> {
    if ((await this.findKeyByHash(key.keyHash)) !== undefined) return false;
    await this.storage.put({ [`key:${key.id}`]: key });
    return true;
  }

  async deleteKey(id: string): Promise<boolean> {
    return (await this.storage.delete([`key:${id}`])) > 0;
  }

  async touchKey(id: string, at: string): Promise<void> {
    const key = await this.readHead(storedKeySchema, `key:${id}`);
    if (key !== undefined) await this.storage.put({ [`key:${id}`]: { ...key, lastUsedAt: at } });
  }
}
