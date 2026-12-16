// 手元とホストの ID の付け替え（純粋）。ホストの写しと手元の状態は、同じ採番から別々に進むので、
// ホストで新しくできた ID（論点・スレッド・決定など）は、手元で同じ op を適用してできた ID と違うことがある。
// ホストは op ごとに「新しくできた ID」（created）を記録し、手元は取り込むときに、同じ op でできた手元の ID と対にして、
// 後ろの op の中の写しの ID を手元の ID に置き換える。置き換えるのは op の参照の欄（ID・@ref・人の参照）だけで、
// 本文・題・理由・出どころの印（key）は、ID と同じ字面でも触らない。
import { byId, ID_KINDS, type IdKind } from '../ids';
import type { AiOp, ApplyInput, HumanOp, State } from '../model';

/** op で新しくできた ID（種類ごとに、作った順＝番号の順） */
export type CreatedIds = { readonly [K in IdKind]: readonly string[] };

const ID_KIND_LIST = Object.keys(ID_KINDS) as IdKind[];

/** 種類 → 状態の表 */
const tableOf = (state: State, kind: IdKind): Readonly<Record<string, { readonly id: string }>> => {
  switch (kind) {
    case 'person':
      return state.people;
    case 'issue':
      return state.issues;
    case 'thread':
      return state.threads;
    case 'message':
      return state.messages;
    case 'decision':
      return state.decisions;
    case 'material':
      return state.materials;
  }
};

/** before に無く after にある ID（種類ごとに番号の順） */
export function createdIds(before: State, after: State): CreatedIds {
  const out = {} as Record<IdKind, string[]>;
  for (const kind of ID_KIND_LIST) {
    const old = tableOf(before, kind);
    out[kind] = Object.values(tableOf(after, kind))
      .filter((v) => !Object.hasOwn(old, v.id))
      .sort(byId)
      .map((v) => v.id);
  }
  return out;
}

/** 何もできなかったとき */
export const NO_CREATED_IDS: CreatedIds = {
  person: [],
  issue: [],
  thread: [],
  message: [],
  decision: [],
  material: [],
};

/** 写しの ID → 手元の ID（種類ごとに順に対にする。数が合わない分は対にしない。同じ ID どうしは入れない） */
export function idMap(host: CreatedIds, local: CreatedIds): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const kind of ID_KIND_LIST) {
    const h = host[kind];
    const l = local[kind];
    const n = Math.min(h.length, l.length);
    for (let i = 0; i < n; i++) {
      const from = h[i];
      const to = l[i];
      if (from !== undefined && to !== undefined && from !== to) map.set(from, to);
    }
  }
  return map;
}

type Elem<T> = T extends readonly (infer E)[] ? E : T;
/** 参照の欄の値：文字列（その配列・null も）なら true、オブジェクト（その配列も）なら入れ子の表 */
type RefField<V> = V extends string ? true : V extends object ? RefSpec<V> : never;
/** op の参照の欄の表（欄の名前は op の形から。書いていない欄は参照ではない） */
type RefSpec<T> = { readonly [K in Exclude<keyof T, 'op'>]?: RefField<Elem<NonNullable<T[K]>>> };
/** op の種類ごとの参照の欄の表。op を足すと、ここで型エラーになる */
type RefTable<O extends { readonly op: string }> = { readonly [K in O['op']]: RefSpec<Extract<O, { readonly op: K }>> };

/** 人の op の参照の欄（shared/model/ops.ts の `*IdSchema` の欄） */
const HUMAN_REFS: RefTable<HumanOp> = {
  confirm_decision: { decision: true, agreed: true },
  unconfirm_decision: { decision: true },
  reject_decision: { decision: true },
  retire_decision: { decision: true },
  add_decision: { issue: true, thread: true, message: true, agreed: true },
  confirm_conclusion: { issue: true },
  unconfirm_conclusion: { issue: true },
  reject_conclusion: { issue: true },
  ask_ai: { thread: true, issue: true, material: true, message: true },
  clear_ai: { thread: true, issue: true, material: true },
  unclear_ai: { thread: true, issue: true, material: true },
  memo: { thread: true, issue: true },
  say: { thread: true, by: true, draft: true },
  edit_message: { message: true },
  add_material: { issues: true },
  update_material: { material: true, issues: true },
  edit_material: { material: true },
  attach_material: { material: true, message: true },
  detach_material: { material: true, message: true },
  add_person: {},
  update_person: { person: true },
  link_speaker: { person: true },
  add_issue: {},
  update_issue: { issue: true },
  add_thread: { issue: true, with: true },
  update_thread: { thread: true, with: true },
  move_thread: { thread: true, issue: true },
  unlink: { issue: true, to: true },
  settle_thread: { thread: true },
  delete_issue: { issue: true },
  restore_issue: { issue: true },
  delete_thread: { thread: true },
  restore_thread: { thread: true },
  delete_message: { message: true },
  restore_message: { message: true },
  delete_material: { material: true },
  restore_material: { material: true },
};

const MATERIAL_BASIS_REFS = { messages: true, decisions: true, materials: true } as const;

