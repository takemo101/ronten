// ホスト型の手元の側：接続先（`.ronten/host.json`）と、ホストで受けた op の取り込み（状態の書き手はここ＝store）。
// 取り込みは、排他の中で 1 件ずつ適用し（写しの ID を手元の ID に付け替える）：人の op は受信箱へ、AI の op（ホストの MCP）は
// 手元の AI の往復として記録する。適用した op・往復の記録と取り込んだ seq を 1 つのコミットで書く。
import { z } from 'zod';
import {
  type Applied,
  applyAiInput,
  applyHumanOp,
  bodyLines,
  type Clock,
  type Config,
  type ConversationBasis,
  type CreatedIds,
  createdIds,
  fail,
  type HostAiEntry,
  type HostOpEntry,
  hostCopyOf,
  idMap,
  isHostHumanOp,
  type MaterialId,
  ok,
  type Result,
  referencedIds,
  remapIds,
  type State,
} from '../shared';
import { commitWrites, type FileWrite } from './commit';
import { sourceReader } from './evidence';
import { readIfExists } from './files';
import { withLock } from './lock';
import { materialFileWrites, materialHash, materialReader } from './materials';
import { parseJsonWith } from './parse';
import { hostConfigFile } from './paths';
import { aiApplyContext, readProject, readSnapWrites } from './project';
import { roundWrite, stateWrite } from './repository';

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

/** 取り込んだ項目 1 件（human：受信箱に by つきで入った。ai：手元の往復 round になった） */
export interface ImportedOp {
  readonly seq: number;
  readonly kind: HostOpEntry['kind'];
  readonly by: string | null;
  readonly change: string;
  readonly round?: number;
}

/** 手元で通らず飛ばした項目 1 件（op は op の種類。ai は列の op の種類を「・」でつないだもの） */
export interface SkippedOp {
  readonly seq: number;
  readonly kind: HostOpEntry['kind'];
  readonly op: string;
  readonly by: string | null;
  readonly reason: string;
}

/** ホストの MCP で書いた AI の往復の、往復の記録の一言（だれの API キーか） */
export const hostAiMessage = (entry: Pick<HostAiEntry, 'by' | 'input'>): string =>
  `（${entry.by ?? 'API キー'}・ホストの MCP で）${entry.input.message ? ` ${entry.input.message}` : ''}`;

export interface ImportOutcome {
  readonly applied: readonly ImportedOp[];
  readonly skipped: readonly SkippedOp[];
  /** 取り込み済みの op の seq（host.json の pulled） */
  readonly pulled: number;
}

/** 取ってきた op の出どころ：接続先の URL と、取ってきたときの取り込み済みの seq（host.json の pulled） */
export interface PulledFrom {
  readonly url: string;
  readonly pulled: number;
}

/**
 * ホストで受けた op を取り込む（`host pull`）。pulled より後の項目を seq の順に適用する：
 * 前の項目で写しにできた ID は、同じ項目で手元にできた ID に付け替え（idMap・remapIds）る。
 * 人の op（kind: human）は受信箱に by つきで積む。AI の op（kind: ai）は手元の AI の op として適用し（資料の照合も手元で）、
 * ホストで受けた時刻で、往復の記録に「（キーの名前・ホストの MCP で）」と残す。
 * 手元で通らない項目は飛ばして理由を返す（その項目が写しで作った ID を指す後ろの項目も飛ばす）。
 * 適用した op（状態・資料の本文・往復の記録・読み終えた版）と host.json の pulled は 1 つのコミットで書く（二重に取り込まない）。
 * 取ってくるあいだに接続先（URL）か取り込み済みの seq が変わっていたら（別の host pull・接続先の書き換え）、何も書かない
 */
