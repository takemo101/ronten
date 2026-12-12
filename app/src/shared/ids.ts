// ID の形：6 種類（人・論点・スレッド・メッセージ・決定・資料）の接頭辞と桁、採番、照合の正規表現、番号と順。
// ID は採番（と境界の zod の parse）だけで作る（番号は再利用しない。設計原則 D）。新しい種類は、この表に足す。
// 要件の番号（R-001）は ID ではなく、決定を確定したときに振る番号（`requirementLabel`）。
import type { z } from 'zod';

export const ID_KINDS = {
  person: { prefix: 'P', digits: 3, label: '人' },
  issue: { prefix: 'I', digits: 3, label: '論点' },
  thread: { prefix: 'S', digits: 3, label: 'スレッド' },
  message: { prefix: 'M', digits: 4, label: 'メッセージ' },
  decision: { prefix: 'D', digits: 4, label: '決定' },
  material: { prefix: 'A', digits: 3, label: '資料' },
} as const;
export type IdKind = keyof typeof ID_KINDS;

const idSource = (kind: IdKind): string => `${ID_KINDS[kind].prefix}-\\d{${ID_KINDS[kind].digits},}`;

/** その種類の ID の形 */
export const idPattern = (kind: IdKind): RegExp => new RegExp(`^${idSource(kind)}$`);

/** op の参照：既存の ID か、同じ op の列の `@ref` */
export const refPattern = (kind: IdKind): RegExp => new RegExp(`^(${idSource(kind)}|@[\\w-]+)$`);

/** 種類ごとの ID の型（branded）。作るのは採番と、境界の zod の parse（model/vocab.ts の .brand）だけ */
export type PersonId = string & z.$brand<'person'>;
export type IssueId = string & z.$brand<'issue'>;
export type ThreadId = string & z.$brand<'thread'>;
export type MessageId = string & z.$brand<'message'>;
export type DecisionId = string & z.$brand<'decision'>;
export type MaterialId = string & z.$brand<'material'>;
interface IdOf {
  readonly person: PersonId;
  readonly issue: IssueId;
  readonly thread: ThreadId;
  readonly message: MessageId;
  readonly decision: DecisionId;
  readonly material: MaterialId;
}

/** 採番：n 番目の ID（`issueId(12)` → `I-012`）。branded の型を付けるのは、ここと境界の parse だけ */
const nth =
  <K extends IdKind>(kind: K) =>
  (n: number): IdOf[K] =>
    `${ID_KINDS[kind].prefix}-${String(n).padStart(ID_KINDS[kind].digits, '0')}` as IdOf[K];

export const PERSON_ID = idPattern('person');
export const ISSUE_ID = idPattern('issue');
export const THREAD_ID = idPattern('thread');
export const MESSAGE_ID = idPattern('message');
export const DECISION_ID = idPattern('decision');
export const MATERIAL_ID = idPattern('material');

/**
 * 文の中の ID（人・論点・スレッド・メッセージ・決定・資料。前後は語の境。1 つ目の組が ID）。
 * 人が読む所（画面・人に送るまとめ）で、名前・題・文の頭に読み替えるために見つける
 */
export const ID_IN_TEXT = new RegExp(
  `\\b(${(['issue', 'thread', 'decision', 'message', 'person', 'material'] as const).map(idSource).join('|')})\\b`,
  'gu',
);

/** 括弧で書いた論点の ID（`支払い方法（I-003）` の `（I-003）`。1 つ目の組が ID）。前が同じ題なら、人が読む文では括弧ごと外す */
export const ISSUE_IN_PARENS = new RegExp(`[（(](${idSource('issue')})[）)]`, 'gu');

export const personId = nth('person');
export const issueId = nth('issue');
export const threadId = nth('thread');
export const messageId = nth('message');
export const decisionId = nth('decision');
export const materialId = nth('material');

/** ID の番号（`I-012` → 12） */
export const idNumber = (id: string): number => Number(id.slice(id.indexOf('-') + 1));

/** ID の順（番号で） */
export const byId = <T extends { readonly id: string }>(a: T, b: T): number => idNumber(a.id) - idNumber(b.id);

/** 要件の番号の見せ方（`requirementLabel(3)` → `R-003`）。決定を確定したときに振り、再利用しない */
export const requirementLabel = (n: number): string => `R-${String(n).padStart(3, '0')}`;
