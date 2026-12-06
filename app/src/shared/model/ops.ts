// 操作（op）の形：AI の op・人の op・apply の標準入力。
import { z } from 'zod';
import { refPattern } from '../ids';
import {
  AI_FLAGS,
  CONFLICT_TAKES,
  factIdSchema,
  ITEM_KINDS,
  ITEM_STATUSES,
  intakeIdSchema,
  issueIdSchema,
  itemIdSchema,
  LINK_TYPES,
  letterIdSchema,
  linesSchema,
  requestIdSchema,
  ruleIdSchema,
} from './vocab';

// ---------- 操作（op） ----------

/** AI が書く根拠。lines は省ける（引用から探す） */
export const evidenceInputSchema = z.object({
  path: z.string().min(1),
  lines: z.union([linesSchema, z.number().int().min(1), z.string()]).optional(),
  quote: z.string().min(1),
});
export type EvidenceInput = z.infer<typeof evidenceInputSchema>;

/** 論点・確認事項・回答の参照：既存の ID か、同じ op の列の `@ref` */
const issueRef = z.string().regex(refPattern('issue'));
const itemRef = z.string().regex(refPattern('item'));
const answerRef = z.string().regex(refPattern('answer'));
const factRef = z.string().regex(refPattern('fact'));
const text = z.string().trim().min(1);
const ref = z.string().regex(/^[\w-]+$/);
const tagList = z.array(text);
const agreedAtSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, '合意した日は YYYY-MM-DD で書いてください')
  .nullable()
  .optional();

/**
 * 決まりの 1 行（`propose_fact` と、結論の案の行 `propose_conclusion.facts` で同じ形・同じ検査）。kind を省くと設定の factKinds の先頭。
 * agreedWith を省くと、根拠が回答（answer:）ならその確認事項の確認先、ほかは null（社内だけ）。supersedes は置き換える有効な決まり
 */
const factLineSchema = z.object({
  text,
  ext: z.string().trim().min(1).nullable().optional(),
  kind: text.optional(),
  agreedWith: z.string().nullable().optional(),
  agreedAt: agreedAtSchema,
  tags: tagList.optional(),
  evidence: z.array(evidenceInputSchema).min(1),
  supersedes: z.array(factIdSchema).default([]),
});
export type FactLineInput = z.infer<typeof factLineSchema>;

