// op の形（AI の apply と、画面の人の op）。境界（標準入力・HTTP の本文）で一度だけ parse する。
// 人の参照（personRef）は、P-… の ID・同じ列の @ref・名前か別名（apply の中で人の名簿と照らす）。
import { z } from 'zod';
import { refPattern } from '../ids';
import {
  AI_MATERIAL_KINDS,
  CHANNELS,
  DECISION_KINDS,
  decisionIdSchema,
  issueIdSchema,
  LINK_TYPES,
  linesSchema,
  materialIdSchema,
  messageIdSchema,
  PERSON_SIDES,
  personIdSchema,
  threadIdSchema,
} from './vocab';

/** 資料のファイルとの照合の入力：パス・行（省ける。行の範囲・1 行・`"12-14"`）・引用 */
const evidenceInputSchema = z.object({
  path: z.string().min(1),
  lines: z.union([linesSchema, z.number().int().min(1), z.string()]).optional(),
  quote: z.string().min(1),
});
export type EvidenceInput = z.infer<typeof evidenceInputSchema>;

const issueRef = z.string().regex(refPattern('issue'));
const threadRef = z.string().regex(refPattern('thread'));
const messageRef = z.string().regex(refPattern('message'));
const decisionRef = z.string().regex(refPattern('decision'));
const materialRef = z.string().regex(refPattern('material'));
/** 資料の本文（Markdown。前後の空白は残す。空は不可） */
const markdown = z.string().refine((s) => s.trim() !== '', '本文が空です');
/** 資料の元：案件の中のファイル（root からの相対パス。あるか確かめる）か、どこから来たかの説明。どちらかは要る */
const materialFromSchema = z
  .object({ path: z.string().trim().min(1).optional(), note: z.string().trim().min(1).optional() })
  .refine((f) => f.path !== undefined || f.note !== undefined, '元の資料の path か note のどちらかが要ります');
/** まとめた資料のもとにしたもの（発言・決定・ほかの資料。ID か同じ列の @ref） */
const materialBasisSchema = z.object({
  messages: z.array(z.string().regex(refPattern('message'))).default([]),
  decisions: z.array(z.string().regex(refPattern('decision'))).default([]),
  materials: z.array(z.string().regex(refPattern('material'))).default([]),
});
/** 人：P-… か @ref か、名前・別名（名簿と照らす。知らない名前はエラー。取り込みの発言者だけは、知らない名前を名前のまま残す） */
const personRef = z.string().trim().min(1);
const text = z.string().trim().min(1);
const ref = z.string().regex(/^[\w-]+$/);
const nullableText = z.string().trim().min(1).nullable();
/** 発言の日時：`YYYY-MM-DD`・`YYYY-MM-DDTHH:mm`（秒・タイムゾーンも可）。分からなければ null */
const whenSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/u,
    '日時は YYYY-MM-DD か YYYY-MM-DDTHH:mm で書いてください',
  )
  .nullable();
const urlSchema = z.string().url().nullable();

/** 取り込むメッセージ 1 件（ingest） */
const ingestMessageSchema = z.object({
  /** 出どころの中の、そのメッセージの印（Slack の ts・Backlog のコメント ID・QA表の行と列）。同じ key は 2 度取り込まない */
  key: z.string().trim().min(1).optional(),
  /** 発言者：P-…・@ref・名前か別名。名簿に無い名前は、名前のまま残す（画面の「だれか分からない発言者」） */
  by: personRef,
  at: whenSchema.optional(),
  /** 発言の原文（要約しない） */
  text,
  url: urlSchema.optional(),
  /** スレッドに path があるとき、原文（text）が資料のどこにあるか。text そのものを資料と照合する（根拠の無い文を作らない） */
  lines: z.union([linesSchema, z.number().int().min(1), z.string()]).optional(),
});
export type IngestMessage = z.infer<typeof ingestMessageSchema>;

