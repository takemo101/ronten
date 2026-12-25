// 画面へ渡す形（view）と起動データの zod の形。画面（web）がサーバーの応答・雛形の起動データを受け取る境界で 1 回だけ parse する。
// 型は view.ts が正本：ここは状態の形（state.ts）を extend して作り、型とずれた・欄を書き忘れたら tsc が落ちる（shapeOf）。
// 未知の欄は落とさない（parse は通り、出力から外れるだけ）。
import { z } from 'zod';
import {
  conclusionSchema,
  decisionSchema,
  deletionSchema,
  issueSchema,
  materialSchema,
  messageSchema,
  noteSchema,
  personSchema,
  threadSchema,
} from './state';
import {
  type Boot,
  LINT_KINDS,
  type View,
  type ViewConclusion,
  type ViewDecision,
  type ViewHost,
  type ViewIssue,
  type ViewLink,
  type ViewLint,
  type ViewMaterial,
  type ViewMessage,
  type ViewPerson,
  type ViewRound,
  type ViewThread,
  type ViewTodo,
  type ViewTrash,
} from './view';
import {
  DECISION_STATES,
  decisionIdSchema,
  issueIdSchema,
  LINK_TYPES,
  materialIdSchema,
  messageIdSchema,
  personIdSchema,
  THREAD_STATES,
  threadIdSchema,
} from './vocab';

/** 型の欄のうち、スキーマの出力に無いもの（省ける欄も数える） */
type Missing<T, S extends z.ZodType> = Exclude<keyof T, keyof z.output<S>>;

/**
 * 型 T の形のスキーマ：出力が T に当てはまり（satisfies と同じ）、T の欄をすべて持つ（省ける欄の書き忘れも、2 つ目の引数を求めて tsc が落ちる）。
 * 形の確かめだけで、実行では schema をそのまま返す
 */
const shapeOf =
  <T>() =>
  <S extends z.ZodType<T>>(
    schema: S,
    ..._missing: [Missing<T, S>] extends [never] ? [] : [欄が足りない: Missing<T, S>]
  ) =>
    schema;

const actorSchema = z.enum(['ai', 'human']);
const countSchema = z.number().int().min(0);

const viewPersonSchema = shapeOf<ViewPerson>()(personSchema.extend({ threads: countSchema, agreed: countSchema }));

const viewMessageSchema = shapeOf<ViewMessage>()(
  messageSchema.extend({ answered: z.boolean(), done: z.boolean(), cleared: z.boolean() }),
);

const viewDecisionSchema = shapeOf<ViewDecision>()(
  decisionSchema.extend({
    state: z.enum(DECISION_STATES),
    supersededBy: decisionIdSchema.nullable(),
    label: z.string().nullable(),
  }),
);

const lastSchema = shapeOf<NonNullable<ViewThread['last']>>()(
  z.object({ by: personIdSchema.nullable(), name: z.string().nullable(), text: z.string(), at: z.string().nullable() }),
);

const viewThreadSchema = shapeOf<ViewThread>()(
  threadSchema.extend({
    state: z.enum(THREAD_STATES),
    waitingSince: z.string().nullable(),
    late: z.boolean(),
    unread: z.boolean(),
    messages: z.array(viewMessageSchema),
    decisions: z.array(decisionIdSchema),
    last: lastSchema.nullable(),
    activity: z.string(),
  }),
);

const viewLinkSchema = shapeOf<ViewLink>()(
  z.object({
    type: z.enum(LINK_TYPES),
    dir: z.enum(['out', 'in']),
    issue: issueIdSchema,
    title: z.string(),
    note: z.string(),
  }),
);

const viewMaterialSchema = shapeOf<ViewMaterial>()(
  materialSchema.extend({
    edited: z.boolean(),
    missing: z.boolean(),
    lines: countSchema,
    conversationBasis: countSchema,
  }),
);

const viewConclusionSchema = shapeOf<ViewConclusion>()(conclusionSchema.extend({ review: z.boolean() }));

