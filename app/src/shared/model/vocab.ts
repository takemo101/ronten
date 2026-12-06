// 語彙（状態・op・画面で共通の言葉）と、ID の zod の形（形そのものは ids.ts）。
import { z } from 'zod';
import { idPattern } from '../ids';

// ---------- 語彙 ----------

export const SOURCE_ROLES = ['material', 'settled'] as const;
export type SourceRole = (typeof SOURCE_ROLES)[number];

export const SOURCE_KINDS = ['text', 'xlsx', 'docx', 'pptx', 'drawio', 'pdf', 'binary'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_STATUSES = ['unread', 'read', 'changed', 'missing'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/** 論点の状態。parked は保留（人が脇に置いた）、closed は統合されて閉じた */
export const ISSUE_STATUSES = ['open', 'parked', 'closed'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ITEM_KINDS = ['question', 'conflict', 'premise', 'gap'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_STATUSES = ['open', 'asking', 'answered', 'resolved', 'dropped'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** 回答がどこから来たか：表の取り込み・AI が取り込み（利用者が会話に貼った文）や資料から抜き出した・人が画面で書いた */
export const ANSWER_VIAS = ['table', 'extract', 'reply'] as const;
export type AnswerVia = (typeof ANSWER_VIAS)[number];

export const CONCLUSION_STATES = ['proposed', 'approved', 'rejected'] as const;
export type ConclusionState = (typeof CONCLUSION_STATES)[number];

/** 保存する関連 */
export const LINK_TYPES = ['relates', 'conflicts', 'supersedes'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
/** 画面に出す関連（保存する 3 つと、状態から導く派生・前提） */
export type ViewLinkType = LinkType | 'derived' | 'premise';

/** 論点の段階（状態から導く。保存しない） */
export const PHASES = ['fresh', 'digging', 'ready', 'proposed', 'settled', 'review'] as const;
export type Phase = (typeof PHASES)[number];

/** だれの番か（状態から導く。保存しない） */
export const TURNS = ['you', 'ai', 'them', 'none'] as const;
export type Turn = (typeof TURNS)[number];

/** AI が付ける札 */
export const AI_FLAGS = ['duplicate', 'conflict'] as const;
export type AiFlag = (typeof AI_FLAGS)[number];
/** 機械が出す札（保存しない。view を作るときに数える） */
export const AUTO_FLAGS = ['no_owner', 'stale', 'outdated', 'review'] as const;
export type AutoFlag = (typeof AUTO_FLAGS)[number];
export type FlagType = AiFlag | AutoFlag;

export const FLAG_LABELS: Readonly<Record<FlagType, string>> = {
  duplicate: '重複',
  conflict: '食い違い',
  no_owner: 'だれ待ち不明',
  stale: '放置',
  outdated: '前提が古い',
  review: '見直し',
};

export const RULE_STATUSES = ['proposed', 'active', 'rejected', 'retired'] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];

/**
 * 決まりの状態（保存する）。proposed：AI の候補（結論とは別に出した分。人が承認する）。active：人が承認した・結論の確定で有効になった。
 * rejected：候補・結論の案の行を人が却下した（直して確定で外した行も）。retired：有効だったものを取り消した（確定を取り消した行も）。
 * withdrawn：承認の前に、AI が自分の候補を取り下げた（重複・出し直し・誤り。結論の案を出し直した前の行も。理由つき）。
 * draft：結論の案の行（結論の `facts`）。結論を確定すると有効になり、それまで効かない（候補として 1 件ずつ承認しない）
 */
export const FACT_STATUSES = ['proposed', 'active', 'rejected', 'retired', 'withdrawn', 'draft'] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];
/** 画面・書き出しの決まりの状態：保存する状態に、置き換え済み（ほかの有効な決まりの supersedes に入っている。導く）を足す */
export const FACT_STATES = ['proposed', 'active', 'superseded', 'rejected', 'retired', 'withdrawn', 'draft'] as const;
export type FactState = (typeof FACT_STATES)[number];

/** 食い違いの決め方（人の `resolve_conflict`）：new＝新しい方（回答・候補・新しい決まり・資料）を採る、keep＝今の決まりのまま */
export const CONFLICT_TAKES = ['new', 'keep'] as const;
export type ConflictTake = (typeof CONFLICT_TAKES)[number];

export type Actor = 'ai' | 'human';

// ---------- ID（形は ids.ts） ----------

export const issueIdSchema = z.string().regex(idPattern('issue')).brand<'issue'>();
export const itemIdSchema = z.string().regex(idPattern('item')).brand<'item'>();
export const answerIdSchema = z.string().regex(idPattern('answer')).brand<'answer'>();
export const intakeIdSchema = z.string().regex(idPattern('intake')).brand<'intake'>();
export const memoIdSchema = z.string().regex(idPattern('memo')).brand<'memo'>();
export const ruleIdSchema = z.string().regex(idPattern('rule')).brand<'rule'>();
export const letterIdSchema = z.string().regex(idPattern('letter')).brand<'letter'>();
export const requestIdSchema = z.string().regex(idPattern('request')).brand<'request'>();
export const factIdSchema = z.string().regex(idPattern('fact')).brand<'fact'>();

/**
 * 根拠の資料のパス：プロジェクトのファイル（`docs/spec.md`）か、ronten の中の文。
 * - `intake:T-0001` 取り込み（利用者が会話に貼った、相手の道具の文。AI が原文のまま残す）
 * - `answer:A-0001` 回答の原文
 * 中の文は変わらないので、ハッシュはパスそのもの。
 */
export const VIRTUAL_PREFIXES = ['intake:', 'answer:'] as const;

/** 資料を行に描いたときの行の範囲（1 始まり） */
export const linesSchema = z.tuple([z.number().int().min(1), z.number().int().min(1)]);
