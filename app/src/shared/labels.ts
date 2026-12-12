// 人と AI が読む文に使う、語彙の表示名と短い引用。ID の形は ids.ts、経路・立場・スレッドの状態の表示名は model/vocab.ts。
import type {
  Channel,
  ConclusionState,
  DecisionState,
  Issue,
  LintKind,
  Material,
  Message,
  MessageKind,
  Person,
  Thread,
} from './model';
import { CHANNEL_LABELS } from './model';

export const DECISION_STATE_LABELS: Readonly<Record<DecisionState, string>> = {
  proposed: '案',
  active: '確定',
  rejected: '決定ではない',
  retired: '取り消し',
  withdrawn: '取り下げ',
  superseded: '置き換え済み',
};

export const CONCLUSION_STATE_LABELS: Readonly<Record<ConclusionState, string>> = {
  proposed: '案',
  approved: '確定',
  rejected: '却下',
};

/** 点検の種類の言い方（digest の項目の頭・画面のカードの頭） */
export const LINT_KIND_LABELS: Readonly<Record<LintKind, string>> = {
  'stale-summary': '古いかもしれないまとめた資料',
  'changed-copy': '元の資料が変わった写し',
  'no-issue': '論点の無い資料',
  'deleted-basis': '根拠の発言が削除された決定',
};

export const MESSAGE_KIND_LABELS: Readonly<Record<MessageKind, string>> = {
  said: '発言',
  note: 'AI の注記',
  draft: '送る文の下書き',
  ask: 'AI への問い',
  memo: 'メモ',
};

/** 文に引くときの短い引用 */
export const clip = (s: string, max = 40): string => {
  const one = s.replace(/\s+/gu, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

/** 変更の文に引く論点（`I-003「口座振替の停止」`） */
export const issueLabel = (issue: Pick<Issue, 'id' | 'title'>): string => `${issue.id}「${clip(issue.title, 30)}」`;

/** 変更の文に引くスレッド（`S-003「予約の連絡手段」`） */
export const threadLabel = (thread: Pick<Thread, 'id' | 'about'>): string =>
  `${thread.id}「${clip(thread.about, 30)}」`;

/** 変更の文に引く資料（`A-001「見積の条件」`） */
export const materialLabel = (material: Pick<Material, 'id' | 'title'>): string =>
  `${material.id}「${clip(material.title, 30)}」`;

/** 資料の元（`docs/見積.xlsx`・`山田さんからメールで受け取った PDF`。両方あれば「パス（説明）」） */
export const materialFromLabel = (from: Material['from']): string =>
  from.path !== null && from.note !== null ? `${from.path}（${from.note}）` : (from.path ?? from.note ?? '');

/** 変更の文に引く人（`P-002「山田」`） */
export const personLabel = (person: Pick<Person, 'id' | 'name'>): string => `${person.id}「${person.name}」`;

/** 出どころ（`Backlog LIB-12`・`QA表 No.14`） */
export const sourceLabel = (thread: { readonly channel: Channel; readonly label: string }): string =>
  `${CHANNEL_LABELS[thread.channel]} ${thread.label}`;

/**
 * 人の名前と立場（`山田さん（発注元・生涯学習課・課長・決裁者）`）。所属・役割は空なら省く。
 * あなた（立場が me）には「さん」を付けない
 */
export function personTitle(person: Pick<Person, 'name' | 'org' | 'role' | 'side' | 'decider'>): string {
  const parts = [person.org, person.role, person.decider ? '決裁者' : ''].filter((p) => p !== '');
  const name = person.side === 'me' ? person.name : `${person.name}さん`;
  return parts.length ? `${name}（${parts.join('・')}）` : name;
}

/** メッセージの発言者（名簿の人は名前と立場、名簿に無い名前はそのまま、名簿に無いあなたの問い・メモはあなた、AI の注記・下書きは AI） */
export function speakerTitle(
  m: Pick<Message, 'by' | 'name' | 'kind'>,
  people: ReadonlyMap<string, Pick<Person, 'name' | 'org' | 'role' | 'side' | 'decider'>>,
): string {
  if (m.by !== null) {
    const person = people.get(m.by);
    return person ? personTitle(person) : m.by;
  }
  if (m.name !== null) return `${m.name}（名簿に無い）`;
  return m.kind === 'ask' || m.kind === 'memo' ? 'あなた' : 'AI';
}