export const aiOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add_issue'),
    ref: ref.optional(),
    title: text,
    gist: z.string().optional(),
    tags: tagList.optional(),
    due: z.string().nullable().optional(),
    /** 派生元の回答 */
    from: answerRef.optional(),
  }),
  z.object({
    op: z.literal('update_issue'),
    id: issueRef,
    title: text.optional(),
    gist: z.string().optional(),
    /** 置き換える */
    tags: tagList.optional(),
    due: z.string().nullable().optional(),
  }),
  z.object({ op: z.literal('merge_issues'), from: z.array(issueIdSchema).min(1), into: issueRef }),
  z.object({
    op: z.literal('add_item'),
    ref: ref.optional(),
    issue: issueRef.nullable().optional(),
    text,
    background: z.string().optional(),
    party: z.string().nullable().optional(),
    kind: z.enum(ITEM_KINDS).optional(),
    tags: tagList.optional(),
    /** 派生元の回答 */
    from: answerRef.optional(),
    evidence: z.array(evidenceInputSchema).min(1),
  }),
  z.object({
    op: z.literal('update_item'),
    id: itemRef,
    text: text.optional(),
    background: z.string().optional(),
    party: z.string().nullable().optional(),
    kind: z.enum(ITEM_KINDS).optional(),
    tags: tagList.optional(),
    evidence: z.array(evidenceInputSchema).min(1).optional(),
  }),
  z.object({ op: z.literal('move_item'), id: itemRef, issue: issueRef.nullable() }),
  z.object({
    op: z.literal('flag'),
    issue: issueRef,
    type: z.enum(AI_FLAGS),
    note: z.string().default(''),
    items: z.array(itemIdSchema).default([]),
  }),
  z.object({ op: z.literal('unflag'), issue: issueIdSchema, type: z.enum(AI_FLAGS) }),
  z.object({ op: z.literal('decide'), issue: issueRef, text, evidence: z.array(evidenceInputSchema).min(1) }),
  /**
   * わかっていることを別の論点へ移す（論点を分けたとき。出し直さない）。わかっていることには ID が無いので、from の論点の中で
   * 文（text）が完全に一致する 1 件を、根拠と足した時刻ごと移す。0 件・2 件以上なら失敗
   */
  z.object({ op: z.literal('move_decided'), from: issueIdSchema, to: issueRef, text }),
  z.object({ op: z.literal('draft'), item: itemRef, text }),
  /** 利用者が会話に貼った、相手の道具の文（Backlog・メールなど）を原文のまま残す。`intake:@ref` で同じ列から引用できる */
  z.object({ op: z.literal('add_intake'), ref: ref.optional(), label: z.string().default(''), text }),
  /** 取り込み・資料から、確認事項への回答を抜き出す。quote が回答の原文になる（照合する） */
  z.object({
    op: z.literal('record_answer'),
    ref: ref.optional(),
    item: itemRef,
    path: z.string().min(1),
    lines: z.union([linesSchema, z.number().int().min(1), z.string()]).optional(),
    quote: text,
    from: z.string().nullable().optional(),
    at: z.string().nullable().optional(),
    ext: z.string().nullable().optional(),
    /** false：答えになっていない（検討中・ずれている）。回答は残すが、確認事項は未決のまま */
    settles: z.boolean().default(true),
  }),
  /** 回答から足すことが無い：深掘り済みにする */
  z.object({ op: z.literal('explore'), answer: answerRef, note: text }),
  /**
   * 結論の案。facts は結論の行（決まったこと。必須・空も可）：人が「確定する」と、結論と一緒に有効になる（候補として 1 件ずつ承認しない）
   */
  z.object({
    op: z.literal('propose_conclusion'),
    issue: issueRef,
    text,
    why: text,
    evidence: z.array(evidenceInputSchema).min(1),
    premises: z.array(issueIdSchema).default([]),
    risks: z.array(text).default([]),
    facts: z.array(factLineSchema),
  }),
  z.object({ op: z.literal('link'), issue: issueRef, to: issueRef, type: z.enum(LINK_TYPES), note: text }),
  /**
   * 人の依頼（Q-…）に答える：頼まれたことを論点に対して行った（同じ列の op で）あとに、何をしたかを返す。
   * changed は変えたもの（論点・確認事項・文・回答の ID）。答えた依頼に二度は答えない
   */
  z.object({
    op: z.literal('answer_request'),
    request: requestIdSchema,
    text,
    changed: z.array(z.union([issueRef, itemRef, answerRef, letterIdSchema, factRef])).default([]),
  }),
  z.object({ op: z.literal('write_story'), text }),
  z.object({ op: z.literal('propose_rule'), text, why: z.string().default('') }),
  z.object({ op: z.literal('mark_read'), path: z.string().min(1), hash: z.string().min(1) }),
  z.object({ op: z.literal('log'), issue: issueRef, text }),
  /**
   * 画面のベルに出すメッセージ。issue は対象の論点（ベルから飛べ、その論点のやり取りにも出る）。
   * item は対象の質問（送る前の注意など。その質問の吹き出しの所に出す。issue を省くと質問の論点）
   */
  z.object({ op: z.literal('message'), text, issue: issueRef.optional(), item: itemRef.optional() }),
  /** 相手に出す文を書く：人が選んだ質問（requested）・別案を頼まれた文（rejected）を、相手に自然に聞く 1 通の文にする */
  z.object({ op: z.literal('write_letter'), letter: letterIdSchema, text }),
  /**
   * 決まりの候補を出す（既存の要件の一覧を取り込む・利用者が会話で言った決まったこと・前の版の確定した結論を分ける）。人が承認するまで効かない。
   * 結論の行は、ここでなく propose_conclusion の facts に書く。issue：生まれた論点（省く・null は論点なし）
   */
  factLineSchema.extend({
    op: z.literal('propose_fact'),
    ref: ref.optional(),
    issue: issueRef.nullable().optional(),
  }),
  /**
   * 決まりの食い違いを、新しい情報が入った論点に付ける（回答の確認事項の論点 → 候補の論点 → 古い決まりの論点の順。どれにも論点が
   * 無ければ新しい論点を立てる。title はそのときだけ要る）。どちらを採るかは人（`resolve_conflict`）。
   * facts：ぶつかっている有効な決まり（人が書いた有効な決まりとぶつかるときは、両方）。with：ぶつけた新しい回答（answer）か
   * 決まりの候補（fact。候補はそのまま）。資料・有効な決まりどうしのときは with を省く。evidence：両方の根拠。tags は新しい論点のときだけ（省くと決まりのタグ）
   */
  z.object({
    op: z.literal('raise_conflict'),
    ref: ref.optional(),
    title: text.optional(),
    note: text,
    facts: z.array(factIdSchema).min(1),
    with: z.object({ answer: answerRef.optional(), fact: factRef.optional() }).optional(),
    evidence: z.array(evidenceInputSchema).min(1),
    tags: tagList.optional(),
  }),
  /**
   * 決まり（候補・有効・置き換え済み）を別の論点へ移す（論点を分けたとき。出し直さない）。issue の null は論点なし。
   * 区分・合意・根拠・状態・supersedes は変えない
   */
  z.object({ op: z.literal('move_fact'), facts: z.array(factRef).min(1), issue: issueRef.nullable() }),
  /**
   * 自分の出した候補を、人の承認の前に取り下げる（重複・出し直し・誤り）。reason は必須（人が変化の記録で読む）。
   * 人が却下した候補・有効な決まりは取り下げない。消さずに印を付け、番号は再利用しない
   */
  z.object({ op: z.literal('withdraw_fact'), facts: z.array(factRef).min(1), reason: text }),
  /**
   * 自分の足した確認事項を、人が手を付ける前に取り下げる（重複・誤り）。reason は必須。まだ送っていない・回答が無い・質問の案を人が
   * 承認も直しもしていない・相手に出す文に入っていない・人が削除していない・未決（open）の、AI が足した（extracted）ものだけ
   */
  z.object({ op: z.literal('withdraw_item'), items: z.array(itemRef).min(1), reason: text }),
  /** 自分の書いたわかっていることを取り下げる（文が完全に一致する 1 件。move_decided と同じ指し方）。reason は必須 */
  z.object({ op: z.literal('withdraw_decided'), issue: issueRef, text, reason: text }),
  /**
   * 自分の付けた関連（link）を外す。reason は必須。同じ向きに種類が 2 つ以上あれば type で選ぶ。
   * 食い違いの論点が立てた関連（raise_conflict の「食い違い」）は外さない
   */
  z.object({
    op: z.literal('unlink'),
    issue: issueRef,
    to: issueRef,
    type: z.enum(LINK_TYPES).optional(),
    reason: text,
  }),
]);
export type AiOp = z.infer<typeof aiOpSchema>;