/** AI の op の参照の欄（`*IdSchema`・`*Ref`・人の参照 personRef の欄。ref は列の中の名前で、参照ではない） */
const AI_REFS: RefTable<AiOp> = {
  add_person: {},
  update_person: { person: true },
  add_issue: {},
  update_issue: { issue: true },
  merge_issues: { from: true, into: true },
  link: { issue: true, to: true },
  unlink: { issue: true, to: true },
  ingest: { thread: { issue: true, with: true }, messages: { by: true } },
  update_thread: { thread: true, issue: true, with: true },
  reviewed: { threads: true },
  note: { thread: true, issue: true, replyTo: true },
  draft: { thread: true },
  edit_message: { message: true },
  propose_decision: { issue: true, thread: true, message: true, agreed: true, replaces: true },
  withdraw_decision: { decision: true },
  propose_conclusion: { issue: true, agreed: true, decisions: true },
  overview: {},
  brief: {},
  mark_read: {},
  add_material: { issues: true, basis: MATERIAL_BASIS_REFS, attach: true },
  update_material: { material: true, issues: true, basis: MATERIAL_BASIS_REFS, attach: true },
  read_material: { materials: true },
  delete_issue: { issue: true },
  restore_issue: { issue: true },
  delete_thread: { thread: true },
  restore_thread: { thread: true },
  delete_message: { message: true },
  restore_message: { message: true },
  delete_material: { material: true },
  restore_material: { material: true },
};

/** 表の形を問わずにたどる（型は表を書く側で確かめた） */
type LooseSpec = Readonly<Record<string, true | object | undefined>>;

/** 欄の値の参照を f で置き換える。変わらなければ同じ値を返す（写さない） */
function mapField(v: unknown, spec: true | object, f: (ref: string) => string): unknown {
  if (Array.isArray(v)) {
    const out = v.map((x) => mapField(x, spec, f));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (spec === true) return typeof v === 'string' ? f(v) : v;
  return v !== null && typeof v === 'object' ? mapRefs(v, spec as LooseSpec, f) : v;
}

/** 表にある参照の欄だけを f で置き換えた写し（変わらなければ同じオブジェクト） */
function mapRefs<T extends object>(value: T, spec: LooseSpec, f: (ref: string) => string): T {
  let out: Record<string, unknown> | undefined;
  for (const [key, sub] of Object.entries(spec)) {
    if (sub === undefined) continue;
    const v: unknown = Reflect.get(value, key);
    const next = mapField(v, sub, f);
    if (next !== v) {
      out ??= { ...(value as Record<string, unknown>) };
      out[key] = next;
    }
  }
  return (out ?? value) as T;
}

/** ホストの列の 1 件の op（人の op か、AI の op の列） */
export type HostEntryOp =
  | { readonly kind: 'human'; readonly op: HumanOp }
  | { readonly kind: 'ai'; readonly input: ApplyInput };

/** 参照の欄だけを f で置き換えた写し（変わらなければ同じオブジェクト） */
function mapEntryRefs<E extends HostEntryOp>(entry: E, f: (ref: string) => string): E {
  const e: HostEntryOp = entry;
  if (e.kind === 'human') {
    const op = mapRefs(e.op, HUMAN_REFS[e.op.op], f);
    return op === e.op ? entry : { ...entry, op };
  }
  const ops = e.input.ops.map((o) => mapRefs(o, AI_REFS[o.op], f));
  return ops.some((o, i) => o !== e.input.ops[i]) ? { ...entry, input: { ...e.input, ops } } : entry;
}

/** op の参照の欄のうち、map の鍵と一致するものを置き換えた写し（本文・題・理由・出どころの印は置き換えない） */
export const remapIds = <E extends HostEntryOp>(entry: E, map: ReadonlyMap<string, string>): E =>
  map.size === 0 ? entry : mapEntryRefs(entry, (ref) => map.get(ref) ?? ref);

/** op の参照の欄の値（ID・@ref・人の参照。本文・題・理由・出どころの印は見ない） */
export function referencedIds(entry: HostEntryOp): string[] {
  const found: string[] = [];
  mapEntryRefs(entry, (ref) => {
    found.push(ref);
    return ref;
  });
  return found;
}

/** ホストで受けない人の op：AI との会話（AI に聞く・その会話のクリア。AI のものはホストで封印し、会話は写さない） */
type LocalOnlyOp = 'ask_ai' | 'clear_ai' | 'unclear_ai';

/** ホストで受ける人の op（AI との会話を除く全部）。人の op を足すと、ここで型エラーになる */
const HOST_OP_TABLE: Readonly<Record<Exclude<HumanOp['op'], LocalOnlyOp>, true>> = {
  confirm_decision: true,
  unconfirm_decision: true,
  reject_decision: true,
  retire_decision: true,
  add_decision: true,
  confirm_conclusion: true,
  unconfirm_conclusion: true,
  reject_conclusion: true,
  memo: true,
  say: true,
  edit_message: true,
  add_material: true,
  update_material: true,
  edit_material: true,
  attach_material: true,
  detach_material: true,
  add_person: true,
  update_person: true,
  link_speaker: true,
  add_issue: true,
  update_issue: true,
  add_thread: true,
  update_thread: true,
  move_thread: true,
  unlink: true,
  settle_thread: true,
  delete_issue: true,
  restore_issue: true,
  delete_thread: true,
  restore_thread: true,
  delete_message: true,
  restore_message: true,
  delete_material: true,
  restore_material: true,
};

/** ホストで受ける人の op */
export type HostHumanOp = Exclude<HumanOp, { readonly op: LocalOnlyOp }>;

/** ホストで受ける人の op の種類 */
export const HOST_HUMAN_OPS: ReadonlySet<HumanOp['op']> = new Set(Object.keys(HOST_OP_TABLE) as HumanOp['op'][]);

export const isHostHumanOp = (op: HumanOp): op is HostHumanOp => HOST_HUMAN_OPS.has(op.op);
