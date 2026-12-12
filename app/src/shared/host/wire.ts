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
import { configSchema, humanOpSchema } from '../model';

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

/** ホストで受けた人の op の 1 件。by はログインした人（Basic のユーザー名か Access のメールアドレス） */
export const hostOpEntrySchema = z.object({
  seq: z.number().int().min(1),
  at: z.string(),
  by: z.string().nullable(),
  op: humanOpSchema,
  /** この op で写しに新しくできた ID（手元で取り込むときの付け替えに使う） */
  created: createdIdsSchema,
});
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

// ---------- API キー（/mcp に入る鍵。scope は read だけ） ----------

export const KEY_SCOPES = ['read'] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

/** 作る：name は見分けるための名前。expiresAt は未来の時刻（ISO 8601）か null（無期限） */
export const keyAddBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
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
