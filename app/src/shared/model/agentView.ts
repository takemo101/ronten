// 画面から動かすエージェント（手元の画面だけ。判断 37）の今：サーバー（server/agent/runner.ts）が返し、画面が境界で parse する。
// 案件のデータではない（状態に保存しない）。文（途中の答え・していること・確認）はエージェントの文字＝データ。
import { z } from 'zod';

/** 使えるエージェント */
export const AGENT_IDS = ['claude', 'codex', 'agy', 'omp', 'opencode', 'pi', 'grok'] as const;
export type AgentId = (typeof AGENT_IDS)[number];
export const agentIdSchema = z.enum(AGENT_IDS);

/** 画面で選べる設定：モデルと、考える深さ（effort） */
export const AGENT_SETTING_KINDS = ['model', 'effort'] as const;
export type AgentSettingKind = (typeof AGENT_SETTING_KINDS)[number];

/** エージェントが出した選択肢（名前はエージェントの文字＝データ） */
export const agentOptionSchema = z.object({ id: z.string(), name: z.string(), group: z.string().nullable() });
export type AgentOption = z.infer<typeof agentOptionSchema>;

/** いまの値（null は、まだ分からない＝エージェントの設定のまま）と、選べるもの（null は、まだ読んでいない。空は、選ぶものが無い） */
const agentSettingSchema = z.object({
  current: agentOptionSchema.nullable(),
  choices: z.array(agentOptionSchema).nullable(),
});

/** したこと 1 つ。文字はどれもエージェント・案件のデータ */
const agentActivitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), id: z.string(), text: z.string() }),
  z.object({ kind: z.literal('thought'), id: z.string(), text: z.string() }),
  z.object({
    kind: z.literal('tool'),
    id: z.string(),
    title: z.string(),
    /** 書いた中身（ronten の apply の op ごとの 1 行） */
    lines: z.array(z.string()),
    /** ronten のほかの道具の入力（コマンドなど） */
    input: z.string().nullable(),
    output: z.string().nullable(),
    state: z.enum(['running', 'done', 'failed']),
  }),
]);
export type AgentActivity = z.infer<typeof agentActivitySchema>;

/**
 * off＝選んでいない（ターミナルの会話から使う）、idle＝選んである（頼むと動く）、working＝動いている、
 * asking＝人の許可を待っている、failed＝動かせなかった・途中で止まった
 */
export const agentViewSchema = z.object({
  agents: z.array(
    z.object({
      id: agentIdSchema,
      label: z.string(),
      /** 案件の内容の送り先 */
      provider: z.string(),
      /** 確認を出さずにすることがあるもの（選ぶときに見せる。無ければ null） */
      silent: z.string().nullable(),
      /** この PC で起こせるか */
      ready: z.boolean(),
      /** 起こせない理由と、入れ方（ターミナルで打つもの。無ければ null） */
      why: z.string().nullable(),
      install: z.string().nullable(),
    }),
  ),
  selected: agentIdSchema.nullable(),
  settings: z.object({ model: agentSettingSchema, effort: agentSettingSchema }),
  status: z.enum(['off', 'idle', 'working', 'asking', 'failed']),
  /** いまの（最後の）頼みの、始まりと終わりの時刻（until が null は、動いている間） */
  since: z.string().nullable(),
  until: z.string().nullable(),
  /** いま頼んでいる操作が触った論点（「AI が作業中」を出す所） */
  issues: z.array(z.string()),
  /** いまの（終わっていれば最後の）頼みで、したこと・していること（起きた順） */
  log: z.array(agentActivitySchema),
  /** 人に聞いている許可 */
  request: z.object({ id: z.number(), text: z.string(), detail: z.string().nullable() }).nullable(),
  error: z.object({ text: z.string(), command: z.string().nullable() }).nullable(),
});
export type AgentView = z.infer<typeof agentViewSchema>;
