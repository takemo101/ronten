// 設定（.ronten/config.json）の形。前の版の設定の欄（parties・internalParty・staleDays・tables・factKinds）は読むときに捨てる
// （人は状態の名簿に、区分は決まった 4 つに）。
import { z } from 'zod';
import { SOURCE_ROLES } from './vocab';

export const sourceRuleSchema = z.object({
  glob: z.string().min(1),
  role: z.enum(SOURCE_ROLES).default('material'),
});

export const configSchema = z.object({
  version: z.literal(1).default(1),
  name: z.string().default(''),
  sources: z.array(sourceRuleSchema).default([{ glob: '**/*.md', role: 'material' }]),
  exclude: z.array(z.string()).default(['node_modules/**', '**/node_modules/**']),
  includeHidden: z.boolean().default(false),
  /** 返事待ちのスレッドが、この日数を過ぎても返事が無ければ「遅れ」と出す */
  replyDays: z.number().int().positive().default(7),
  maxChunkChars: z.number().int().min(1000).default(12000),
  /** AI が毎回読む、案件の注意（相手に見せる文の書き方など）。客先に出す版には入れない */
  notes: z.string().default(''),
});
export type Config = z.infer<typeof configSchema>;
