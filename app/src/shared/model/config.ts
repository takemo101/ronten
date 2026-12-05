// 設定（.ronten/config.json）の形。
import { z } from 'zod';
import { ITEM_STATUSES, SOURCE_ROLES } from './vocab';

// ---------- 設定（.ronten/config.json） ----------

export const sourceRuleSchema = z.object({
  glob: z.string().min(1),
  role: z.enum(SOURCE_ROLES).default('material'),
});

/** 確認先：名前だけ（`"発注元"`）か、名前と別名。読むときに `{ name, aliases }` へそろえる */
export const partySchema = z
  .union([z.string().min(1), z.object({ name: z.string().min(1), aliases: z.array(z.string().min(1)).default([]) })])
  .transform((p) => (typeof p === 'string' ? { name: p, aliases: [] } : p));

/** 既存の確認一覧（Excel・CSV の表）を、機械で確認事項と回答に取り込む設定 */
export const tableSchema = z.object({
  glob: z.string().min(1),
  /** Excel のシート名。省くと最初のシート */
  sheet: z.string().optional(),
  /** 見出しの行（1 始まり） */
  headerRow: z.number().int().min(1).default(1),
  /** 見出しの名前 → 確認事項・回答の欄 */
  columns: z.object({
    id: z.string().min(1),
    text: z.string().min(1),
    background: z.string().optional(),
    party: z.string().optional(),
    status: z.string().optional(),
    answer: z.string().optional(),
    /** 回答した人 */
    answerFrom: z.string().optional(),
    /** 回答の日付 */
    answerAt: z.string().optional(),
    /** ronten の確認事項の ID（`K-0012`）の列。export の CSV を相手の台帳に貼ったとき、同じ確認事項に戻す */
    ronten: z.string().optional(),
  }),
  /** 表の状態の言葉 → ronten の状態 */
  statusMap: z.record(z.string(), z.enum(ITEM_STATUSES)).default({}),
  /** 見出しの名前 → この値の行は取り込まない */
  skip: z.record(z.string(), z.array(z.string())).default({}),
});

export const configSchema = z.object({
  version: z.literal(1).default(1),
  name: z.string().default(''),
  sources: z.array(sourceRuleSchema).default([{ glob: '**/*.md', role: 'material' }]),
  exclude: z.array(z.string()).default(['node_modules/**', '**/node_modules/**']),
  includeHidden: z.boolean().default(false),
  parties: z.array(partySchema).default([]),
  internalParty: z.string().min(1).default('社内'),
  staleDays: z.number().int().positive().default(14),
  /** 相手に送ってから、この日数を過ぎても返事が無ければ「返事が来ていない」と出す */
  replyDays: z.number().int().positive().default(7),
  maxChunkChars: z.number().int().min(1000).default(12000),
  tables: z.array(tableSchema).default([]),
  /** AI が毎回読む、案件の注意（相手に見せる文の書き方など）。相手に渡す書き出しには入れない */
  notes: z.string().default(''),
  /** 決まりの区分（案件の言葉）。propose_fact の kind を省くと先頭 */
  factKinds: z.array(z.string().trim().min(1)).min(1).default(['確定', '進める前提', '今回対応', '次期', '拒否']),
});
export type Config = z.infer<typeof configSchema>;
export type TableConfig = z.infer<typeof tableSchema>;