const aiOpSchema = z.discriminatedUnion('op', [
  // ---------- 人 ----------
  z.object({
    op: z.literal('add_person'),
    ref: ref.optional(),
    name: text,
    org: z.string().trim().default(''),
    role: z.string().trim().default(''),
    side: z.enum(PERSON_SIDES),
    decider: z.boolean().default(false),
    aliases: z.array(text).default([]),
  }),
  z.object({
    op: z.literal('update_person'),
    person: personRef,
    name: text.optional(),
    org: z.string().trim().optional(),
    role: z.string().trim().optional(),
    side: z.enum(PERSON_SIDES).optional(),
    decider: z.boolean().optional(),
    aliases: z.array(text).optional(),
  }),
  // ---------- 論点 ----------
  z.object({ op: z.literal('add_issue'), ref: ref.optional(), title: text, chapter: nullableText.optional() }),
  z.object({
    op: z.literal('update_issue'),
    issue: issueRef,
    title: text.optional(),
    chapter: nullableText.optional(),
  }),
  z.object({ op: z.literal('merge_issues'), from: z.array(issueIdSchema).min(1), into: issueRef }),
  /** 論点から別の論点へ関連を付ける（同じ相手・同じ種類があれば note を書き直す） */
  z.object({ op: z.literal('link'), issue: issueRef, to: issueRef, type: z.enum(LINK_TYPES), note: text }),
  /** AI が付けた関連を外す（理由は必須。変更の文に残す） */
  z.object({ op: z.literal('unlink'), issue: issueRef, to: issueRef, reason: text }),
  // ---------- スレッドとメッセージ ----------
  /**
   * 取り込み：スレッドを key で探し（無ければ作り、あれば題・相手・リンクを直す）、メッセージを足す。
   * 同じ key のメッセージ（key が無ければ、同じ発言者・日時・本文）は飛ばす（何度流しても増えない）
   */
  z.object({
    op: z.literal('ingest'),
    thread: z.object({
      ref: ref.optional(),
      /** 出どころの中のスレッドの印（`backlog:LIB-12`・`qa:要件QA.xlsx#14`・`slack:C01/1712345.6789`） */
      key: text,
      issue: issueRef.nullable().optional(),
      channel: z.enum(CHANNELS),
      /** 経路の中での名前（`LIB-12`・`No.14`・`#lib-dev`・`12/3 のメール`） */
      label: text,
      /** 何の話か（スレッドの題） */
      about: text,
      with: z.array(personRef).optional(),
      url: urlSchema.optional(),
      /** 出どころがプロジェクトの資料（QA表の xlsx・議事録）なら、そのパス。メッセージの原文を照合する */
      path: z.string().min(1).nullable().optional(),
    }),
    messages: z.array(ingestMessageSchema).default([]),
  }),
  z.object({
    op: z.literal('update_thread'),
    thread: threadRef,
    issue: issueRef.nullable().optional(),
    label: text.optional(),
    about: text.optional(),
    with: z.array(personRef).optional(),
    url: urlSchema.optional(),
    settled: z.boolean().optional(),
  }),
  /** AI がスレッドの今のメッセージまで読んだ（「読んでいないメッセージ」から外す） */
  z.object({ op: z.literal('reviewed'), threads: z.array(threadRef).min(1) }),
  /** AI の解説・提案。replyTo が人の問い（ask）なら、その答え（場所は問いと同じ）。thread も issue も無ければ案件の全体 */
  z.object({
    op: z.literal('note'),
    ref: ref.optional(),
    thread: threadRef.optional(),
    issue: issueRef.optional(),
    replyTo: messageRef.optional(),
    text,
  }),
  /** 相手に送る文の下書き（人がコピーして送る。送った文は次の取り込みでスレッドに入る） */
  z.object({ op: z.literal('draft'), ref: ref.optional(), thread: threadRef, text }),
  /** AI が自分の解説・下書きを直す（人が送った下書きは直さない） */
  z.object({ op: z.literal('edit_message'), message: messageRef, text }),
  // ---------- 決定と結論 ----------
  /**
   * 決定の案：スレッドの発言（message。quote はその中の文で、照合する）から読み取った、決まったこと。
   * agreed は合意した人（1 人以上）。スレッドが無い決定（資料・会議の記憶）は issue を書く
   */
  z.object({
    op: z.literal('propose_decision'),
    ref: ref.optional(),
    issue: issueRef.optional(),
    thread: threadRef.optional(),
    message: messageRef.optional(),
    quote: z.string().min(1).optional(),
    text,
    kind: z.enum(DECISION_KINDS).optional(),
    agreed: z.array(personRef).min(1),
    replaces: z.array(decisionRef).default([]),
  }),
  z.object({ op: z.literal('withdraw_decision'), decision: decisionIdSchema, reason: text }),
  /** 論点の結論の案：論点の決定（有効か、同じ列で出した案）を集約した文。人が確定する */
  z.object({
    op: z.literal('propose_conclusion'),
    issue: issueRef,
    text,
    agreed: z.array(personRef).min(1),
    decisions: z.array(decisionRef).min(1),
  }),
  // ---------- 案件 ----------
  /** 案件の概要（要件定義書の 1 章）。書き直す */
  z.object({ op: z.literal('overview'), text }),
  /** きょうの報告（ホームの「AI から」）。往復のたびに書き直す */
  z.object({ op: z.literal('brief'), text }),
  /** 資料を読み終えた（scan の未読・変更から外す） */
  z.object({ op: z.literal('mark_read'), path: z.string().min(1), hash: z.string().min(1) }),
  // ---------- 資料（Markdown にした写し） ----------
  /** 資料を Markdown にして残す（本文は .ronten/materials/<ID>.md）。考えの材料・参考で、決定の根拠にはしない */
  z.object({
    op: z.literal('add_material'),
    ref: ref.optional(),
    /** copy＝元の資料の写し（既定）、summary＝AI がまとめた資料（basis に、もとにした発言・決定・資料を書く） */
    kind: z.enum(AI_MATERIAL_KINDS).default('copy'),
    title: text,
    issues: z.array(issueRef).default([]),
    from: materialFromSchema,
    basis: materialBasisSchema.optional(),
    /** 添付されたメッセージ（その資料が付いてきた発言。ID か同じ列の @ref） */
    attach: z.array(messageRef).default([]),
    text: markdown,
  }),
  /** 資料を直す（書いたものだけ置き換える。text は本文の全体） */
  z.object({
    op: z.literal('update_material'),
    material: materialRef,
    title: text.optional(),
    issues: z.array(issueRef).optional(),
    from: materialFromSchema.optional(),
    basis: materialBasisSchema.optional(),
    /** 添付されたメッセージを置き換える */
    attach: z.array(messageRef).optional(),
    text: markdown.optional(),
  }),
  /** 資料の本文を読んだ（人が直したあとの読み直し。digest の「人が直した資料」から外す） */
  z.object({ op: z.literal('read_material'), materials: z.array(materialIdSchema).min(1) }),
  // ---------- 削除（ゴミ箱）と戻す。AI は人のものも削除できる（理由は必須。人に知らせ、人が戻せる） ----------
  z.object({ op: z.literal('delete_issue'), issue: issueRef, reason: text }),
  z.object({ op: z.literal('restore_issue'), issue: issueRef }),
  z.object({ op: z.literal('delete_thread'), thread: threadRef, reason: text }),
  z.object({ op: z.literal('restore_thread'), thread: threadRef }),
  z.object({ op: z.literal('delete_message'), message: messageRef, reason: text }),
  z.object({ op: z.literal('restore_message'), message: messageRef }),
  z.object({ op: z.literal('delete_material'), material: materialRef, reason: text }),
  z.object({ op: z.literal('restore_material'), material: materialRef }),
]);
export type AiOp = z.infer<typeof aiOpSchema>;

