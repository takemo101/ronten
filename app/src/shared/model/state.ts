// 状態（.ronten/state.json）の形と、往復の記録。版を上げたら移行は store/migrate/（入口は index.ts の upgradeState）に足す。
// 形の芯：人・論点 → スレッド（経路・相手・出どころ）→ メッセージ（だれの発言か）→ 決定（だれと合意したか）→ 論点の結論。
import { z } from 'zod';
import { humanOpSchema, type PastOp } from './ops';
import {
  type Actor,
  CHANNELS,
  CONCLUSION_STATES,
  DECISION_KINDS,
  DECISION_STATUSES,
  decisionIdSchema,
  ISSUE_STATUSES,
  issueIdSchema,
  LINK_TYPES,
  linesSchema,
  MATERIAL_KINDS,
  MESSAGE_KINDS,
  materialIdSchema,
  messageIdSchema,
  PERSON_SIDES,
  personIdSchema,
  SOURCE_KINDS,
  SOURCE_ROLES,
  SOURCE_STATUSES,
  threadIdSchema,
} from './vocab';

// ---------- 状態（.ronten/state.json） ----------

/** 資料のファイルと照合した根拠（取り込んだメッセージの原文が、資料のどこにあるか） */
const evidenceSchema = z.object({
  path: z.string().min(1),
  /** 資料を行に描いたときの行番号（1 始まり）。読めない資料は null */
  lines: linesSchema.nullable(),
  quote: z.string().min(1),
  /** 照合した版のハッシュ（sha256） */
  hash: z.string(),
  /** 引用が資料の中にあることを機械で確かめたか */
  verified: z.boolean(),
  /** 引用が資料の今の版に無い（scan が付ける） */
  outdated: z.boolean(),
});
export type Evidence = z.infer<typeof evidenceSchema>;

/**
 * 人：名前・所属・役割・立場・決裁者か・別名（取り込みで発言者を決めるのに使う：Slack の表示名・QA表の回答者欄・メールの差出人）。
 * 立場が me の人（あなた）は 1 人（初めに P-001「私」を作る）
 */
export const personSchema = z.object({
  id: personIdSchema,
  name: z.string().min(1),
  /** 所属（`発注元・生涯学習課`・`社内`） */
  org: z.string(),
  /** 役割（`課長`・`開発リーダー`） */
  role: z.string(),
  side: z.enum(PERSON_SIDES),
  /** 決裁者（合意の重みが分かるように、画面に「決裁者」の札） */
  decider: z.boolean(),
  aliases: z.array(z.string().min(1)),
  created: z.string(),
  updated: z.string(),
});
export type Person = z.infer<typeof personSchema>;

/**
 * 論点の結論：論点の決定を集約した文。AI が案を出し（proposed）、人が確定する（approved）。
 * agreed は合意した人、decisions はもとにした決定。確定のあとに決定が変わったら「見直し」（導く）
 */
export const conclusionSchema = z.object({
  text: z.string().min(1),
  agreed: z.array(personIdSchema),
  decisions: z.array(decisionIdSchema),
  state: z.enum(CONCLUSION_STATES),
  by: z.enum(['ai', 'human']),
  /** 案を出した（直した）時刻 */
  at: z.string(),
  decidedAt: z.string().nullable(),
  /** 却下の理由 */
  reason: z.string().nullable(),
});
export type Conclusion = z.infer<typeof conclusionSchema>;

/**
 * 削除の印（ゴミ箱）：どの画面・一覧・検索・digest・まとめからも外れ、「削除したもの」から戻せる。記録は消さない（ID は再利用しない）。
 * by はだれが削除したか（AI は理由が必須）
 */
export const deletionSchema = z.object({
  at: z.string(),
  by: z.enum(['ai', 'human']),
  reason: z.string().nullable(),
});
export type Deletion = z.infer<typeof deletionSchema>;

