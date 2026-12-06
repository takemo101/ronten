// 人と AI が読む文に使う、語彙の表示名と短い引用。ID の形は ids.ts。
import type { AnswerVia, FactState, Issue, ItemStatus, Phase, Turn, ViewLinkType } from './model';

export const STATUS_LABELS: Readonly<Record<ItemStatus, string>> = {
  open: '案',
  asking: '返事待ち',
  answered: '答えあり',
  resolved: '決着',
  dropped: 'やめた',
};

export const PHASE_LABELS: Readonly<Record<Phase, string>> = {
  fresh: '未着手',
  digging: '深掘り中',
  ready: '結論待ち',
  proposed: '結論の案',
  settled: '確定',
  review: '見直し',
};

export const TURN_LABELS: Readonly<Record<Turn, string>> = {
  you: 'あなたの番',
  ai: 'AI の番',
  them: '返事待ち',
  none: 'やることなし',
};

export const LINK_LABELS: Readonly<Record<ViewLinkType, string>> = {
  relates: '関連',
  conflicts: '食い違い',
  supersedes: '置き換え',
  derived: '派生',
  premise: '前提',
};

export const VIA_LABELS: Readonly<Record<AnswerVia, string>> = {
  table: '確認一覧の表',
  extract: '取り込み・資料から',
  reply: '画面で書いた返事',
};

export const FACT_STATE_LABELS: Readonly<Record<FactState, string>> = {
  proposed: '候補',
  active: '有効',
  superseded: '置き換え済み',
  rejected: '却下',
  retired: '無効',
  withdrawn: '取り下げ',
  draft: '結論の案の行',
};

/** AI のメッセージ（`message`）の変更の文の頭。画面の変化の記録では、メッセージ（ベル・やり取りの履歴）と重ねないために除く */
export const MESSAGE_CHANGE = 'メッセージ：';

/** 半角（ASCII の印字できる文字）でない文字か（日本語の文字）。ID を題に読み替えたとき、間の半角の空白を詰める相手 */
export const isWide = (c: string | undefined): boolean => c !== undefined && !/[ -~]/u.test(c);

/** 文に引くときの短い引用 */
export const clip = (s: string, max = 40): string => {
  const one = s.replace(/\s+/gu, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

/** 変更の文に引く論点（`I-003「口座振替の停止」`） */
export const issueLabel = (issue: Pick<Issue, 'id' | 'title'>): string => `${issue.id}「${clip(issue.title, 30)}」`;
