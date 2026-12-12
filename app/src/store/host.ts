// ホスト型の手元の側：接続先（`.ronten/host.json`）と、ホストで受けた人の op の取り込み（状態の書き手はここ＝store）。
// 取り込みは、排他の中で 1 件ずつ人の op として適用し（写しの ID を手元の ID に付け替える）、適用した op と取り込んだ seq を 1 つのコミットで書く。
import { z } from 'zod';
import {
  applyHumanOp,
  type Clock,
  type Config,
  type CreatedIds,
  createdIds,
  fail,
  type HostOpEntry,
  type HumanOp,
  idMap,
  isHostHumanOp,
  type MaterialId,
  ok,
  type Result,
  remapIds,
  type State,
} from '../shared';
import { commitWrites, type FileWrite } from './commit';
import { readIfExists } from './files';
import { withLock } from './lock';
import { materialFileWrites, materialHash, materialReader } from './materials';
import { parseJsonWith } from './parse';
import { hostConfigFile } from './paths';
import { readProject } from './project';
import { stateWrite } from './repository';

export const HOST_AUTHS = ['basic', 'access'] as const;
export type HostAuth = (typeof HOST_AUTHS)[number];

/** `.ronten/host.json`：ホストの URL・認証の方式・取り込み済みの op の seq。秘密（パスワード・トークン）は置かない */
const hostConfigSchema = z.object({
  url: z.string().min(1),
  auth: z.enum(HOST_AUTHS),
  pulled: z.number().int().min(0),
});
export type HostConfig = z.infer<typeof hostConfigSchema>;

/** 接続先。まだ無ければ null */
export function readHostConfig(root: string): Result<HostConfig | null, string> {
  const raw = readIfExists(hostConfigFile(root));
  if (raw === undefined) return ok(null);
  return parseJsonWith(hostConfigSchema, raw.toString('utf8'), '.ronten/host.json');
}

const hostConfigWrite = (root: string, config: HostConfig): FileWrite => ({
  file: hostConfigFile(root),
  data: `${JSON.stringify(config, null, 2)}\n`,
});

/**
 * 接続先を書く（URL・認証の方式だけを変える）。前と違う URL なら、別のホストなので取り込み済みの seq を 0 から数え直す。
 * 書いた接続先を返す
 */
export function saveHostTarget(root: string, url: string, auth: HostAuth): Promise<Result<HostConfig, string>> {
  return withLock(root, () => {
    const current = readHostConfig(root);
    if (!current.ok) return current;
    const pulled = current.value?.url === url ? current.value.pulled : 0;
    const next: HostConfig = { url, auth, pulled };
    commitWrites(root, [hostConfigWrite(root, next)]);
    return ok(next);
  });
}

/** 取り込んだ op 1 件（受信箱に by つきで入った） */
export interface ImportedOp {
  readonly seq: number;
  readonly by: string | null;
  readonly change: string;
}

/** 手元で通らず飛ばした op 1 件 */
export interface SkippedOp {
  readonly seq: number;
  readonly op: HumanOp['op'];
  readonly by: string | null;
  readonly reason: string;
}

export interface ImportOutcome {
  readonly applied: readonly ImportedOp[];
  readonly skipped: readonly SkippedOp[];
  /** 取り込み済みの op の seq（host.json の pulled） */
  readonly pulled: number;
}

/** op の中の文字列の値のうち、ids にあるもの（写しで作られたが手元の ID と対にならなかった ID を指していないか） */
function mentioned(op: unknown, ids: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (ids.has(v)) found.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(op);
  return found;
}

/**
 * ホストで受けた op を取り込む（`host pull`）。pulled より後の op を seq の順に、手元で人の op として適用する：
 * 前の op で写しにできた ID は、同じ op で手元にできた ID に付け替え（idMap・remapIds）、受信箱に by つきで積む。
 * 手元で通らない op は飛ばして理由を返す（その op が写しで作った ID を指す後ろの op も飛ばす）。
 * 適用した op（状態・資料の本文）と host.json の pulled は 1 つのコミットで書く（二重に取り込まない）
 */
export function importHostOps(
  root: string,
  entries: readonly HostOpEntry[],
  clock: Clock,
): Promise<Result<ImportOutcome, string>> {
  return withLock(root, () => {
    const host = readHostConfig(root);
    if (!host.ok) return host;
    if (host.value === null) return fail('.ronten/host.json がありません（先に host publish --url <URL>）');
    const config = host.value;
    const data = readProject(root, clock.now());
    if (!data.ok) return data;
    let state = data.value.state;
    const map = new Map<string, string>();
    /** 写しで作られたが、手元の ID と対にならなかった ID */
    const orphans = new Set<string>();
    const writes = new Map<MaterialId, string | null>();
    const applied: ImportedOp[] = [];
    const skipped: SkippedOp[] = [];
    let pulled = config.pulled;
    for (const entry of [...entries].sort((a, b) => a.seq - b.seq)) {
      if (entry.seq <= pulled) continue;
      pulled = entry.seq;
      const hostCreated = Object.values(entry.created).flat();
      const skip = (reason: string): void => {
        for (const id of hostCreated) orphans.add(id);
        skipped.push({ seq: entry.seq, op: entry.op.op, by: entry.by, reason });
      };
      if (!isHostHumanOp(entry.op)) {
        skip('ホストでは受けない op です');
        continue;
      }
      const missing = mentioned(entry.op, orphans);
      if (missing.length) {
        skip(`飛ばした op で作られた ${[...new Set(missing)].join('・')} を指しています`);
        continue;
      }
      const op = remapIds(entry.op, map);
      // ホストの op は、ホストで受けた時刻で、受けた人のものとして適用する
      const r = applyHumanOp(state, op, { now: entry.at, hash: materialHash }, entry.by ?? undefined);
      if (!r.ok) {
        skip(r.errors.join('・'));
        continue;
      }
      const local = createdIds(state, r.value.state);
      for (const [from, to] of idMap(entry.created, local)) map.set(from, to);
      for (const id of unpaired(entry.created, local)) orphans.add(id);
      // 同じ資料の本文を続けて直したときは、最後の本文（front matter だけの書き直しは、前の本文を保つ）
      for (const [id, text] of r.value.materialWrites) writes.set(id, text ?? writes.get(id) ?? null);
      state = r.value.state;
      applied.push({ seq: entry.seq, by: entry.by, change: r.value.changes.join('・') });
    }
    if (pulled !== config.pulled)
      commitWrites(root, [
        ...(applied.length ? [...materialFileWrites(root, state, writes), stateWrite(root, state)] : []),
        hostConfigWrite(root, { ...config, pulled }),
      ]);
    return ok({ applied, skipped, pulled });
  });
}

/** ホストに写すもの：状態・設定・資料の本文（本文のファイルが無い資料は送らない） */
export function hostSnapshot(
  root: string,
  now: string,
): Result<{ readonly state: State; readonly config: Config; readonly materials: Record<string, string> }, string> {
  const data = readProject(root, now);
  if (!data.ok) return data;
  const read = materialReader(root);
  const materials: Record<string, string> = {};
  for (const m of Object.values(data.value.state.materials)) {
    const body = read(m.id);
    if (body !== null) materials[m.id] = body.text;
  }
  return ok({ ...data.value, materials });
}

/** 写しで作られた ID のうち、手元の ID と対にならなかったもの（種類ごとに、手元でできた数より後ろ） */
const unpaired = (host: CreatedIds, local: CreatedIds): string[] =>
  (Object.keys(host) as (keyof CreatedIds)[]).flatMap((kind) => host[kind].slice(local[kind].length));
