// ホスト型のユースケース（純粋。保存は HostStore のポート）。手元が正本：手元が publish で写しを置き、ホストでは
// 画面の人の op（ask_ai を除く）と、MCP（write のキー）の AI の op（資料のファイルの照合が要るものを除く）を受けて写しに適用し、列に積む。
// 手元は列を pull で取り込み、ack で知らせる。
// 書き込みは 1 つずつ（serial）。Workers では 1 つの Durable Object がこれを持つ（状態の書き手は 1 か所）。
import { applyAiInput, applyHumanOp, sendInbox } from '../apply';
import { buildDigest } from '../digest';
import type { MaterialId } from '../ids';
import { type ApplyInput, type HumanOp, STATE_VERSION, stateSchema, type View } from '../model';
import { type AiApplyContext, bodyLines, type Clock, type MaterialBody, type MaterialReader } from '../ops/context';
import { fail, ok, type Result } from '../result';
import { sha256Hex } from '../sha256';
import { buildView, type ConversationBasis } from '../view';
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
    const unknown = [...Object.keys(body.materials), ...Object.keys(body.conversationBasis)].filter(
      (id) => !Object.hasOwn(state.value.materials, id),
    );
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
      copy: { state: state.value, config: body.config, conversationBasis: body.conversationBasis },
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
  if ('staleVersion' in copy) return fail({ kind: 'version', host: STATE_VERSION, given: STATE_VERSION });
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
    conversationBasis: copy.conversationBasis,
  });
  return { ...view, host: { publishedAt: meta.publishedAt ?? '', user, pending: pendingOf(meta) } };
}

export interface AppliedOnHost extends OpenCopy {
  readonly changes: readonly string[];
}

/** 人の op を写しに適用して列に積む（AI との会話の op は受けない）。by はログインした人 */
export function applyHostOp(core: HostCore, op: HumanOp, by: string | null): Promise<Result<AppliedOnHost, HostError>> {
  return core.serial(async () => {
    if (!isHostHumanOp(op))
      return fail({ kind: 'invalid', errors: [`ホストでは ${op.op} を受けません（AI との会話は手元で）`] });
    const opened = await openCopy(core);
    if (!opened.ok) return opened;
    const { meta, copy } = opened.value;
    const at = core.clock.now();
    const r = applyHumanOp(copy.state, op, { now: at, hash: sha256Hex }, by ?? undefined);
    if (!r.ok) return fail({ kind: 'invalid', errors: r.errors });
    const set = new Map<string, MaterialBody>();
    for (const [id, text] of r.value.materialWrites as ReadonlyMap<MaterialId, string | null>)
      if (text !== null) set.set(id, materialBodyOf(text));
    const entry: HostOpEntry = {
      seq: meta.seq + 1,
      at,
      by,
      kind: 'human',
      op,
      created: createdIds(copy.state, r.value.state),
    };
    const next: HostMeta = { ...meta, seq: entry.seq };
    const nextCopy: HostCopy = { ...copy, state: r.value.state };
    await core.store.commit({
      meta: next,
      copy: nextCopy,
      ...(set.size > 0 ? { materials: { replace: false, set } } : {}),
      appendOp: entry,
    });
    return ok({ meta: next, copy: nextCopy, changes: r.value.changes });
  });
}

/** ホストでは照合できない（資料のファイルが無い）ときの答え */
export const HOST_NO_SOURCE_FILES =
  'ホストでは資料のファイルを照合できません。手元の AI（ronten apply）で取り込んでください';

/**
 * ホストでは適用できない AI の op（資料のファイルとの照合が要るもの）：path のあるスレッドへの取り込み・行（lines）を書いた発言・
 * 元の資料の path。path の無いスレッド（Slack・メール・Backlog の貼り付け）と、元の資料の note は通す
 */
export function hostApplyProblems(input: ApplyInput): string[] {
  const problems: string[] = [];
  input.ops.forEach((op, i) => {
    const at = `ops[${i}]（${op.op}）`;
    switch (op.op) {
      case 'ingest':
        if (op.thread.path != null) problems.push(`${at}：thread.path：${HOST_NO_SOURCE_FILES}`);
        op.messages.forEach((m, j) => {
          if (m.lines !== undefined) problems.push(`${at}：messages[${j}].lines：${HOST_NO_SOURCE_FILES}`);
        });
        return;
      case 'add_material':
      case 'update_material':
        if (op.from?.path !== undefined) problems.push(`${at}：from.path：${HOST_NO_SOURCE_FILES}`);
        return;
      default:
        return;
    }
  });
  return problems;
}

