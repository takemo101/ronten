// 画面の言い方：ID を名前・題に読み替える（人・論点・スレッド・決定・メッセージ・資料）。ID は画面の文に出さず、title にだけ残す。
// 文の中の ID（AI の文・変更の文）は ID_IN_TEXT で見つけて、人が読む言い方に替える。

import { ID_IN_TEXT, type MessageId } from '../shared/ids';
import { clip } from '../shared/labels';
import { plainOf } from '../shared/markdown';
import {
  CHANNEL_LABELS,
  PERSON_SIDE_LABELS,
  type PersonSide,
  type View,
  type ViewMessage,
  type ViewPerson,
  type ViewThread,
} from '../shared/model';

export const personOf = (view: View, id: string | null): ViewPerson | null =>
  id === null ? null : (view.people.find((p) => p.id === id) ?? null);

export const threadOf = (view: View, id: string | null): ViewThread | null =>
  id === null ? null : (view.threads.find((t) => t.id === id) ?? null);

export const issueOf = (view: View, id: string | null) =>
  id === null ? null : (view.issues.find((i) => i.id === id) ?? null);

export const decisionOf = (view: View, id: string | null) =>
  id === null ? null : (view.decisions.find((d) => d.id === id) ?? null);

export const materialOf = (view: View, id: string | null) =>
  id === null ? null : (view.materials.find((m) => m.id === id) ?? null);

/** スレッドの発言と、そのスレッド（無ければ null。資料のもとにした発言・添付されたメッセージ） */
export function messagePlace(
  view: View,
  id: string,
): { readonly message: ViewMessage; readonly thread: ViewThread } | null {
  for (const thread of view.threads) {
    const message = thread.messages.find((m) => m.id === id);
    if (message) return { message, thread };
  }
  return null;
}

/** すべてのメッセージ（スレッドの中と外） */
export const allMessages = (view: View) => [...view.threads.flatMap((t) => t.messages), ...view.asks];

/** 人の添え書き：所属・役割・決裁者（空は省く。`発注元・課長・決裁者`） */
export const personDetail = (p: { readonly org: string; readonly role: string; readonly decider: boolean }): string =>
  [p.org, p.role, p.decider ? '決裁者' : ''].filter((s) => s !== '').join('・');

/** 立場の色の名前（CSS の data-side）：あなた・社内・客先・だれか分からない */
export type Side = PersonSide | 'unknown' | 'ai';
export const sideOf = (p: ViewPerson | null): Side => p?.side ?? 'unknown';
export const SIDE_TEXT: Readonly<Record<Side, string>> = {
  ...PERSON_SIDE_LABELS,
  unknown: 'だれか分からない',
  ai: 'AI',
};

/** スレッドの出どころ（`Backlog LIB-12`） */
export const sourceText = (t: ViewThread): string => `${CHANNEL_LABELS[t.channel]} ${t.label}`;

/** スレッドの相手の名前（`山田・佐藤`。いなければ空） */
export const withText = (view: View, t: ViewThread): string =>
  t.with.flatMap((id) => personOf(view, id)?.name ?? []).join('・');

/**
 * ID を人が読む言い方に。見つからなければ null。メッセージは本文の頭（Markdown は平文に、本文の中の ID も読み替える。
 * 中のメッセージの ID は「発言」とだけ書く：読み替えを 1 段で止める）
 */
function idLabel(view: View, id: string, nested = false): string | null {
  switch (id[0]) {
    case 'P':
      return personOf(view, id)?.name ?? null;
    case 'I':
      return issueOf(view, id)?.title ?? null;
    case 'S': {
      const t = threadOf(view, id);
      return t ? `${sourceText(t)}「${t.about}」` : null;
    }
    case 'D': {
      const d = decisionOf(view, id);
      return d ? `「${clip(d.text, 30)}」` : null;
    }
    case 'M': {
      if (nested) return '発言';
      const m = allMessages(view).find((x) => x.id === id);
      if (!m) return null;
      const text = plainOf(m.text).replace(ID_IN_TEXT, (hit) => idLabel(view, hit, true) ?? hit);
      return `「${clip(text, 30)}」`;
    }
    case 'A': {
      const m = materialOf(view, id);
      return m ? `資料「${m.title}」` : null;
    }
    default:
      return null;
  }
}

/** ID を押したときに開く先（スレッドは、送る発言と一緒に：メッセージはその発言、決定は根拠の発言） */
export type IdTarget =
  | { readonly kind: 'issue'; readonly issue: string }
  | { readonly kind: 'thread'; readonly thread: string; readonly message: MessageId | null }
  | { readonly kind: 'material'; readonly material: string }
  | { readonly kind: 'people' };

export function idTarget(view: View, id: string): IdTarget | null {
  switch (id[0]) {
    case 'P':
      return personOf(view, id) ? { kind: 'people' } : null;
    case 'I':
      return issueOf(view, id) ? { kind: 'issue', issue: id } : null;
    case 'S':
      return threadOf(view, id) ? { kind: 'thread', thread: id, message: null } : null;
    case 'D': {
      const d = decisionOf(view, id);
      if (!d) return null;
      return d.thread === null
        ? { kind: 'issue', issue: d.issue }
        : { kind: 'thread', thread: d.thread, message: d.message };
    }
    case 'M': {
      const m = allMessages(view).find((x) => x.id === id);
      if (!m) return null;
      if (m.thread !== null) return { kind: 'thread', thread: m.thread, message: m.id };
      return m.issue === null ? null : { kind: 'issue', issue: m.issue };
    }
    case 'A':
      return materialOf(view, id) ? { kind: 'material', material: id } : null;
    default:
      return null;
  }
}

export type TextPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'id'; readonly id: string; readonly label: string | null };

/** 文を、ふつうの文字と ID に分ける（ID には読み替えた言い方） */
export function idParts(view: View, text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(ID_IN_TEXT)) {
    const id = m[1] ?? m[0];
    if (m.index > at) parts.push({ kind: 'text', text: text.slice(at, m.index) });
    parts.push({ kind: 'id', id, label: idLabel(view, id) });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ kind: 'text', text: text.slice(at) });
  return parts;
}

/** 文の中の ID を読み替えた文字（通知・1 行の要約） */
export const titledText = (view: View, text: string): string =>
  idParts(view, text)
    .map((p) => (p.kind === 'text' ? p.text : (p.label ?? p.id)))
    .join('');
