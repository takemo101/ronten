// 文の中の ID（論点 `I-001`・質問 `K-0001`・回答 `A-0001`・決まり `D-0001`・文 `L-0001`・取り込み `T-0001`・ルール `R-001`）：
// 見つけて分ける・開く先・人が読む言い方への読み替え（画面の文に ID を出さない。ID は title とコピーにだけ残す）。
// 回答への参照（`answer:A-0001`）は、その質問の ID に、取り込みへの参照（`intake:T-0001`）は、取り込みの題と、その返事のある論点
// （文への返事）か質問（返事から振り分けた回答）の ID に読み替える。

import {
  ANSWER_ID,
  ANSWER_REF,
  FACT_ID,
  ID_IN_TEXT,
  INTAKE_ID,
  INTAKE_REF,
  ISSUE_ID,
  ITEM_ID,
  LETTER_ID,
  RULE_ID,
} from '../shared/ids';
import { clip, isWide } from '../shared/labels';
import type { View, ViewItem } from '../shared/model';

/** 文の中の ID を見つけて、文と ID に分ける */
export type TextPart = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'id'; readonly id: string };

const allItems = (view: View): ViewItem[] => [...view.issues.flatMap((i) => i.items), ...view.unassigned];

/** 回答の答えた質問 */
const itemOfAnswer = (view: View, id: string): ViewItem | undefined =>
  allItems(view).find((it) => it.answers.some((a) => a.id === id));

/** 文（L-…）のある論点と、その文の確認先 */
function letterAt(view: View, id: string): { readonly issue: string; readonly party: string } | null {
  for (const issue of view.issues) {
    const m = issue.timeline.find((x) => x.kind === 'letter' && x.letter === id);
    if (m?.kind === 'letter') return { issue: issue.id, party: m.party };
  }
  return null;
}

/**
 * AI の文の中の回答への参照（根拠のパス `answer:A-0001`）を、その回答が答えた質問の ID に読み替える
 * （「発注元の返事（answer:A-0001）」→「発注元の返事（K-0009）」：質問の題のリンクになる）。見つからなければそのまま
 */
function answerRefs(view: View, text: string): string {
  return text.replace(ANSWER_REF, (whole, id: string) => itemOfAnswer(view, id)?.id ?? whole);
}

/**
 * AI の文の中の取り込みへの参照（`intake:T-0001`）を、「題」とその返事のある所の ID に読み替える
 * （文への返事ならその論点、返事から振り分けた回答があればその質問）。行き先が無ければそのまま
 */
function intakeRefs(view: View, text: string): string {
  return text.replace(INTAKE_REF, (whole, id: string) => {
    const reply = view.issues.find((i) => i.timeline.some((m) => m.kind === 'letter_reply' && m.intake === id));
    const at =
      reply?.id ?? allItems(view).find((it) => it.answers.some((a) => a.evidence?.path === `intake:${id}`))?.id ?? null;
    if (at === null) return whole;
    const label = view.intakes.find((t) => t.id === id)?.label.trim() ?? '';
    return label === '' ? at : `取り込み「${label}」（${at}）`;
  });
}

export function splitIds(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(ID_IN_TEXT)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ kind: 'text', text: text.slice(last, at) });
    parts.push({ kind: 'id', id: m[0] });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/**
 * ID から開く先：論点はその論点、質問はその質問のある論点、回答は答えた質問、決まりは生まれた論点、文はその論点
 * （論点に入っていない・論点なし・見つからなければ null）
 */
export function issueOfId(view: View, id: string): { readonly issue: string; readonly item: string | null } | null {
  if (ISSUE_ID.test(id)) return view.issues.some((i) => i.id === id) ? { issue: id, item: null } : null;
  if (ITEM_ID.test(id) || ANSWER_ID.test(id)) {
    const item = ITEM_ID.test(id) ? id : itemOfAnswer(view, id)?.id;
    const issue = view.issues.find((i) => i.items.some((it) => it.id === item));
    return issue && item ? { issue: issue.id, item } : null;
  }
  if (FACT_ID.test(id)) {
    const issue = view.facts.find((f) => f.id === id)?.issue ?? null;
    return issue !== null && view.issues.some((i) => i.id === issue) ? { issue, item: null } : null;
  }
  if (LETTER_ID.test(id)) {
    const at = letterAt(view, id);
    return at ? { issue: at.issue, item: null } : null;
  }
  return null;
}

/** ID の読み替え（題・文の頭。括弧なし）：論点は題、質問は文の頭（AI に頼む欄の札など。見つからなければ null） */
export function idTitle(view: View, id: string): string | null {
  if (ISSUE_ID.test(id)) return view.issues.find((i) => i.id === id)?.title ?? null;
  const item = allItems(view).find((it) => it.id === id);
  return item ? clip(item.text, 20) : null;
}

/**
 * 画面の文で ID の代わりに出す言い方：論点・質問・決まり・ルールは「題・文の頭」、回答は「質問の頭」への返事、文は〈相手〉への文、
 * 取り込みは 取り込み「題」。見つからなければ null（ID のまま出す）
 */