/** 論点の削除の印：削除で未分類に戻したスレッド（戻すとき、まだ未分類のものを論点へ戻す） */
const issueDeletionSchema = deletionSchema.extend({ threads: z.array(threadIdSchema) });
export type IssueDeletion = z.infer<typeof issueDeletionSchema>;

/** 論点から別の論点への関連（AI が付ける。人は外せる）。note はなぜ関わるか（1 文） */
const linkSchema = z.object({
  to: issueIdSchema,
  type: z.enum(LINK_TYPES),
  note: z.string().min(1),
  at: z.string(),
});
export type Link = z.infer<typeof linkSchema>;

export const issueSchema = z.object({
  id: issueIdSchema,
  title: z.string().min(1),
  /** 要件定義書の章（`予約`・`貸出`・`移行`）。null は「その他」 */
  chapter: z.string().nullable(),
  status: z.enum(ISSUE_STATUSES),
  mergedInto: issueIdSchema.nullable(),
  conclusion: conclusionSchema.nullable(),
  /** この論点から別の論点への関連（同じ相手・同じ種類は 1 つ） */
  links: z.array(linkSchema),
  /** 削除した（中のスレッドは未分類へ。関連・結論・決定は論点と一緒にゴミ箱） */
  deleted: issueDeletionSchema.nullable(),
  created: z.string(),
  updated: z.string(),
});
export type Issue = z.infer<typeof issueSchema>;

/**
 * スレッド：1 つの経路（QA表の 1 行・Backlog の 1 課題・Slack の 1 スレッド・1 通のメールのやり取り）の 1 つの話題。
 * key は出どころの中の印で、取り込みはこれで同じスレッドを探す（人が足したスレッドは `manual:<ID>`）。issue が null は未分類（AI が論点に振り分ける）
 */
export const threadSchema = z.object({
  id: threadIdSchema,
  key: z.string().min(1),
  issue: issueIdSchema.nullable(),
  channel: z.enum(CHANNELS),
  label: z.string().min(1),
  about: z.string().min(1),
  /** だれとのやり取りか（相手。社内のスレッドなら社内の人） */
  with: z.array(personIdSchema),
  url: z.string().nullable(),
  /** 出どころがプロジェクトの資料なら、そのパス */
  path: z.string().nullable(),
  settled: z.boolean(),
  /** AI がこのスレッドを読んだ時刻（これより後に足したメッセージは「AI が読んでいない」） */
  reviewedAt: z.string().nullable(),
  /** 削除した（中のメッセージも一緒に見えなくなる。メッセージ個々の印は付けない） */
  deleted: deletionSchema.nullable(),
  created: z.string(),
  updated: z.string(),
});
export type Thread = z.infer<typeof threadSchema>;

/**
 * メッセージ：スレッドの中の 1 件（thread が null は、論点か案件の全体についての AI との問いと答えと、論点のメモ）。
 * by は発言者（名簿の人）。名簿に無い発言者は by が null で、name に取り込んだ名前。AI の note・draft は by も name も null。
 * at は発言の日時（出どころの日時。分からなければ null）、created は ronten に入った時刻
 */
export const messageSchema = z.object({
  id: messageIdSchema,
  thread: threadIdSchema.nullable(),
  issue: issueIdSchema.nullable(),
  kind: z.enum(MESSAGE_KINDS),
  by: personIdSchema.nullable(),
  name: z.string().nullable(),
  at: z.string().nullable(),
  text: z.string().min(1),
  /** 出どころの中の印（同じものを 2 度取り込まない） */
  key: z.string().nullable(),
  url: z.string().nullable(),
  /** 資料と照合した原文の位置（資料から取り込んだときだけ） */
  evidence: evidenceSchema.nullable(),
  /** AI の答え（note）が答えた問い（ask） */
  replyTo: messageIdSchema.nullable(),
  /** 人が「この発言について AI に聞く」で聞いた問い（ask）の、対象の発言（同じスレッドの発言）。ほかは null */
  about: messageIdSchema.nullable(),
  /** 人が送る文の下書きを「送った」にして足した発言（said）の、もとの下書き（draft）。ほかは null */
  draft: messageIdSchema.nullable(),
  /** 資料についての問い・答え（AI に聞く欄の対象が「この資料」）。ほかは null */
  material: materialIdSchema.nullable(),
  /** だれが ronten に入れたか（取り込み・AI の文は ai、画面で足した発言・問い・メモは human） */
  author: z.enum(['ai', 'human']),
  /** 削除した（ゴミ箱。消さずに残す） */
  deleted: deletionSchema.nullable(),
  created: z.string(),
});
export type Message = z.infer<typeof messageSchema>;

