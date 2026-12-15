// 手元とホストの ID の付け替え（純粋）。ホストの写しと手元の状態は、同じ採番から別々に進むので、
// ホストで新しくできた ID（論点・スレッド・決定など）は、手元で同じ op を適用してできた ID と違うことがある。
// ホストは op ごとに「新しくできた ID」（created）を記録し、手元は取り込むときに、同じ op でできた手元の ID と対にして、
// 後ろの op の中の写しの ID を手元の ID に置き換える。
import { byId, ID_KINDS, type IdKind } from '../ids';
import type { HumanOp, State } from '../model';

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

/** op の中の文字列の値のうち、map の鍵と完全に一致するものを置き換えた写し（鍵の名前は置き換えない） */
export function remapIds<T>(op: T, map: ReadonlyMap<string, string>): T {
  if (map.size === 0) return op;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return map.get(v) ?? v;
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      return out;
    }
    return v;
  };
  return walk(op) as T;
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