export function idLabel(view: View, id: string): string | null {
  const quote = (s: string | null | undefined): string | null => (s ? `「${clip(s, 20)}」` : null);
  if (ISSUE_ID.test(id)) return quote(view.issues.find((i) => i.id === id)?.title);
  if (ITEM_ID.test(id)) return quote(idTitle(view, id));
  if (ANSWER_ID.test(id)) {
    const item = itemOfAnswer(view, id);
    return item ? `「${clip(item.text, 20)}」への返事` : null;
  }
  if (FACT_ID.test(id)) return quote(view.facts.find((f) => f.id === id)?.text);
  if (LETTER_ID.test(id)) {
    const at = letterAt(view, id);
    return at ? `${at.party}への文` : null;
  }
  if (INTAKE_ID.test(id)) {
    const label = view.intakes.find((t) => t.id === id)?.label.trim();
    return label ? `取り込み「${clip(label, 20)}」` : null;
  }
  if (RULE_ID.test(id)) {
    const rule = view.rules.find((r) => r.id === id);
    return rule ? `ルール「${clip(rule.text, 20)}」` : null;
  }
  return null;
}

/** 文の切れ端：文か、読み替えた言い方を添えた ID（言い方が無ければ null：ID のまま出す） */
export type TitledPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'id'; readonly id: string; readonly label: string | null };

/**
 * 文を、文と ID に分けて、ID には読み替えた言い方を添える。ID のすぐ後に「題」が書いてあれば、その「題」を言い方にする
 * （同じ題が 2 度並ばないように。記録の文の「I-005「題」」は、書いた時の題のまま読む）。
 * 題のすぐ後に括弧で書いた論点の ID（「支払い方法（I-003）」）は、括弧ごと外して、前の題をその ID の言い方にする（題を 2 度言わない）。
 * 読み替えた ID と日本語の文字の間の半角の空白は詰める（「は I-001 で」→「は「題」で」）
 */
export function idParts(view: View, text: string): TitledPart[] {
  const parts = splitIds(intakeRefs(view, answerRefs(view, text)));
  const out: TitledPart[] = [];
  // 直前の ID を読み替えたあと、次の文の頭で外すもの（書いてあった「題」・詰める空白）
  let skip: string | null = null;
  for (const [i, part] of parts.entries()) {
    if (part.kind === 'text') {
      let rest = skip === null ? part.text : part.text.slice(skip.length);
      if (skip !== null && rest.startsWith(' ') && isWide(rest[1])) rest = rest.slice(1);
      skip = null;
      if (rest !== '') out.push({ kind: 'text', text: rest });
      continue;
    }
    const next = parts[i + 1];
    const prev = out.at(-1);
    const title = ISSUE_ID.test(part.id) ? view.issues.find((x) => x.id === part.id)?.title : undefined;
    const closing = next?.kind === 'text' ? /^[）)]/u.exec(next.text)?.[0] : undefined;
    if (
      title &&
      closing &&
      prev?.kind === 'text' &&
      /[（(]$/u.test(prev.text) &&
      prev.text.slice(0, -1).endsWith(title)
    ) {
      const before = prev.text.slice(0, -1 - title.length);
      if (before === '') out.pop();
      else out[out.length - 1] = { kind: 'text', text: before };
      out.push({ kind: 'id', id: part.id, label: title });
      skip = closing;
      continue;
    }
    const written = next?.kind === 'text' ? /^「[^」]*」/u.exec(next.text)?.[0] : undefined;
    const label = written ?? idLabel(view, part.id);
    if (label !== null && prev?.kind === 'text' && prev.text.endsWith(' ') && isWide(prev.text.at(-2))) {
      out[out.length - 1] = { kind: 'text', text: prev.text.slice(0, -1) };
    }
    skip = label === null ? null : (written ?? '');
    out.push({ kind: 'id', id: part.id, label });
  }
  return out;
}

/** 文の中の ID を、人が読む言い方にした文字（あらすじなど、リンクにしない平文。言い方の無い ID はそのまま） */
export const titledText = (view: View, text: string): string =>
  idParts(view, text)
    .map((p) => (p.kind === 'text' ? p.text : (p.label ?? p.id)))
    .join('');

/**
 * 記録の文の「I-005「題」」から、ID のすぐ後の「題」を外す。IdLinks が今の題に読み替えて「題」のリンクにする
 * （開く先の無い ID は、書いてある題を残す）
 */
export function linkable(view: View, text: string): string {
  const parts = splitIds(text);
  return parts
    .map((p, i) => {
      if (p.kind === 'id') return p.id;
      const prev = parts[i - 1];
      return prev?.kind === 'id' && issueOfId(view, prev.id) ? p.text.replace(/^「[^」]*」/u, '') : p.text;
    })
    .join('');
}

/**
 * 経緯の文の頭の、その論点自身（「I-002「題」」）を外す（論点の中で見るので、毎行の同じ題は要らない）。
 * 残りの頭の「の」「に」も外し（「の結論を確定した」→「結論を確定した」）、「を」は「論点を」にする（「を足した」→「論点を足した」）
 */
export function withoutSelf(issue: string, text: string): string {
  if (!text.startsWith(issue) || /^\d/u.test(text.slice(issue.length))) return text;
  const rest = text
    .slice(issue.length)
    .replace(/^「[^」]*」/u, '')
    .trimStart();
  if (rest === '') return text;
  if (rest.startsWith('の') || rest.startsWith('に')) return rest.slice(1);
  return rest.startsWith('を') ? `論点${rest}` : rest;
}