/**
 * 決定（D-0001）：スレッドの発言から決まったこと。根拠の発言（message）とその中の文（quote。照合した）・合意した人・区分。
 * AI の案（proposed）を人が確定すると有効（active）になり、要件の番号（number → R-001）を振る（再利用しない）。
 * 置き換えた先は保存しない（ほかの有効な決定の replaces から導く）
 */
export const decisionSchema = z.object({
  id: decisionIdSchema,
  issue: issueIdSchema,
  thread: threadIdSchema.nullable(),
  message: messageIdSchema.nullable(),
  quote: z.string().nullable(),
  text: z.string().min(1),
  kind: z.enum(DECISION_KINDS),
  agreed: z.array(personIdSchema).min(1),
  status: z.enum(DECISION_STATUSES),
  number: z.number().int().min(1).nullable(),
  replaces: z.array(decisionIdSchema),
  by: z.enum(['ai', 'human']),
  /** 却下・取り消し・取り下げの理由 */
  reason: z.string().nullable(),
  created: z.string(),
  updated: z.string(),
  /** 確定した時刻 */
  decidedAt: z.string().nullable(),
});
export type Decision = z.infer<typeof decisionSchema>;

const sourceEntrySchema = z.object({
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

/**
 * 資料（A-001）：論点・人からもらった資料を AI が Markdown にした写し（考えの材料・参考。決定の根拠にはしない）。
 * 本文は `.ronten/materials/<ID>.md`（置き場は ID から導く。頭の front matter は store がこの値から書く。本文は front matter の後ろ）。
 * hash は ronten が最後に書いた本文のハッシュ（ファイルを外で直したら、読んだときに違いで分かる）。
 * aiRead は AI が最後に本文を読んだ・書いた時刻（人が直したあとなら、AI は読み直す）
 */
export const materialSchema = z.object({
  id: materialIdSchema,
  title: z.string().min(1),
  /**
   * 種類：copy＝元の資料の写し（Markdown にしたもの）、summary＝AI がまとめた資料（案件の発言・決定・資料から作った整理・比較表・図）、
   * written＝人が画面で書いた資料（元は無い）
   */
  kind: z.enum(MATERIAL_KINDS),
  /** 関わる論点（無くてもよい） */
  issues: z.array(issueIdSchema),
  /** 元の資料：案件の中のファイル（root からの相対パス）か、どこから来たかの説明（「山田さんからメールで受け取った PDF」・「伊藤さんに頼まれて AI がまとめた」） */
  from: z.object({ path: z.string().nullable(), note: z.string().nullable() }),
  /** もとにしたもの（まとめた資料が何から作ったか。写しは空でよい）：発言・決定・ほかの資料 */
  basis: z.object({
    messages: z.array(messageIdSchema),
    decisions: z.array(decisionIdSchema),
    materials: z.array(materialIdSchema),
  }),
  /** 添付されたメッセージ（その資料が付いてきたメール・Slack の発言など。スレッドの吹き出しの下にカードで出す） */
  attached: z.array(messageIdSchema),
  /** 本文を最後に書いたのはだれか（AI の op か、人の画面の「直す」） */
  by: z.enum(['ai', 'human']),
  hash: z.string(),
  aiRead: z.string().nullable(),
  /** 削除した（ゴミ箱。ファイルは消さずに残す） */
  deleted: deletionSchema.nullable(),
  created: z.string(),
  updated: z.string(),
});
export type Material = z.infer<typeof materialSchema>;

/** AI が書き直す文（案件の概要・きょうの報告）：本文・書いた時刻・往復 */
export const noteSchema = z.object({ text: z.string().min(1), at: z.string(), round: z.number().int() });
export type Note = z.infer<typeof noteSchema>;

// ---------- 状態の全体 ----------

/** 状態の形の版。形を変えたら上げ、前の版からの移行を store/migrate/（入口は index.ts の upgradeState）に足す */
export const STATE_VERSION = 18;

export const stateSchema = z.object({
  version: z.literal(STATE_VERSION),
  seq: z.object({
    person: z.number().int().min(0),
    issue: z.number().int().min(0),
    thread: z.number().int().min(0),
    message: z.number().int().min(0),
    decision: z.number().int().min(0),
    material: z.number().int().min(0),
    /** 要件の番号（R-001） */
    requirement: z.number().int().min(0),
    round: z.number().int().min(0),
  }),
  /** 案件の概要（要件定義書の 1 章。AI が書く） */
  overview: noteSchema.nullable(),
  /** きょうの報告（ホームの「AI から」。AI が往復のたびに書き直す） */
  brief: noteSchema.nullable(),
  sources: z.record(z.string(), sourceEntrySchema),
  people: z.record(z.string(), personSchema),
  issues: z.record(z.string(), issueSchema),
  threads: z.record(z.string(), threadSchema),
  messages: z.record(z.string(), messageSchema),
  decisions: z.record(z.string(), decisionSchema),
  materials: z.record(z.string(), materialSchema),
  /**
   * 人の操作のうち、まだエージェントの `pull` が受け取っていないもの。change は適用したときの変更の文。
   * by はホストで受けた op（`host pull` で取り込んだもの）のだれ（ホストのユーザー名・メールアドレス）。手元の op には無い
   */
  inbox: z.array(z.object({ at: z.string(), op: humanOpSchema, change: z.string(), by: z.string().optional() })),
  cursor: z.object({ aiSeenRound: z.number().int().min(0) }),
  /**
   * AI との会話のクリア（AI に聞く欄の「クリア」）：会話の鍵（`conversationKey`。スレッド・資料・論点・全体）→ クリアしたときの
   * メッセージの採番（これ以下の番号の問いと、その答えは「前の会話」。消さずに残す。メモは区切らない）
   */
  aiCleared: z.record(z.string(), z.number().int().min(0)),
});
export type State = z.infer<typeof stateSchema>;

/** あなた（立場が me の人）の初めの ID */
export const ME = 'P-001';

/** 空の状態：人の名簿に「私」（あなた）だけ */
export function emptyState(now: string): State {
  const me = personIdSchema.parse(ME);
  return {
    version: STATE_VERSION,
    seq: { person: 1, issue: 0, thread: 0, message: 0, decision: 0, material: 0, requirement: 0, round: 0 },
    overview: null,
    brief: null,
    sources: {},
    people: {
      [me]: {
        id: me,
        name: '私',
        org: '社内',
        role: '',
        side: 'me',
        decider: false,
        aliases: [],
        created: now,
        updated: now,
      },
    },
    issues: {},
    threads: {},
    messages: {},
    decisions: {},
    materials: {},
    inbox: [],
    cursor: { aiSeenRound: 0 },
    aiCleared: {},
  };
}

/** 往復の記録（.ronten/rounds/000001.json）。追記だけ */
export interface RoundRecord {
  readonly n: number;
  readonly by: Actor;
  readonly at: string;
  /** その時の版の op（前の版の op もある） */
  readonly ops: readonly PastOp[];
  readonly message: string | null;
  /** 適用した結果を、人と AI が読める短い文で */
  readonly changes: readonly string[];
  /** changes と同じ並びで、ホストで受けた op のだれ（手元の op は null）。ホストの op を含む人の往復だけが持つ */
  readonly hostBy?: readonly (string | null)[];
}
