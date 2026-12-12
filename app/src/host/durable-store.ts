// HostStore の Durable Object のアダプタ（`ctx.storage`。SQLite バックエンドのキーと値）。1 つの値は 2MB までなので、
// 状態の JSON と資料の本文は 1MB ごとの塊に分けて置く（文字で 512K＝UTF-16 で 1MiB）。
// キー：meta／copy（塊の数）と copy:<i>／mat:<ID>（ハッシュ・行数・塊の数）と matc:<ID>:<i>／op:<seq 15 桁>／key:<ID>／att:<キー>。
// commit は、先に要るものを読み、そのあと await を挟まずに書き・消す（Durable Object は、その間の書き込みを 1 つにまとめて書く）。
import {
  type AttemptLog,
  EMPTY_HOST_META,
  type HostCopy,
  type HostMeta,
  type HostOpEntry,
  type HostStore,
  type HostWrite,
  invariant,
  type MaterialBody,
  type StoredKey,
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

interface ChunkHead {
  readonly chunks: number;
}
interface MaterialHead extends ChunkHead {
  readonly hash: string;
  readonly lines: number;
}

export class DurableHostStore implements HostStore {
  readonly attempts: AttemptLog;

  constructor(private readonly storage: DurableStorageLike) {
    this.attempts = {
      count: async (key, sinceMs) =>
        ((await storage.get(`att:${key}`)) as number[] | undefined)?.filter((t) => t >= sinceMs).length ?? 0,
      record: async (key, atMs) => {
        const before = ((await storage.get(`att:${key}`)) as number[] | undefined) ?? [];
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

  async readMeta(): Promise<HostMeta> {
    return ((await this.storage.get('meta')) as HostMeta | undefined) ?? EMPTY_HOST_META;
  }

  async readCopy(): Promise<HostCopy | undefined> {
    const head = (await this.storage.get('copy')) as ChunkHead | undefined;
    if (head === undefined) return undefined;
    return JSON.parse(await this.readChunks('copy:', head)) as HostCopy;
  }

  async readMaterial(id: string): Promise<MaterialBody | undefined> {
    const head = (await this.storage.get(`mat:${id}`)) as MaterialHead | undefined;
    if (head === undefined) return undefined;
    return { text: await this.readChunks(`matc:${id}:`, head), hash: head.hash, lines: head.lines };
  }

  async readMaterials(): Promise<ReadonlyMap<string, MaterialBody>> {
    const heads = await this.storage.list({ prefix: 'mat:' });
    const out = new Map<string, MaterialBody>();
    for (const [key, raw] of heads) {
      const id = key.slice('mat:'.length);
      const head = raw as MaterialHead;
      out.set(id, { text: await this.readChunks(`matc:${id}:`, head), hash: head.hash, lines: head.lines });
    }
    return out;
  }

  async readOps(after: number): Promise<readonly HostOpEntry[]> {
    const all = await this.storage.list({ prefix: 'op:' });
    return [...all.values()].map((v) => v as HostOpEntry).filter((o) => o.seq > after);
  }

  async commit(w: HostWrite): Promise<void> {
    const puts: Record<string, unknown> = { meta: w.meta };
    const deletes: string[] = [];

    // 先に読む（古い塊の数・消す資料・消す op）
    if (w.copy !== undefined) {
      const old = (await this.storage.get('copy')) as ChunkHead | undefined;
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
        for (let i = kept; i < (raw as MaterialHead).chunks; i++) deletes.push(`matc:${id}:${i}`);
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
      for (const [key, raw] of await this.storage.list({ prefix: 'op:' }))
        if ((raw as HostOpEntry).seq <= through) deletes.push(key);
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
    const all = [...(await this.storage.list({ prefix: 'key:' })).values()] as StoredKey[];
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
    const key = (await this.storage.get(`key:${id}`)) as StoredKey | undefined;
    if (key !== undefined) await this.storage.put({ [`key:${id}`]: { ...key, lastUsedAt: at } });
  }
}