export const humanOpSchema = z.discriminatedUnion('op', [
  // ---------- 決定と結論 ----------
  /** 決定の案を確定する（直してから確定もできる）。要件の番号を振る */
  z.object({
    op: z.literal('confirm_decision'),
    decision: decisionIdSchema,
    text: text.optional(),
    kind: z.enum(DECISION_KINDS).optional(),
    agreed: z.array(personIdSchema).min(1).optional(),
  }),
  /** 確定の直後の「元に戻す」：案に戻す */
  z.object({ op: z.literal('unconfirm_decision'), decision: decisionIdSchema }),
  z.object({ op: z.literal('reject_decision'), decision: decisionIdSchema, reason: nullableText }),
  z.object({ op: z.literal('retire_decision'), decision: decisionIdSchema, reason: nullableText }),
  /** 人が決定を書く（すぐ有効） */
  z.object({
    op: z.literal('add_decision'),
    issue: issueIdSchema,
    thread: threadIdSchema.nullable(),
    message: messageIdSchema.nullable(),
    text,
    kind: z.enum(DECISION_KINDS),
    agreed: z.array(personIdSchema).min(1),
  }),
  z.object({ op: z.literal('confirm_conclusion'), issue: issueIdSchema, text: text.optional() }),
  /** 確定の直後の「元に戻す」か、あとからの「結論の確定を取り消す」：案に戻す */
  z.object({ op: z.literal('unconfirm_conclusion'), issue: issueIdSchema }),
  z.object({ op: z.literal('reject_conclusion'), issue: issueIdSchema, reason: nullableText }),
  // ---------- メッセージ ----------
  /** AI に聞く（スレッド・論点・案件の全体） */
  z.object({
    op: z.literal('ask_ai'),
    thread: threadIdSchema.nullable(),
    issue: issueIdSchema.nullable(),
    /** 資料について聞く（AI に聞く欄の対象が「この資料」。issue は資料の最初の論点か null） */
    material: materialIdSchema.nullable().default(null),
    /** 発言について聞く（発言の「…」の「この発言について AI に聞く」）。thread はその発言のスレッド */
    message: messageIdSchema.nullable().default(null),
    text,
  }),
  /**
   * AI に聞く欄の会話をクリアする（区切る）：その会話（スレッド・論点・資料・全体。どれか 1 つか、全部 null で全体）のこれまでの問いと答えを
   * 「前の会話」にする（消さない。メモは区切らない）。AI は前の会話を読まず、まだ答えていない問いにも答えない
   */
  z.object({
    op: z.literal('clear_ai'),
    thread: threadIdSchema.nullable(),
    issue: issueIdSchema.nullable(),
    material: materialIdSchema.nullable(),
  }),
  /** クリアを元に戻す：区切りを前の番号に（through。null は区切り無し）。クリアした直後の「元に戻す」 */
  z.object({
    op: z.literal('unclear_ai'),
    thread: threadIdSchema.nullable(),
    issue: issueIdSchema.nullable(),
    material: materialIdSchema.nullable(),
    through: z.number().int().min(0).nullable(),
  }),
  /** 人の覚え書き（メモ）を、スレッドか論点に残す（どちらかが要る。thread を書けば issue はスレッドの論点）。AI の番にはしない */
  z.object({ op: z.literal('memo'), thread: threadIdSchema.nullable(), issue: issueIdSchema.nullable(), text }),
  /**
   * 人がスレッドに発言を足す（だれの発言かを選ぶ）。draft は、送る文の下書きを「送った」にするとき
   * （その下書き。同じスレッドの、削除していない下書き。by は自分の側の人）
   */
  z.object({
    op: z.literal('say'),
    thread: threadIdSchema,
    by: personIdSchema,
    text,
    at: whenSchema.optional(),
    draft: messageIdSchema.nullable().default(null),
  }),
  /** 人が入れた発言（said）・メモを直す（取り込んだ発言・AI の文・問いは直さない）。at は発言の日時（said だけ） */
  z.object({ op: z.literal('edit_message'), message: messageIdSchema, text, at: whenSchema.optional() }),
  // ---------- 資料 ----------
  /** 人が資料を書く（種類は「人が書いた資料」。本文は Markdown） */
  z.object({ op: z.literal('add_material'), title: text, issues: z.array(issueIdSchema), text: markdown }),
  /** 資料の題・論点を直す（本文は edit_material） */
  z.object({
    op: z.literal('update_material'),
    material: materialIdSchema,
    title: text.optional(),
    issues: z.array(issueIdSchema).optional(),
  }),
  /** 資料の本文を直す（本文の全体） */
  z.object({ op: z.literal('edit_material'), material: materialIdSchema, text: markdown }),
  /** 資料をメッセージに添付する・外す（スレッドの吹き出しの下のカード） */
  z.object({ op: z.literal('attach_material'), material: materialIdSchema, message: messageIdSchema }),
  z.object({ op: z.literal('detach_material'), material: materialIdSchema, message: messageIdSchema }),
  // ---------- 人 ----------
  z.object({
    op: z.literal('add_person'),
    name: text,
    org: z.string().trim(),
    role: z.string().trim(),
    side: z.enum(PERSON_SIDES),
    decider: z.boolean(),
    aliases: z.array(text),
  }),
  z.object({
    op: z.literal('update_person'),
    person: personIdSchema,
    name: text.optional(),
    org: z.string().trim().optional(),
    role: z.string().trim().optional(),
    side: z.enum(PERSON_SIDES).optional(),
    decider: z.boolean().optional(),
    aliases: z.array(text).optional(),
  }),
  /** だれか分からない発言者の名前を、名簿の人に結ぶ（別名に足し、その名前の発言をその人の発言にする） */
  z.object({ op: z.literal('link_speaker'), name: text, person: personIdSchema }),
  // ---------- 論点とスレッド ----------
  z.object({ op: z.literal('add_issue'), title: text, chapter: nullableText }),
  z.object({
    op: z.literal('update_issue'),
    issue: issueIdSchema,
    title: text.optional(),
    chapter: nullableText.optional(),
  }),
  /** 人がスレッドを足す（key は `manual:<ID>`。issue が null は未分類） */
  z.object({
    op: z.literal('add_thread'),
    issue: issueIdSchema.nullable(),
    channel: z.enum(CHANNELS),
    label: text,
    about: text,
    with: z.array(personIdSchema),
    url: urlSchema.optional(),
  }),
  /** スレッドを直す（論点の移動は move_thread、決着は settle_thread） */
  z.object({
    op: z.literal('update_thread'),
    thread: threadIdSchema,
    label: text.optional(),
    about: text.optional(),
    with: z.array(personIdSchema).optional(),
    channel: z.enum(CHANNELS).optional(),
    url: urlSchema.optional(),
  }),
  z.object({ op: z.literal('move_thread'), thread: threadIdSchema, issue: issueIdSchema.nullable() }),
  /** 関連を外す（issue から to への関連をすべて） */
  z.object({ op: z.literal('unlink'), issue: issueIdSchema, to: issueIdSchema }),
  z.object({ op: z.literal('settle_thread'), thread: threadIdSchema, settled: z.boolean() }),
  // ---------- 削除（ゴミ箱）と戻す ----------
  z.object({ op: z.literal('delete_issue'), issue: issueIdSchema, reason: nullableText.default(null) }),
  z.object({ op: z.literal('restore_issue'), issue: issueIdSchema }),
  z.object({ op: z.literal('delete_thread'), thread: threadIdSchema, reason: nullableText.default(null) }),
  z.object({ op: z.literal('restore_thread'), thread: threadIdSchema }),
  z.object({ op: z.literal('delete_message'), message: messageIdSchema, reason: nullableText.default(null) }),
  z.object({ op: z.literal('restore_message'), message: messageIdSchema }),
  z.object({ op: z.literal('delete_material'), material: materialIdSchema, reason: nullableText.default(null) }),
  z.object({ op: z.literal('restore_material'), material: materialIdSchema }),
]);
export type HumanOp = z.infer<typeof humanOpSchema>;

