// 語彙（状態・op・画面で共通の言葉）と、ID の zod の形（形そのものは ids.ts）。
import { z } from 'zod';
import { idPattern } from '../ids';

// ---------- 資料 ----------

export const SOURCE_ROLES = ['material', 'settled'] as const;
export type SourceRole = (typeof SOURCE_ROLES)[number];

export const SOURCE_KINDS = ['text', 'xlsx', 'docx', 'pptx', 'drawio', 'pdf', 'binary'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_STATUSES = ['unread', 'read', 'changed', 'missing'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/** 資料（A-001）の種類：copy＝元の資料の写し、summary＝AI がまとめた資料、written＝人が書いた資料 */
export const MATERIAL_KINDS = ['copy', 'summary', 'written'] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];
/** AI が足す資料の種類（人が書いた資料は人の op だけ） */
export const AI_MATERIAL_KINDS = ['copy', 'summary'] as const;
export const MATERIAL_KIND_LABELS: Readonly<Record<MaterialKind, string>> = {
  copy: '写し',
  summary: 'AI がまとめた資料',
  written: '人が書いた資料',
};

// ---------- 人 ----------

/** 立場：me＝この画面を使う人（あなた）、us＝社内のメンバー、client＝客先（相手） */
export const PERSON_SIDES = ['me', 'us', 'client'] as const;
export type PersonSide = (typeof PERSON_SIDES)[number];
export const PERSON_SIDE_LABELS: Readonly<Record<PersonSide, string>> = { me: 'あなた', us: '社内', client: '客先' };

// ---------- スレッド ----------

/** やり取りの経路（スレッドは 1 つの経路の 1 つの話題） */
export const CHANNELS = ['qa', 'backlog', 'slack', 'mail', 'meeting', 'chat', 'doc', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Readonly<Record<Channel, string>> = {
  qa: 'QA表',
  backlog: 'Backlog',
  slack: 'Slack',
  mail: 'メール',
  meeting: '会議',
  chat: 'チャット',
  doc: '資料',
  other: 'その他',
};

/**
 * スレッドの状態（導く。保存するのは「決着」の印だけ）：settled＝決着（人か AI が付けた）、waiting＝返事待ち
 * （最後の発言が自分の側＝あなたか社内）、open＝やり取り中
 */
export const THREAD_STATES = ['open', 'waiting', 'settled'] as const;
export type ThreadState = (typeof THREAD_STATES)[number];
export const THREAD_STATE_LABELS: Readonly<Record<ThreadState, string>> = {
  open: 'やり取り中',
  waiting: '返事待ち',
  settled: '決着',
};

// ---------- メッセージ ----------

/**
 * said：実際の発言（取り込んだもの・人が足したもの。合意の根拠になる）。note：AI の解説・提案（やり取りではない）。
 * draft：AI が書いた、相手に送る文の下書き（人がコピーして送る）。ask：人から AI への問い（AI は note の replyTo で答える）。
 * memo：人の覚え書き（スレッドか論点に残す。AI は読むが、問いではなく、従わない・書かない。書き出しには入れない）
 */
export const MESSAGE_KINDS = ['said', 'note', 'draft', 'ask', 'memo'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

// ---------- 論点・結論・決定 ----------

/** 論点の状態。closed はほかの論点にまとめた */
export const ISSUE_STATUSES = ['open', 'closed'] as const;

/**
 * 論点どうしの関連（保存する。論点 A から論点 B へ）：relates＝関連がある、premise＝A は B を前提にする（B の結論が先に要る）、
 * supersedes＝A が B を置き換える（B の話は A に引き継いだ）
 */
export const LINK_TYPES = ['relates', 'premise', 'supersedes'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export const LINK_LABELS: Readonly<Record<LinkType, string>> = {
  relates: '関連',
  premise: '前提',
  supersedes: '置き換え',
};

export const CONCLUSION_STATES = ['proposed', 'approved', 'rejected'] as const;
export type ConclusionState = (typeof CONCLUSION_STATES)[number];

/**
 * 決定の状態（保存する）。proposed：AI が読み取った案（人が確かめる）。active：人が確定した・人が書いた。rejected：人が「決定ではない」とした。
 * retired：人が確定を取り消した。withdrawn：AI が人の確定の前に取り下げた
 */
export const DECISION_STATUSES = ['proposed', 'active', 'rejected', 'retired', 'withdrawn'] as const;
/** 画面・書き出しの決定の状態：保存する状態に、置き換え済み（ほかの有効な決定の replaces に入っている。導く）を足す */
export const DECISION_STATES = [...DECISION_STATUSES, 'superseded'] as const;
export type DecisionState = (typeof DECISION_STATES)[number];

/**
 * 決定の区分（要件定義書のどこに載るか）：今回対応・前提は論点の章に、次期・対象外は「対象外・次期」の節に。
 * propose_decision の kind を省くと先頭
 */
export const DECISION_KINDS = ['今回対応', '前提', '次期', '対象外'] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export type Actor = 'ai' | 'human';

// ---------- 削除（ゴミ箱） ----------

/** 削除できるもの（人は対象外） */
export const TRASH_KINDS = ['issue', 'thread', 'message', 'material'] as const;
export type TrashKind = (typeof TRASH_KINDS)[number];
export const TRASH_KIND_LABELS: Readonly<Record<TrashKind, string>> = {
  issue: '論点',
  thread: 'スレッド',
  message: 'メッセージ',
  material: '資料',
};

// ---------- ID（形は ids.ts） ----------

export const personIdSchema = z.string().regex(idPattern('person')).brand<'person'>();
export const issueIdSchema = z.string().regex(idPattern('issue')).brand<'issue'>();
export const threadIdSchema = z.string().regex(idPattern('thread')).brand<'thread'>();
export const messageIdSchema = z.string().regex(idPattern('message')).brand<'message'>();
export const decisionIdSchema = z.string().regex(idPattern('decision')).brand<'decision'>();
export const materialIdSchema = z.string().regex(idPattern('material')).brand<'material'>();

/** 資料を行に描いたときの行の範囲（1 始まり） */
export const linesSchema = z.tuple([z.number().int().min(1), z.number().int().min(1)]);