const viewIssueSchema = shapeOf<ViewIssue>()(
  issueSchema.omit({ conclusion: true, links: true }).extend({
    conclusion: viewConclusionSchema.nullable(),
    threads: z.array(threadIdSchema),
    decisions: z.array(decisionIdSchema),
    links: z.array(viewLinkSchema),
    counts: z.object({
      threads: countSchema,
      active: countSchema,
      pending: countSchema,
      waiting: countSchema,
      late: countSchema,
      unread: countSchema,
    }),
    activity: z.string(),
  }),
);

const viewTodoSchema = shapeOf<ViewTodo>()(
  z.object({
    kind: z.enum(['conclusion', 'decision', 'speaker']),
    issue: issueIdSchema.nullable(),
    thread: threadIdSchema.nullable(),
    decision: decisionIdSchema.nullable(),
    name: z.string().nullable(),
  }),
);

const viewLintSchema = shapeOf<ViewLint>()(
  z.object({
    kind: z.enum(LINT_KINDS),
    target: z.union([materialIdSchema, decisionIdSchema]),
    reasons: z.array(z.string()),
  }),
);

/** ゴミ箱の 1 件の、種類によらない欄 */
const trashBase = z.object({
  title: z.string(),
  deleted: deletionSchema,
  issue: issueIdSchema.nullable(),
  thread: threadIdSchema.nullable(),
  threads: countSchema,
});

const viewTrashSchema = shapeOf<ViewTrash>()(
  z.discriminatedUnion('kind', [
    trashBase.extend({ kind: z.literal('issue'), id: issueIdSchema }),
    trashBase.extend({ kind: z.literal('thread'), id: threadIdSchema }),
    trashBase.extend({ kind: z.literal('message'), id: messageIdSchema }),
    trashBase.extend({ kind: z.literal('material'), id: materialIdSchema }),
  ]),
);

const viewRoundSchema = shapeOf<ViewRound>()(
  z.object({
    n: z.number().int(),
    by: actorSchema,
    at: z.string(),
    message: z.string().nullable(),
    changes: z.array(z.string()),
  }),
);

const viewHostSchema = shapeOf<ViewHost>()(
  z.object({ publishedAt: z.string(), user: z.string().nullable(), pending: countSchema }),
);

const viewModeSchema = z.enum(['static', 'live', 'host']);

const unknownSpeakerSchema = shapeOf<View['unknownSpeakers'][number]>()(
  z.object({ name: z.string(), count: countSchema, threads: z.array(threadIdSchema) }),
);

const sourcesSchema = shapeOf<View['sources']>()(
  z.object({ total: countSchema, unread: countSchema, changed: countSchema, missing: countSchema }),
);

const inboxSchema = shapeOf<View['inbox']>()(
  z.object({ count: countSchema, changes: z.array(z.string()), issues: z.array(issueIdSchema) }),
);

export const viewSchema = shapeOf<View>()(
  z.object({
    mode: viewModeSchema,
    host: viewHostSchema.optional(),
    project: z.string(),
    generatedAt: z.string(),
    me: personIdSchema.nullable(),
    people: z.array(viewPersonSchema),
    unknownSpeakers: z.array(unknownSpeakerSchema),
    issues: z.array(viewIssueSchema),
    threads: z.array(viewThreadSchema),
    decisions: z.array(viewDecisionSchema),
    materials: z.array(viewMaterialSchema),
    asks: z.array(viewMessageSchema),
    aiCleared: z.record(z.string(), countSchema),
    trash: z.array(viewTrashSchema),
    todo: z.array(viewTodoSchema),
    lint: z.array(viewLintSchema),
    overview: noteSchema.nullable(),
    brief: noteSchema.extend({ behind: countSchema }).nullable(),
    sources: sourcesSchema,
    ai: z.object({ live: z.boolean() }),
    recent: z.array(viewRoundSchema),
    inbox: inboxSchema,
    replyDays: z.number(),
    timezone: z.string(),
  }),
);

/** 起動データ（view が null は、live・host が最初の view をサーバーから読むとき。static には view が要る） */
export const bootSchema = shapeOf<Boot>()(
  z
    .object({
      mode: viewModeSchema,
      view: viewSchema.nullable(),
      materialTexts: z.record(z.string(), z.string()).optional(),
    })
    .refine((boot) => boot.view !== null || boot.mode !== 'static', {
      message: 'static の起動データに view がありません',
      path: ['view'],
    }),
);