/**
 * 前の版にあり、もう使わない op。往復の記録（rounds/）を読むためだけに残す（設計原則 7）。
 * reply_memo は依頼（answer_request）に、ask_redraft・redraft_letter（別案を頼む）は ask_ai に置き換えた。
 * propose_conclusion は版 9 で結論の行（facts）が必須になった：前の版の記録（facts なし）は、この形で読む
 */
export const retiredOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('reply_memo'), memo: z.string(), text: z.string() }),
  z.object({ op: z.literal('ask_redraft'), issue: z.string(), items: z.array(z.string()), note: z.string() }),
  z.object({ op: z.literal('redraft_letter'), letter: z.string(), note: z.string() }),
  z.object({
    op: z.literal('propose_conclusion'),
    issue: z.string(),
    text: z.string(),
    why: z.string(),
    evidence: z.array(z.unknown()),
    premises: z.array(z.string()).default([]),
    risks: z.array(z.string()).default([]),
  }),
]);
export type RetiredOp = z.infer<typeof retiredOpSchema>;

export const humanOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('rename_issue'), issue: issueIdSchema, title: text }),
  z.object({ op: z.literal('set_issue_tags'), issue: issueIdSchema, tags: tagList }),
  z.object({ op: z.literal('set_due'), issue: issueIdSchema, due: z.string().trim().min(1).nullable() }),
  z.object({ op: z.literal('park'), issue: issueIdSchema, parked: z.boolean() }),
  z.object({ op: z.literal('set_item_party'), item: itemIdSchema, party: z.string().nullable() }),
  z.object({ op: z.literal('set_item_status'), item: itemIdSchema, status: z.enum(ITEM_STATUSES) }),
  z.object({ op: z.literal('set_item_tags'), item: itemIdSchema, tags: tagList }),
  z.object({ op: z.literal('move_item'), id: itemIdSchema, issue: issueIdSchema.nullable() }),
  /** 相手に出す質問を、相手の道具へ送った（その確認先の、承認済みでまだ送っていない質問すべて） */
  z.object({ op: z.literal('mark_sent'), party: text }),
  /** この質問 1 つを、相手の道具へ送った（論点のルームで、その質問だけを送るとき） */
  z.object({ op: z.literal('mark_sent_item'), item: itemIdSchema }),
  /** 送り済みを戻す（押し間違い）。まだ返事が無い質問だけ */
  z.object({ op: z.literal('unmark_sent_item'), item: itemIdSchema }),
  /**
   * 返事を書く：相手から来た返事（社内で決めた答え）を、その確認事項の場所で書く。
   * 原文のまま取り込み（`T-…`）に残し、その確認事項の回答（`via: 'reply'`）にする。AI が深掘りする
   */
  z.object({ op: z.literal('write_reply'), item: itemIdSchema, text }),
  z.object({ op: z.literal('approve_draft'), item: itemIdSchema }),
  /**
   * 質問の案から選ぶ：同じ論点・同じ確認先の質問の案（AI が一度に出した何点か）のうち、相手に聞くものを選ぶ。
   * 選んだ点は「相手に出す文」（L-…。requested）にまとまり、AI が自然な 1 通の文を書く。
   * 選ばなかった点は、案のまま残る（あとで選ぶか、1 点ずつ「聞かない」にする）
   */
  z.object({
    op: z.literal('choose_drafts'),
    issue: issueIdSchema,
    party: z.string().nullable(),
    chosen: z.array(itemIdSchema).min(1),
  }),
  z.object({ op: z.literal('edit_draft'), item: itemIdSchema, text }),
  /** 相手に出す文を OK する */
  z.object({ op: z.literal('approve_letter'), letter: letterIdSchema }),
  /** 相手に出す文を直して OK する */
  z.object({ op: z.literal('edit_letter'), letter: letterIdSchema, text }),
  /** 相手に出す文を送った（入っている質問すべてが返事待ちになる） */
  z.object({ op: z.literal('mark_letter_sent'), letter: letterIdSchema }),
  /** 相手に出す文の送り済みを戻す（返事がまだのときだけ） */
  z.object({ op: z.literal('unmark_letter_sent'), letter: letterIdSchema }),
  /** 相手に出した文への返事を書く。どの質問が解決したかは、AI が返事を読んで振り分ける */
  z.object({ op: z.literal('reply_letter'), letter: letterIdSchema, text }),
  z.object({ op: z.literal('approve_conclusion'), issue: issueIdSchema }),
  /** 確定を元に戻す（押し間違い）：確定した結論を、案（proposed）に戻す（その確定で有効になった行も案の行に）。理由は要らない */
  z.object({ op: z.literal('undo_conclusion'), issue: issueIdSchema }),
  z.object({ op: z.literal('reject_conclusion'), issue: issueIdSchema, reason: z.string().optional() }),
  /**
   * 直して確定する。facts は案の行のうち残すもの（文を直せる）。書かなかった行は外す（却下）。facts を省くと、行はそのまま確定する。
   * 区分・合意は、確定のあと決まりの「直す」で
   */
  z.object({
    op: z.literal('edit_conclusion'),
    issue: issueIdSchema,
    text,
    why: z.string().optional(),
    risks: z.array(text).optional(),
    facts: z.array(z.object({ id: factIdSchema, text })).optional(),
  }),
  /** 食い違いを決める：新しい方を採る（AI が置き換える結論の案を出す）か、今の決まりのまま（食い違いを閉じる） */
  z.object({ op: z.literal('resolve_conflict'), issue: issueIdSchema, take: z.enum(CONFLICT_TAKES) }),
  /** 食い違いの決めを元に戻す（押し間違い）：いちばん新しく決めた食い違いを、未決に戻す */
  z.object({ op: z.literal('undo_conflict'), issue: issueIdSchema }),
  /**
   * 返事を取り消す（押し間違い）：画面で書いた返事（write_reply・reply_letter の取り込み）に「取り消した」の印を付ける（消さない）。
   * その返事を引用した回答は答えとして数えず、ほかに答えが無ければ質問は未決（返事待ち）に戻る。AI はもう引用できない
   */
  z.object({ op: z.literal('withdraw_reply'), intake: intakeIdSchema, reason: z.string().optional() }),
  /** 返事の取り消しを戻す */
  z.object({ op: z.literal('restore_reply'), intake: intakeIdSchema }),
  /** 人の覚え書き（AI に頼むときは ask_ai） */
  z.object({ op: z.literal('memo'), issue: issueIdSchema, text }),
  /**
   * AI に頼む（画面の「頼む」）：論点（issue）・質問（item）か、どちらも null で案件の全体へ。
   * item だけを書けば、その質問の論点への依頼。AI が answer_request で何をしたかを返す
   */
  z.object({
    op: z.literal('ask_ai'),
    issue: issueIdSchema.nullable().default(null),
    item: itemIdSchema.nullable().default(null),
    text,
  }),
  /** 質問を削除する（一覧から隠す。記録は消さない）。hidden: false で戻す */
  z.object({ op: z.literal('hide_item'), item: itemIdSchema, hidden: z.boolean() }),
  /**
   * 追加で聞く：論点のやり取りから、こちらの問いを足す。item は返す先の確認事項（その確認先と派生元の回答を引き継ぐ）。
   * 人が書いた問いは、承認済みの質問になり「相手に出す質問」にたまる
   */
  z.object({
    op: z.literal('ask_followup'),
    issue: issueIdSchema,
    text,
    item: itemIdSchema.optional(),
    party: z.string().nullable().optional(),
  }),
  /** 結論を出して：AI に、今ある情報で結論の案を出すよう頼む */
  z.object({ op: z.literal('request_conclusion'), issue: issueIdSchema }),
  z.object({ op: z.literal('unlink'), issue: issueIdSchema, to: issueIdSchema, type: z.enum(LINK_TYPES) }),
  /** 同じ名前のタグがあれば、まとめる */
  z.object({ op: z.literal('rename_tag'), from: text, to: text }),
  z.object({ op: z.literal('approve_rule'), rule: ruleIdSchema }),
  z.object({ op: z.literal('reject_rule'), rule: ruleIdSchema }),
  z.object({ op: z.literal('retire_rule'), rule: ruleIdSchema }),
  /** 決まりの候補を承認する（有効にする） */
  z.object({ op: z.literal('approve_facts'), facts: z.array(factIdSchema).min(1) }),
  /** 承認を元に戻す（押し間違い）：有効な決まりを候補に戻す */
  z.object({ op: z.literal('undo_facts'), facts: z.array(factIdSchema).min(1) }),
  /** 候補・有効な決まりを直す（状態は変えない）。agreedWith の null は社内だけ */
  z.object({
    op: z.literal('edit_fact'),
    fact: factIdSchema,
    text,
    kind: text.optional(),
    agreedWith: z.string().nullable().optional(),
  }),
  z.object({ op: z.literal('reject_fact'), fact: factIdSchema, reason: z.string().optional() }),
  /** 有効な決まりを取り消す（間違っていた） */
  z.object({ op: z.literal('retire_fact'), fact: factIdSchema, reason: z.string().optional() }),
  /** 決まり（候補・有効・置き換え済み）を別の論点へ移す。issue の null は論点なし */
  z.object({ op: z.literal('move_fact'), facts: z.array(factIdSchema).min(1), issue: issueIdSchema.nullable() }),
  /**
   * 決まりを書く（画面の「決まりを書く」）：人が書いた決まりは、そのまま有効（候補にしない）。論点なし。
   * source は出どころ（「12/02 の会議で口頭」など。必須）。出どころと文を取り込み（`T-…`）に残し、その全文を根拠にする。
   * kind を省くと設定の factKinds の先頭、agreedWith の null・省略は社内だけ
   */
  z.object({
    op: z.literal('add_fact'),
    text,
    source: text,
    kind: text.optional(),
    agreedWith: z.string().nullable().optional(),
    agreedAt: agreedAtSchema,
  }),
  z.object({ op: z.literal('read_messages') }),
]);
export type HumanOp = z.infer<typeof humanOpSchema>;

/** `apply` の標準入力 */
export const applyInputSchema = z.object({
  ops: z.array(aiOpSchema).min(1),
  message: z.string().optional(),
});
export type ApplyInput = z.infer<typeof applyInputSchema>;