export function importHostOps(
  root: string,
  from: PulledFrom,
  entries: readonly HostOpEntry[],
  clock: Clock,
): Promise<Result<ImportOutcome, string>> {
  return withLock(root, () => {
    const host = readHostConfig(root);
    if (!host.ok) return host;
    if (host.value === null) return fail('.ronten/host.json がありません（先に host publish --url <URL>）');
    const config = host.value;
    if (config.url !== from.url || config.pulled !== from.pulled)
      return fail(
        'ホストの op を取ってくるあいだに、接続先か取り込み済みの番号（.ronten/host.json）が変わりました。何も取り込んでいません。もう一度やり直してください',
      );
    const data = readProject(root, clock.now());
    if (!data.ok) return data;
    let state = data.value.state;
    const map = new Map<string, string>();
    /** 写しで作られたが、手元の ID と対にならなかった ID */
    const orphans = new Set<string>();
    const writes = new Map<MaterialId, string | null>();
    /** 往復の記録・読み終えた版の本文 */
    const files: FileWrite[] = [];
    const read = sourceReader(root);
    const onDisk = materialReader(root);
    /** 資料の本文：同じ取り込みで前の項目が書く本文があれば、その本文（ファイルはまだ古い） */
    const materialBody = (id: MaterialId) => {
      const text = writes.get(id);
      return typeof text === 'string' ? { text, hash: materialHash(text), lines: bodyLines(text) } : onDisk(id);
    };
    const applied: ImportedOp[] = [];
    const skipped: SkippedOp[] = [];
    let pulled = config.pulled;
    for (const entry of [...entries].sort((a, b) => a.seq - b.seq)) {
      if (entry.seq <= pulled) continue;
      pulled = entry.seq;
      const hostCreated = Object.values(entry.created).flat();
      const skip = (reason: string): void => {
        for (const id of hostCreated) orphans.add(id);
        const op = entry.kind === 'ai' ? entry.input.ops.map((o) => o.op).join('・') : entry.op.op;
        skipped.push({ seq: entry.seq, kind: entry.kind, op, by: entry.by, reason });
      };
      if (entry.kind === 'human' && !isHostHumanOp(entry.op)) {
        skip('ホストでは受けない op です');
        continue;
      }
      const missing = referencedIds(entry).filter((id) => orphans.has(id));
      if (missing.length) {
        skip(`飛ばした op で作られた ${[...new Set(missing)].join('・')} を指しています`);
        continue;
      }
      // ホストの op は、ホストで受けた時刻で適用する。人の op は受けた人のもの
      let r: Result<Applied, string>;
      let round: number | undefined;
      const remapped = remapIds(entry, map);
      if (remapped.kind === 'ai') {
        const { input } = remapped;
        r = applyAiInput(state, input, { ...aiApplyContext(root, state, entry.at, read), materialBody });
        if (r.ok) {
          round = r.value.state.seq.round;
          const record = roundWrite(root, {
            n: round,
            by: 'ai',
            at: entry.at,
            ops: input.ops,
            message: hostAiMessage(remapped),
            changes: r.value.changes,
          });
          if (!record.ok) return record;
          files.push(record.value);
          for (const snap of readSnapWrites(root, input.ops, r.value.state, read))
            if (!files.some((w) => w.file === snap.file)) files.push(snap);
        }
      } else r = applyHumanOp(state, remapped.op, { now: entry.at, hash: materialHash }, entry.by ?? undefined);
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
      applied.push({
        seq: entry.seq,
        kind: entry.kind,
        by: entry.by,
        change: r.value.changes.join('・'),
        ...(round === undefined ? {} : { round }),
      });
    }
    if (pulled !== config.pulled)
      commitWrites(root, [
        ...(applied.length ? [...files, ...materialFileWrites(root, state, writes), stateWrite(root, state)] : []),
        hostConfigWrite(root, { ...config, pulled }),
      ]);
    return ok({ applied, skipped, pulled });
  });
}

/**
 * ホストに写すもの：状態（AI との会話を外した写し。hostCopyOf）と、資料のもとにしたもののうち外した AI との会話の数・設定・
 * 資料の本文（本文のファイルが無い資料は送らない）
 */
export function hostSnapshot(
  root: string,
  now: string,
): Result<
  {
    readonly state: State;
    readonly config: Config;
    readonly conversationBasis: ConversationBasis;
    readonly materials: Record<string, string>;
  },
  string
> {
  const data = readProject(root, now);
  if (!data.ok) return data;
  const read = materialReader(root);
  const materials: Record<string, string> = {};
  for (const m of Object.values(data.value.state.materials)) {
    const body = read(m.id);
    if (body !== null) materials[m.id] = body.text;
  }
  return ok({ ...data.value, ...hostCopyOf(data.value.state), materials });
}

/** 写しで作られた ID のうち、手元の ID と対にならなかったもの（種類ごとに、手元でできた数より後ろ） */
const unpaired = (host: CreatedIds, local: CreatedIds): string[] =>
  (Object.keys(host) as (keyof CreatedIds)[]).flatMap((kind) => host[kind].slice(local[kind].length));