/** AI がもとにしたもの（basis）を書き直した資料は、外した AI との会話を数えない（basis は置き換えなので、もう含まない） */
function withoutRebased(counts: ConversationBasis, input: ApplyInput): ConversationBasis {
  const rebased = new Set<string>();
  for (const op of input.ops) if (op.op === 'update_material' && op.basis !== undefined) rebased.add(op.material);
  if (!Object.keys(counts).some((id) => rebased.has(id))) return counts;
  return Object.fromEntries(Object.entries(counts).filter(([id]) => !rebased.has(id)));
}

export interface AiAppliedOnHost {
  /** 写しの往復の番号（手元で取り込むと、手元の番号になる） */
  readonly round: number;
  readonly changes: readonly string[];
}

/**
 * AI の op の列（MCP の ronten_apply）を写しに適用して、列に 1 件（kind: ai）として積む。全部を検査してから書く。
 * 資料のファイルの照合が要るものはエラー（hostApplyProblems。path のある既存のスレッドへの取り込みも照合で止まる）。
 * mark_read の「今の版」は、写しの資料の一覧のハッシュ（最後に scan した版）。by は API キーの名前
 */
export function applyHostAiInput(
  core: HostCore,
  input: ApplyInput,
  by: string,
): Promise<Result<AiAppliedOnHost, HostError>> {
  return core.serial(async () => {
    const problems = hostApplyProblems(input);
    if (problems.length) return fail({ kind: 'invalid', errors: problems });
    const opened = await openCopy(core);
    if (!opened.ok) return opened;
    const { meta, copy } = opened.value;
    const at = core.clock.now();
    const ctx: AiApplyContext = {
      now: at,
      hash: sha256Hex,
      resolveEvidence: () => fail(HOST_NO_SOURCE_FILES),
      currentHash: (path) =>
        Object.hasOwn(copy.state.sources, path) ? (copy.state.sources[path]?.hash ?? null) : null,
      isFile: () => false,
      materialBody: await hostMaterialReader(core),
    };
    const r = applyAiInput(copy.state, input, ctx);
    if (!r.ok) return fail({ kind: 'invalid', errors: r.errors });
    const set = new Map<string, MaterialBody>();
    for (const [id, text] of r.value.materialWrites as ReadonlyMap<MaterialId, string | null>)
      if (text !== null) set.set(id, materialBodyOf(text));
    const entry: HostOpEntry = {
      seq: meta.seq + 1,
      at,
      by,
      kind: 'ai',
      input,
      created: createdIds(copy.state, r.value.state),
    };
    await core.store.commit({
      meta: { ...meta, seq: entry.seq },
      copy: { ...copy, state: r.value.state, conversationBasis: withoutRebased(copy.conversationBasis, input) },
      ...(set.size > 0 ? { materials: { replace: false, set } } : {}),
      appendOp: entry,
    });
    return ok({ round: r.value.state.seq.round, changes: r.value.changes });
  });
}

/**
 * 写しの受信箱（ホストの画面の人の op と、publish したときの手元の受信箱）を 1 つの往復にして、その digest を返す（待たない）。
 * 受信箱が空なら null。写しは受信箱を空にして往復の番号を進めるだけで、往復は記録しない（手元は人の op を取り込んで、手元で往復にする）。
 * 列には積まない（publish で写しごと置き換わる）
 */
export function pullOnHost(core: HostCore): Promise<Result<string | null, HostError>> {
  return core.serial(async () => {
    const opened = await openCopy(core);
    if (!opened.ok) return opened;
    const { meta, copy } = opened.value;
    if (copy.state.inbox.length === 0) return ok(null);
    const now = core.clock.now();
    const sent = sendInbox(copy.state, undefined, now);
    if (!sent.ok) return fail({ kind: 'invalid', errors: sent.errors });
    const state = { ...sent.value.state, cursor: { aiSeenRound: sent.value.round.n } };
    await core.store.commit({ meta, copy: { ...copy, state } });
    return ok(
      buildDigest(state, copy.config, { now, rounds: [sent.value.round], materials: await hostMaterialReader(core) }),
    );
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