/**
 * 版 16 までの op の名前 → 今の名前（隠す・取り下げは削除に、戻すは restore に）。
 * 状態の受信箱（移行）とホストに残った op を読むときだけ使う。形は名前のほか同じ
 */
const RENAMED_OPS: Readonly<Record<string, string>> = {
  hide_message: 'delete_message',
  unhide_message: 'restore_message',
  hide_material: 'delete_material',
  unhide_material: 'restore_material',
  withdraw_message: 'delete_message',
  withdraw_material: 'delete_material',
};

/** 前の版の op の名前を、今の名前にした写し（名前の変わらない op・op でない値はそのまま） */
export function renamedOp(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || !('op' in raw) || typeof raw.op !== 'string') return raw;
  const now = RENAMED_OPS[raw.op];
  return now === undefined ? raw : { ...raw, op: now };
}

/**
 * 往復の記録（rounds/）の op：その時の版の op の形のまま残る（前の版の op もある）。読むときは形を問わない
 * （画面と digest が使うのは往復の changes だけ）
 */
export const pastOpSchema = z.object({ op: z.string() }).passthrough();
export type PastOp = z.infer<typeof pastOpSchema>;

/** `apply` の標準入力：op の列と、往復に添える一言（任意） */
export const applyInputSchema = z.object({
  ops: z.array(aiOpSchema).min(1),
  message: z.string().trim().min(1).optional(),
});
export type ApplyInput = z.infer<typeof applyInputSchema>;
