// 状態（.ronten/state.json）の形と、往復の記録。版を上げたら移行は store/repository.ts の upgradeState に足す。
import { z } from 'zod';
import { type AiOp, type HumanOp, humanOpSchema, type RetiredOp } from './ops';
import {
  type Actor,
  AI_FLAGS,
  ANSWER_VIAS,
  answerIdSchema,
  CONCLUSION_STATES,
  CONFLICT_TAKES,
  FACT_STATUSES,
  factIdSchema,
  ISSUE_STATUSES,
  ITEM_KINDS,
  ITEM_STATUSES,
  intakeIdSchema,
  issueIdSchema,
  itemIdSchema,
  LINK_TYPES,
  letterIdSchema,
  linesSchema,
  memoIdSchema,
  RULE_STATUSES,
  requestIdSchema,
  ruleIdSchema,
  SOURCE_KINDS,
  SOURCE_ROLES,
  SOURCE_STATUSES,
} from './vocab';

// ---------- 状態（.ronten/state.json） ----------

const tags = z.array(z.string().min(1));

/** AI が取り下げた・外した印：時刻と理由（人がまだ手を付けていない、AI 自身が出したものだけ） */
const withdrawalSchema = z.object({ at: z.string(), reason: z.string() });

export const evidenceSchema = z.object({
  /** プロジェクトのファイルのパスか、`intake:T-0001`・`answer:A-0001` */
  path: z.string().min(1),
  /** 資料を行に描いたときの行番号（1 始まり）。読めない資料は null */
  lines: linesSchema.nullable(),
  quote: z.string().min(1),
  /** 照合した版のハッシュ（sha256。ronten の中の文はパスそのもの） */
  hash: z.string(),
  /** 引用が資料の中にあることを機械で確かめたか */
  verified: z.boolean(),
  /** 引用が資料の今の版に無い（scan が付ける） */
  outdated: z.boolean(),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const draftSchema = z.object({
  text: z.string().min(1),
  state: z.enum(['proposed', 'approved', 'rejected']),
  by: z.enum(['ai', 'human']),
  reason: z.string().optional(),
});
export type Draft = z.infer<typeof draftSchema>;

export const itemSchema = z.object({
  id: itemIdSchema,
  /** 論点。null は未分類 */
  issue: issueIdSchema.nullable(),
  text: z.string().min(1),
  background: z.string(),
  party: z.string().nullable(),
  kind: z.enum(ITEM_KINDS),
  status: z.enum(ITEM_STATUSES),
  tags,
  evidence: z.array(evidenceSchema),
  /** extracted：AI が資料・回答から出した。imported：表から取り込んだ（ref は `path#IDの値`）。written：人が論点のやり取りで追加で聞いた */
  origin: z.object({ type: z.enum(['extracted', 'imported', 'written']), ref: z.string().nullable() }),
  /** 相手の道具の参照（Backlog の課題キー・表の行の ID）。派生した確認事項は、元の回答のものを引き継ぐ */
  ext: z.string().nullable(),
  /** 派生元の回答（深掘りで生まれた確認事項） */
  from: answerIdSchema.nullable(),
  draft: draftSchema.nullable(),
  /** 相手に送った時刻（人が「相手に送った」を押した）。null はまだ送っていない */
  askedAt: z.string().nullable(),
  /** 相手に出す文（L-…）に入れた質問。送る・送ったは、その文の単位でする */
  letter: letterIdSchema.nullable(),
  /** 人が「削除」した質問（一覧から隠す。記録は消さない＝設計原則 D） */
  hidden: z.boolean(),
  /**
   * AI が取り下げた確認事項（人がまだ手を付けていない、AI 自身が足したもの。記録は消さない）。null は取り下げていない。
   * 取り下げたものは、一覧・数・書き出し・export・digest に出ず、op でも引けない（人の「削除」とは別の印。人の画面で戻す対象にしない）
   */
  withdrawn: withdrawalSchema.nullable(),
  created: z.string(),
  updated: z.string(),
});
export type Item = z.infer<typeof itemSchema>;

export const answerSchema = z.object({
  id: answerIdSchema,
  item: itemIdSchema,
  /** 原文のまま */
  text: z.string().min(1),
  /** だれの答えか */
  from: z.string().nullable(),
  /** 相手の道具での日付（分かれば） */
  at: z.string().nullable(),
  via: z.enum(ANSWER_VIAS),
  /** 取り込み・表の中の位置（1 件の貼り付けは null） */
  evidence: evidenceSchema.nullable(),
  /** 相手の道具の参照 */
  ext: z.string().nullable(),
  /** 深掘り済み（派生を出した、または AI が「足すことは無い」とした） */
  explored: z.boolean(),
  exploredNote: z.string(),
  /** ronten に入れた時刻 */
  recorded: z.string(),
});
export type Answer = z.infer<typeof answerSchema>;

export const intakeSchema = z.object({
  id: intakeIdSchema,
  label: z.string(),
  /** 貼った文（原文のまま） */
  text: z.string().min(1),
  at: z.string(),
  /** AI が読み終えた */
  read: z.boolean(),
  /** 相手に出した文（L-…）への返事。AI がどの質問の答えかを振り分ける */
  letter: letterIdSchema.nullable(),
  /**
   * 人が取り消した返事（押し間違い。記録は消さない＝設計原則 D）。この取り込みを引用した回答は答えとして数えず、AI も引用できない。
   * reopened は、取り消しで答えありから未決に戻した質問（取り消しを戻すときに、これだけを答えありに戻す）
   */
  withdrawn: z.object({ at: z.string(), reason: z.string().nullable(), reopened: z.array(itemIdSchema) }).nullable(),
});
export type Intake = z.infer<typeof intakeSchema>;

export const LETTER_STATES = ['requested', 'proposed', 'approved', 'sent', 'rejected'] as const;
export type LetterState = (typeof LETTER_STATES)[number];

/**
 * 相手に出す文：人が選んだ質問（何点か）を、AI が相手に自然に聞く 1 通の文にしたもの。
 * requested：人が選び、AI が文を書くのを待つ。proposed：AI の文。approved：人が OK（直した）。sent：送った。
 * rejected：人が「こうしてほしい」（reason）と別案を頼んだ。返事は文に対して来て、AI がどの質問が解決したかを振り分ける
 */
export const letterSchema = z.object({
  id: letterIdSchema,
  issue: issueIdSchema,
  party: z.string(),
  items: z.array(itemIdSchema).min(1),
  text: z.string(),
  state: z.enum(LETTER_STATES),
  by: z.enum(['ai', 'human']),
  reason: z.string().nullable(),
  askedAt: z.string().nullable(),
  created: z.string(),
  updated: z.string(),
});
export type Letter = z.infer<typeof letterSchema>;

export const conclusionSchema = z.object({
  /** 結論。要点（太字の 1 文）と、決まったこと（facts の行）で言えない補足 */
  text: z.string().min(1),
  why: z.string(),
  evidence: z.array(evidenceSchema),
  /** 前提にした、確定済みの結論の論点 */
  premises: z.array(issueIdSchema),
  /** 残る不確か・成り立つ条件 */
  risks: z.array(z.string()),
  /**
   * 結論の行（決まりの ID。並びのまま）：案の間は draft、確定すると有効、却下すると却下。空は決まりにする行が無い結論。
   * null は前の版（版 8 まで）の結論か、行を持たない結論：確定したら「結論を決まりに分ける」（AI の番）で候補に分ける
   */
  facts: z.array(factIdSchema).nullable(),
  state: z.enum(CONCLUSION_STATES),
  /** human：人が手直しした */
  by: z.enum(['ai', 'human']),
  /** 却下の理由 */
  reason: z.string().nullable(),
  /** 案を出した（直した）時刻 */
  at: z.string(),
  /** 確定・却下した時刻 */
  decidedAt: z.string().nullable(),
});
export type Conclusion = z.infer<typeof conclusionSchema>;

export const linkSchema = z.object({
  to: issueIdSchema,
  type: z.enum(LINK_TYPES),
  note: z.string(),
});
export type Link = z.infer<typeof linkSchema>;

/** わかっていること：根拠つきの文と、足した時刻（at） */
const decidedSchema = z.object({ text: z.string().min(1), evidence: z.array(evidenceSchema), at: z.string() });

/** 人の覚え書き（AI への頼みは「依頼」。`requestSchema`） */
export const memoSchema = z.object({
  id: memoIdSchema,
  at: z.string(),
  text: z.string().min(1),
});
export type Memo = z.infer<typeof memoSchema>;

/**
 * 人から AI への依頼（画面の「頼む」）。issue・item が対象（どちらも null は案件の全体）。
 * answer は AI の答え：何をしたかの文と、変えたもの（I-・K-・L-・A- の ID）
 */
export const requestSchema = z.object({
  id: requestIdSchema,
  issue: issueIdSchema.nullable(),
  item: itemIdSchema.nullable(),
  text: z.string().min(1),
  at: z.string(),
  answer: z.object({ text: z.string().min(1), at: z.string(), changed: z.array(z.string()) }).nullable(),
});
export type AiRequest = z.infer<typeof requestSchema>;

/**
 * 論点に付いた食い違い（raise_conflict）：ぶつかっている有効な決まり（facts）と、ぶつけた新しい回答（answer）か決まりの候補（fact）。
 * どちらも無いのは、有効な決まりどうし（いちばん新しい決まりが新しい方）か資料とぶつかったとき。note は何と何がぶつかっているか、
 * evidence は両方の根拠、at は付けた時刻。resolved は人の決め（`resolve_conflict`。null は未決）。
 * 決着は導く：今の決まりのまま（keep）か、付けた（新しい方を採った）時刻よりあとに、この論点の結論が確定した。
 * 論点が開いていて決着していない間、facts は「見直し中」（導く）
 */
export const conflictSchema = z.object({
  facts: z.array(factIdSchema).min(1),
  answer: answerIdSchema.nullable(),
  fact: factIdSchema.nullable(),
  note: z.string(),
  evidence: z.array(evidenceSchema),
  at: z.string(),
  resolved: z.object({ at: z.string(), take: z.enum(CONFLICT_TAKES) }).nullable(),
});
export type Conflict = z.infer<typeof conflictSchema>;

export const issueSchema = z.object({
  id: issueIdSchema,
  title: z.string().min(1),
  /** ひとことで：これは何の話か（1〜2 文。AI が保つ） */
  gist: z.string(),
  tags,
  status: z.enum(ISSUE_STATUSES),
  mergedInto: issueIdSchema.nullable(),
  due: z.string().nullable(),
  /** 派生元の回答（深掘りで生まれた論点） */
  from: answerIdSchema.nullable(),
  /** at：わかっていることを足した時刻（論点のやり取りに時間順で出す） */
  decided: z.array(decidedSchema),
  conclusion: conclusionSchema.nullable(),
  /** 人が「結論を出して」と頼んだ時刻。AI が結論の案を出すと消える */
  wantConclusion: z.string().nullable(),
  /** この論点から出る関連（向きあり） */
  links: z.array(linkSchema),
  /**
   * AI が取り下げたわかっていること・外した関連（記録は消さない。withdrawn に時刻と理由）。表示・digest・report・knowledge・図・recall には出ない。
   * 人が画面で外した関連（人の unlink）は、ここに残さない
   */
  withdrawn: z.object({
    decided: z.array(decidedSchema.extend({ withdrawn: withdrawalSchema })),
    links: z.array(linkSchema.extend({ withdrawn: withdrawalSchema })),
  }),
  /** 付いた食い違い（付けた順。決着したものも記録として残す） */
  conflicts: z.array(conflictSchema),
  flags: z.array(z.object({ type: z.enum(AI_FLAGS), note: z.string(), items: z.array(itemIdSchema) })),
  memos: z.array(memoSchema),
  log: z.array(z.object({ at: z.string(), by: z.enum(['ai', 'human']), text: z.string(), round: z.number().int() })),
  created: z.string(),
  updated: z.string(),
});
export type Issue = z.infer<typeof issueSchema>;

export const ruleSchema = z.object({
  id: ruleIdSchema,
  text: z.string().min(1),
  why: z.string(),
  status: z.enum(RULE_STATUSES),
  created: z.string(),
  decidedAt: z.string().nullable(),
});
export type Rule = z.infer<typeof ruleSchema>;

/**
 * 決まり（D-0001）：論点から独立した 1 行の決まったこと。根拠の引用つき。ふだんは結論の案の行（draft）として生まれ、人が結論を確定すると
 * 有効（active）。結論とは別の AI の候補（proposed）は、人が承認すると有効。置き換え済みは保存しない（ほかの有効な決まりの supersedes から導く）
 */
export const factSchema = z.object({
  id: factIdSchema,
  /** 平文の短い 1 文（Markdown にしない） */
  text: z.string().min(1),
  /** 既存の一覧の番号（`REQ-0006` など） */
  ext: z.string().nullable(),
  /** 区分（設定の factKinds のどれか） */
  kind: z.string().min(1),
  /** 合意した相手（確認先の名前）。null は社内だけ */
  agreedWith: z.string().nullable(),
  /** 合意した日（YYYY-MM-DD。根拠から分かれば） */
  agreedAt: z.string().nullable(),
  /** いる論点。null は論点なし（既存の一覧・資料から）。生まれた論点は、移した記録（movedFrom）の最初の論点 */
  issue: issueIdSchema.nullable(),
  /**
   * 別の論点へ移した記録（古い順）：移す前にいた論点（null は論点なし）と移した時刻。生まれてから移していなければ空。
   * いつどの論点にいたかを導く（確定のあとに決まりを移した論点に「結論を決まりに分ける」を出さない・置き換えの見直しを移しただけで変えない）
   */
  movedFrom: z.array(z.object({ issue: issueIdSchema.nullable(), at: z.string() })),
  tags,
  evidence: z.array(evidenceSchema).min(1),
  /** 置き換える古い決まり（置き換えた先は保存しない：導く） */
  supersedes: z.array(factIdSchema),
  status: z.enum(FACT_STATUSES),
  /** human：人が書いた（`add_fact`）・直した */
  by: z.enum(['ai', 'human']),
  /** 却下・取り消し・取り下げの理由（取り下げは必須） */
  reason: z.string().nullable(),
  created: z.string(),
  /** 直した・移した・状態を変えた時刻（却下・取り下げの時刻もこれ） */
  updated: z.string(),
  /** 承認した時刻 */
  decidedAt: z.string().nullable(),
});
export type Fact = z.infer<typeof factSchema>;

export const sourceEntrySchema = z.object({
  hash: z.string(),
  kind: z.enum(SOURCE_KINDS),
  role: z.enum(SOURCE_ROLES),
  size: z.number().int().min(0),
  status: z.enum(SOURCE_STATUSES),
  /** 読み終えた版のハッシュ。未読は null */
  readHash: z.string().nullable(),
  firstSeen: z.string(),
});
export type SourceEntry = z.infer<typeof sourceEntrySchema>;

export const messageSchema = z.object({
  at: z.string(),
  round: z.number().int(),
  text: z.string(),
  read: z.boolean(),
  /** 対象の論点（画面のベルから飛べる。論点のやり取りにも出る） */
  issue: issueIdSchema.nullable(),
  /** 対象の質問（送る前の注意などを、その質問の吹き出しの所に出す） */
  item: itemIdSchema.nullable(),
});
export type Message = z.infer<typeof messageSchema>;

/** あらすじ：案件全体の「これまで」と「いま」。AI が往復のたびに書き直す */
export const storySchema = z.object({
  text: z.string().min(1),
  at: z.string(),
  round: z.number().int(),
});
export type Story = z.infer<typeof storySchema>;

// ---------- 状態の全体 ----------

/** 状態の形の版。形を変えたら上げ、前の版からの移行を store/repository.ts の upgradeState に足す */
export const STATE_VERSION = 9;

export const stateSchema = z.object({
  version: z.literal(STATE_VERSION),
  seq: z.object({
    issue: z.number().int().min(0),
    item: z.number().int().min(0),
    answer: z.number().int().min(0),
    intake: z.number().int().min(0),
    memo: z.number().int().min(0),
    rule: z.number().int().min(0),
    round: z.number().int().min(0),
    letter: z.number().int().min(0),
    request: z.number().int().min(0),
    fact: z.number().int().min(0),
  }),
  story: storySchema.nullable(),
  sources: z.record(z.string(), sourceEntrySchema),
  issues: z.record(z.string(), issueSchema),
  items: z.record(z.string(), itemSchema),
  answers: z.record(z.string(), answerSchema),
  intakes: z.record(z.string(), intakeSchema),
  letters: z.record(z.string(), letterSchema),
  requests: z.record(z.string(), requestSchema),
  rules: z.record(z.string(), ruleSchema),
  facts: z.record(z.string(), factSchema),
  messages: z.array(messageSchema),
  /** 人の操作のうち、まだエージェントの `pull` が受け取っていないもの。change は適用したときの変更の文 */
  inbox: z.array(z.object({ at: z.string(), op: humanOpSchema, change: z.string() })),
  cursor: z.object({ aiSeenRound: z.number().int().min(0) }),
});
export type State = z.infer<typeof stateSchema>;

export function emptyState(): State {
  return {
    version: STATE_VERSION,
    seq: { issue: 0, item: 0, answer: 0, intake: 0, memo: 0, rule: 0, round: 0, letter: 0, request: 0, fact: 0 },
    story: null,
    sources: {},
    issues: {},
    items: {},
    answers: {},
    intakes: {},
    letters: {},
    requests: {},
    rules: {},
    facts: {},
    messages: [],
    inbox: [],
    cursor: { aiSeenRound: 0 },
  };
}

/** 往復の記録（.ronten/rounds/000001.json）。追記だけ */
export interface RoundRecord {
  readonly n: number;
  readonly by: Actor;
  readonly at: string;
  /** 前の版の記録には、もう使わない op（RetiredOp）もある */
  readonly ops: readonly (AiOp | HumanOp | RetiredOp)[];
  readonly message: string | null;
  /** 適用した結果を、人と AI が読める短い文で */
  readonly changes: readonly string[];
}
