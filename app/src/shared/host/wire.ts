// ホスト（Cloudflare Workers）と手元の CLI のあいだの HTTP の本文・応答の形（zod）。受ける側が境界で一度だけ parse する。
//
//   GET  /api/host/status        → hostStatusSchema
//   GET  /api/host/ops?after=<seq> → hostOpsSchema
//   POST /api/host/publish       publishBodySchema → publishResultSchema（409 は hostConflictSchema）
//   POST /api/host/ack           ackBodySchema → ackResultSchema
//   POST /api/host/keys          keyAddBodySchema → keyCreatedSchema
//   GET  /api/host/keys          → keyListSchema
//   DELETE /api/host/keys/:id    → {ok: true}
//
// 失敗は、ほかの経路と同じ `{ok: false, errors}`（hostFailureSchema）。
import { z } from 'zod';
import { applyInputSchema, configSchema, humanOpSchema, renamedOp } from '../model';

const idList = z.array(z.string()).readonly();
export const createdIdsSchema = z.object({
  person: idList,
  issue: idList,
  thread: idList,
  message: idList,
  decision: idList,
  material: idList,
});

/** ホストの今。version はホストが読める状態の版（手元と違えば host deploy で更新する） */
export const hostStatusSchema = z.object({
  version: z.number().int(),
  /** 最後に publish した時刻（まだなら null） */
  publishedAt: z.string().nullable(),
  /** publish した回数 */
  revision: z.number().int().min(0),
  /** ホストで受けて、まだ手元が取り込んで ack していない op の数 */
  pending: z.number().int().min(0),
});
export type HostStatus = z.infer<typeof hostStatusSchema>;

const entryBase = {
  seq: z.number().int().min(1),
  at: z.string(),
  /** human：ログインした人（Basic のユーザー名か Access のメールアドレス）。ai：API キーの名前 */
  by: z.string().nullable(),
  /** この項目で写しに新しくできた ID（手元で取り込むときの付け替えに使う） */
  created: createdIdsSchema,
};

// ホストに残った op は、前の版の名前（hide_message・withdraw_message など）でも今の名前にして読む

/** 画面で受けた人の op（kind の無い項目は、kind を足す前に積んだ人の op） */
export const hostHumanEntrySchema = z.object({
  ...entryBase,
  kind: z.literal('human').default('human'),
  op: z.preprocess(renamedOp, humanOpSchema),
});
export type HostHumanEntry = z.infer<typeof hostHumanEntrySchema>;

/** MCP（write のキー）で受けた AI の op の列（`ronten apply` の標準入力と同じ形。ID は写しのまま） */
export const hostAiEntrySchema = z.object({
  ...entryBase,
  kind: z.literal('ai'),
  input: z.preprocess(
    (raw) =>
      typeof raw === 'object' && raw !== null && 'ops' in raw && Array.isArray(raw.ops)
        ? { ...raw, ops: raw.ops.map(renamedOp) }
        : raw,
    applyInputSchema,
  ),
});
export type HostAiEntry = z.infer<typeof hostAiEntrySchema>;

/** ホストで受けた op の列の 1 件 */
export const hostOpEntrySchema = z.union([hostAiEntrySchema, hostHumanEntrySchema]);
export type HostOpEntry = z.infer<typeof hostOpEntrySchema>;

export const hostOpsSchema = z.object({ ops: z.array(hostOpEntrySchema) });
export type HostOps = z.infer<typeof hostOpsSchema>;

/**
 * 写しを置く。through は手元が取り込み済みの op の seq（これより後の op がホストに残っていれば 409 pending）。
 * version は状態の版（ホストの版と違えば 409 version）。state は版を確かめてから状態の形で parse する
 */
export const publishBodySchema = z.object({
  through: z.number().int().min(0),
  version: z.number().int(),
  state: z.unknown(),
  config: configSchema,
  /** 資料 ID → もとにしたもののうち、写しから外した AI との会話の数（hostCopyOf。前の版の CLI は送らない） */
  conversationBasis: z.record(z.string(), z.number().int().min(1)).default({}),
  /** 資料の本文（資料 ID → 本文） */
  materials: z.record(z.string(), z.string()),
});
export type PublishBody = z.infer<typeof publishBodySchema>;

export const publishResultSchema = z.object({
  ok: z.literal(true),
  revision: z.number().int().min(1),
  publishedAt: z.string(),
});
export type PublishResult = z.infer<typeof publishResultSchema>;

/** 409：pending＝手元がまだ取り込んでいない op がある（pull からやり直す）／version＝状態の版が違う（host deploy で更新） */
export const hostConflictSchema = z.object({
  ok: z.literal(false),
  kind: z.enum(['pending', 'version']),
  errors: z.array(z.string()),
});
export type HostConflict = z.infer<typeof hostConflictSchema>;

export const ackBodySchema = z.object({ through: z.number().int().min(0) });
export type AckBody = z.infer<typeof ackBodySchema>;

export const ackResultSchema = z.object({ ok: z.literal(true), pending: z.number().int().min(0) });
export type AckResult = z.infer<typeof ackResultSchema>;

// ---------- API キー（/mcp に入る鍵。read＝読むだけ・write＝読む＋AI の op） ----------

export const KEY_SCOPES = ['read', 'write'] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

/** 作る：name は見分けるための名前（ホストの MCP で書いた op の「だれ」）。expiresAt は未来の時刻（ISO 8601）か null（無期限） */
export const keyAddBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  scope: z.enum(KEY_SCOPES).default('read'),
  expiresAt: z.iso.datetime({ offset: true }).nullable().default(null),
});
export type KeyAddBody = z.infer<typeof keyAddBodySchema>;

/** 一覧の 1 行（秘密・ハッシュは含まない） */
export const hostKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** 秘密の頭（`rtk_` ＋ 6 文字）。見分けるためだけ */
  prefix: z.string(),
  scope: z.enum(KEY_SCOPES),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  status: z.enum(['active', 'expired']),
});
export type HostKey = z.infer<typeof hostKeySchema>;

export const keyListSchema = z.object({ keys: z.array(hostKeySchema) });

/** 作った応答（秘密はこの応答だけ） */
export const keyCreatedSchema = z.object({ ok: z.literal(true), key: hostKeySchema, secret: z.string() });
export type KeyCreated = z.infer<typeof keyCreatedSchema>;

export const hostFailureSchema = z.object({ ok: z.literal(false), errors: z.array(z.string()) });
