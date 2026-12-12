// ホスト型のユースケース（純粋。保存は HostStore のポート）。手元が正本：手元が publish で写しを置き、ホストでは人の op
// （ask_ai を除く）だけを受けて写しに適用し、列に積む。手元は列を pull で取り込み、ack で知らせる。
// 書き込みは 1 つずつ（serial）。Workers では 1 つの Durable Object がこれを持つ（状態の書き手は 1 か所）。
import { applyHumanOp } from '../apply';
import type { MaterialId } from '../ids';
import { type HumanOp, STATE_VERSION, stateSchema, type View } from '../model';
import { bodyLines, type Clock, type MaterialBody, type MaterialReader } from '../ops/context';
import { fail, ok, type Result } from '../result';
import { sha256Hex } from '../sha256';
import { buildView } from '../view';
import type { HostError } from './errors';
import { parseHostInput } from './parse';
import { type HostCopy, type HostMeta, type HostStore, type RandomSource, webRandom } from './ports';
import { createdIds, isHostHumanOp } from './sync';
import type { AckResult, HostOpEntry, HostOps, HostStatus, PublishBody, PublishResult } from './wire';

export interface HostCore {
  readonly store: HostStore;
  readonly clock: Clock;
  readonly random: RandomSource;
  /** 書き込みを 1 つずつ流す（読んで・適用して・書くあいだに、ほかの書き込みを挟まない） */
  serial<T>(job: () => Promise<T>): Promise<T>;
}

export function hostCore(store: HostStore, clock: Clock, random: RandomSource = webRandom): HostCore {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    store,
    clock,
    random,
    serial(job) {
      const run = tail.then(job, job);
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
}

/** 資料の本文（ハッシュは store の materialHash と同じ値） */
export const materialBodyOf = (text: string): MaterialBody => ({
  text,
  hash: sha256Hex(text),
  lines: bodyLines(text),
});

const pendingOf = (meta: HostMeta): number => Math.max(0, meta.seq - meta.acked);

export async function hostStatus(core: HostCore): Promise<HostStatus> {
  const meta = await core.store.readMeta();
  return { version: STATE_VERSION, publishedAt: meta.publishedAt, revision: meta.revision, pending: pendingOf(meta) };
}

/**
 * 写しを置く：版を確かめ（違えば version）・through より後の op が残っていれば pending・状態の形を parse して、
 * 状態・設定・資料の本文を差し替える。through までの op は列から消す。seq は through より小さくしない
 * （ホストを作り直しても、手元の pulled より後の番号から積む）
 */
export function publishCopy(core: HostCore, body: PublishBody): Promise<Result<PublishResult, HostError>> {
  return core.serial(async () => {
    if (body.version !== STATE_VERSION) return fail({ kind: 'version', host: STATE_VERSION, given: body.version });
    const meta = await core.store.readMeta();
    if (meta.seq > body.through) return fail({ kind: 'pending', pending: meta.seq - body.through });
    const state = parseHostInput(stateSchema, body.state, 'state');
    if (!state.ok) return fail({ kind: 'invalid', errors: state.errors });
    const unknown = Object.keys(body.materials).filter((id) => !Object.hasOwn(state.value.materials, id));
    if (unknown.length > 0)
      return fail({ kind: 'invalid', errors: [`materials に状態に無い資料があります：${unknown.join('、')}`] });
    const set = new Map<string, MaterialBody>();
    for (const [id, text] of Object.entries(body.materials)) set.set(id, materialBodyOf(text));
    const now = core.clock.now();
    const next: HostMeta = {
      publishedAt: now,
      revision: meta.revision + 1,
      seq: Math.max(meta.seq, body.through),
      acked: Math.max(meta.acked, body.through),
    };
    await core.store.commit({
      meta: next,
      copy: { state: state.value, config: body.config },
      materials: { replace: true, set },
      dropThrough: next.seq,
    });
    return ok({ ok: true, revision: next.revision, publishedAt: now });
  });
}

export interface OpenCopy {
  readonly meta: HostMeta;
  readonly copy: HostCopy;
}

/** 写しを開く。まだ無ければ unpublished。ホストを新しい版にしたあと、古い版の写しは version（publish し直す） */
export async function openCopy(core: HostCore): Promise<Result<OpenCopy, HostError>> {
  const [meta, copy] = await Promise.all([core.store.readMeta(), core.store.readCopy()]);
  if (copy === undefined) return fail({ kind: 'unpublished' });
  if (copy.state.version !== STATE_VERSION) return fail({ kind: 'version', host: STATE_VERSION, given: STATE_VERSION });
  return ok({ meta, copy });
}

/** 資料の本文を読む口（同期。view・find・show が使う）。資料の本文を全部読んでから作る */
export async function hostMaterialReader(core: HostCore): Promise<MaterialReader> {
  const all = await core.store.readMaterials();
  return (id) => all.get(id) ?? null;
}

/** 画面の形（mode: host。最近の往復は持たない。AI は待っていない） */
export async function hostView(core: HostCore, opened: OpenCopy, user: string | null): Promise<View> {
  const { meta, copy } = opened;
  const view = buildView(copy.state, copy.config, {
    mode: 'host',
    now: core.clock.now(),
    aiLive: false,
    materials: await hostMaterialReader(core),
  });
  return { ...view, host: { publishedAt: meta.publishedAt ?? '', user, pending: pendingOf(meta) } };
}

export interface AppliedOnHost extends OpenCopy {
  readonly changes: readonly string[];
}

/** 人の op を写しに適用して列に積む（ask_ai は受けない）。by はログインした人 */
export function applyHostOp(core: HostCore, op: HumanOp, by: string | null): Promise<Result<AppliedOnHost, HostError>> {
  return core.serial(async () => {
    if (!isHostHumanOp(op))
      return fail({ kind: 'invalid', errors: [`ホストでは ${op.op} を受けません（AI に聞くのは手元で）`] });
    const opened = await openCopy(core);
    if (!opened.ok) return opened;
    const { meta, copy } = opened.value;
    const at = core.clock.now();
    const r = applyHumanOp(copy.state, op, { now: at, hash: sha256Hex }, by ?? undefined);
    if (!r.ok) return fail({ kind: 'invalid', errors: r.errors });
    const set = new Map<string, MaterialBody>();
    for (const [id, text] of r.value.materialWrites as ReadonlyMap<MaterialId, string | null>)
      if (text !== null) set.set(id, materialBodyOf(text));
    const entry: HostOpEntry = { seq: meta.seq + 1, at, by, op, created: createdIds(copy.state, r.value.state) };
    const next: HostMeta = { ...meta, seq: entry.seq };
    const nextCopy: HostCopy = { state: r.value.state, config: copy.config };
    await core.store.commit({
      meta: next,
      copy: nextCopy,
      ...(set.size > 0 ? { materials: { replace: false, set } } : {}),
      appendOp: entry,
    });
    return ok({ meta: next, copy: nextCopy, changes: r.value.changes });
  });
}

export async function hostOps(core: HostCore, after: number): Promise<HostOps> {
  return { ops: [...(await core.store.readOps(after))] };
}

/** 手元が through まで取り込んだ（列から消す）。ホストの最後の番号より先は数えない */
export function ackOps(core: HostCore, through: number): Promise<AckResult> {
  return core.serial(async () => {
    const meta = await core.store.readMeta();
    const acked = Math.max(meta.acked, Math.min(through, meta.seq));
    const next: HostMeta = { ...meta, acked };
    if (acked !== meta.acked) await core.store.commit({ meta: next, dropThrough: acked });
    return { ok: true, pending: pendingOf(next) };
  });
}
