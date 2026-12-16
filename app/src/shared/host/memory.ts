// メモリの HostStore（テストと、host dev のファイルの保存の土台）。書くたびに persist（あれば）へ全体を渡す。
// 読み書きは写し（structuredClone）で：呼び出し側が持った値を直しても、保存は変わらない（Durable Object と同じ）。
import type { MaterialBody } from '../ops/context';
import {
  type AttemptLog,
  EMPTY_HOST_META,
  type HostMeta,
  type HostStore,
  type HostWrite,
  type StoredCopy,
  type StoredKey,
} from './ports';
import { THROTTLE_WINDOW_MS } from './throttle';
import type { HostOpEntry } from './wire';

/** 保存の全体 */
export interface HostData {
  meta: HostMeta;
  copy: StoredCopy | null;
  materials: Record<string, MaterialBody>;
  ops: HostOpEntry[];
  keys: StoredKey[];
  attempts: Record<string, number[]>;
}

export const emptyHostData = (): HostData => ({
  meta: EMPTY_HOST_META,
  copy: null,
  materials: {},
  ops: [],
  keys: [],
  attempts: {},
});

export class InMemoryHostStore implements HostStore {
  private readonly data: HostData;
  readonly attempts: AttemptLog;

  constructor(
    initial: HostData = emptyHostData(),
    private readonly persist?: (data: HostData) => void,
  ) {
    this.data = structuredClone(initial);
    const data = this.data;
    const save = () => this.save();
    this.attempts = {
      async count(key, sinceMs) {
        return (data.attempts[key] ?? []).filter((t) => t >= sinceMs).length;
      },
      async record(key, atMs) {
        data.attempts[key] = [...(data.attempts[key] ?? []).filter((t) => t >= atMs - THROTTLE_WINDOW_MS), atMs];
        save();
      },
    };
  }

  private save(): void {
    this.persist?.(this.data);
  }

  async readMeta(): Promise<HostMeta> {
    return { ...this.data.meta };
  }
  async readCopy(): Promise<StoredCopy | undefined> {
    return this.data.copy === null ? undefined : structuredClone(this.data.copy);
  }
  async readMaterial(id: string): Promise<MaterialBody | undefined> {
    return Object.hasOwn(this.data.materials, id) ? this.data.materials[id] : undefined;
  }
  async readMaterials(): Promise<ReadonlyMap<string, MaterialBody>> {
    return new Map(Object.entries(this.data.materials));
  }
  async readOps(after: number): Promise<readonly HostOpEntry[]> {
    return structuredClone(this.data.ops.filter((o) => o.seq > after));
  }
  async commit(w: HostWrite): Promise<void> {
    const d = this.data;
    d.meta = { ...w.meta };
    if (w.copy !== undefined) d.copy = structuredClone(w.copy);
    if (w.materials !== undefined) {
      if (w.materials.replace) d.materials = {};
      for (const [id, body] of w.materials.set) d.materials[id] = { ...body };
    }
    if (w.dropThrough !== undefined) {
      const through = w.dropThrough;
      d.ops = d.ops.filter((o) => o.seq > through);
    }
    if (w.appendOp !== undefined) d.ops.push(structuredClone(w.appendOp));
    this.save();
  }

  async listKeys(): Promise<readonly StoredKey[]> {
    return this.data.keys.map((k) => ({ ...k }));
  }
  async findKeyByHash(keyHash: string): Promise<StoredKey | undefined> {
    const k = this.data.keys.find((x) => x.keyHash === keyHash);
    return k === undefined ? undefined : { ...k };
  }
  async addKey(key: StoredKey): Promise<boolean> {
    if (this.data.keys.some((k) => k.keyHash === key.keyHash)) return false;
    this.data.keys.push({ ...key });
    this.save();
    return true;
  }
  async deleteKey(id: string): Promise<boolean> {
    const before = this.data.keys.length;
    this.data.keys = this.data.keys.filter((k) => k.id !== id);
    if (this.data.keys.length === before) return false;
    this.save();
    return true;
  }
  async touchKey(id: string, at: string): Promise<void> {
    this.data.keys = this.data.keys.map((k) => (k.id === id ? { ...k, lastUsedAt: at } : k));
    this.save();
  }
}
