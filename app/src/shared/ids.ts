// ID の形：9 種類（論点・確認事項・回答・取り込み・メモ・ルール・文・依頼・決まり）の接頭辞と桁、採番、照合の正規表現、番号と順。
// ID は採番（と境界の zod の parse）だけで作る（番号は再利用しない。設計原則 D）。新しい種類は、この表に足す。
import type { z } from 'zod';

export const ID_KINDS = {
  issue: { prefix: 'I', digits: 3, label: '論点' },
  item: { prefix: 'K', digits: 4, label: '確認事項' },
  answer: { prefix: 'A', digits: 4, label: '回答' },
  intake: { prefix: 'T', digits: 4, label: '取り込み' },
  memo: { prefix: 'M', digits: 4, label: 'メモ' },
  rule: { prefix: 'R', digits: 3, label: 'ルール' },
  letter: { prefix: 'L', digits: 4, label: '相手に出す文' },
  request: { prefix: 'Q', digits: 4, label: '依頼' },
  fact: { prefix: 'D', digits: 4, label: '決まり' },
} as const;
export type IdKind = keyof typeof ID_KINDS;

const idSource = (kind: IdKind): string => `${ID_KINDS[kind].prefix}-\\d{${ID_KINDS[kind].digits},}`;

/** その種類の ID の形 */
export const idPattern = (kind: IdKind): RegExp => new RegExp(`^${idSource(kind)}$`);

/** op の参照：既存の ID か、同じ op の列の `@ref` */
export const refPattern = (kind: IdKind): RegExp => new RegExp(`^(${idSource(kind)}|@[\\w-]+)$`);

/** 種類ごとの ID の型（branded）。作るのは採番と、境界の zod の parse（model/vocab.ts の .brand）だけ */
export type IssueId = string & z.$brand<'issue'>;
export type ItemId = string & z.$brand<'item'>;
export type AnswerId = string & z.$brand<'answer'>;
export type IntakeId = string & z.$brand<'intake'>;
export type MemoId = string & z.$brand<'memo'>;
export type RuleId = string & z.$brand<'rule'>;
export type LetterId = string & z.$brand<'letter'>;
export type RequestId = string & z.$brand<'request'>;
export type FactId = string & z.$brand<'fact'>;
interface IdOf {
  readonly issue: IssueId;
  readonly item: ItemId;
  readonly answer: AnswerId;
  readonly intake: IntakeId;
  readonly memo: MemoId;
  readonly rule: RuleId;
  readonly letter: LetterId;
  readonly request: RequestId;
  readonly fact: FactId;
}

/** 採番：n 番目の ID（`issueId(12)` → `I-012`）。branded の型を付けるのは、ここと境界の parse だけ */
const nth =
  <K extends IdKind>(kind: K) =>
  (n: number): IdOf[K] =>
    `${ID_KINDS[kind].prefix}-${String(n).padStart(ID_KINDS[kind].digits, '0')}` as IdOf[K];

export const ISSUE_ID = idPattern('issue');
export const ITEM_ID = idPattern('item');
export const ANSWER_ID = idPattern('answer');
export const INTAKE_ID = idPattern('intake');
export const MEMO_ID = idPattern('memo');
export const RULE_ID = idPattern('rule');
export const LETTER_ID = idPattern('letter');
export const REQUEST_ID = idPattern('request');
export const FACT_ID = idPattern('fact');

/**
 * 文の中の ID（論点・確認事項・回答・決まり・文・取り込み・ルール。前後は語の境。1 つ目の組が ID）。
 * 人が読む所（画面・人に送る現状のまとめ）で、題・文の頭に読み替えるために見つける
 */
export const ID_IN_TEXT = new RegExp(
  `\\b(${(['issue', 'item', 'answer', 'fact', 'letter', 'intake', 'rule'] as const).map(idSource).join('|')})\\b`,
  'gu',
);

/** 根拠のパスの形で文に書いた回答・取り込み（`answer:A-0001`・`intake:T-0001`。1 つ目の組が ID） */
export const ANSWER_REF = new RegExp(`\\banswer:(${idSource('answer')})\\b`, 'gu');
export const INTAKE_REF = new RegExp(`\\bintake:(${idSource('intake')})\\b`, 'gu');

/** 括弧で書いた論点の ID（`支払い方法（I-003）` の `（I-003）`。1 つ目の組が ID）。前が同じ題なら、人が読む文では括弧ごと外す */
export const ISSUE_IN_PARENS = new RegExp(`[（(](${idSource('issue')})[）)]`, 'gu');

export const issueId = nth('issue');
export const itemId = nth('item');
export const answerId = nth('answer');
export const intakeId = nth('intake');
export const memoId = nth('memo');
export const ruleId = nth('rule');
export const letterId = nth('letter');
export const requestId = nth('request');
export const factId = nth('fact');

/** ID の番号（`I-012` → 12） */
export const idNumber = (id: string): number => Number(id.slice(id.indexOf('-') + 1));

/** ID の順（番号で） */
export const byId = <T extends { readonly id: string }>(a: T, b: T): number => idNumber(a.id) - idNumber(b.id);
