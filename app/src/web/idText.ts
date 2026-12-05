// 文の中の論点・質問の ID（`I-001`・`K-0001`）：見つけて分ける・開く先・題への読み替え。回答への参照（`answer:A-0001`）は、その質問の ID に、
// 取り込みへの参照（`intake:T-0001`）は、取り込みの題と、その返事のある論点（文への返事）か質問（返事から振り分けた回答）の ID に読み替える。

import { ANSWER_ID, INTAKE_ID, ISSUE_ID, ITEM_ID } from '../shared/ids';
import { clip } from '../shared/labels';
import type { View } from '../shared/model';

/** 文の中の論点・質問の ID（`I-001`・`K-0001`）を見つけて、文と ID に分ける */
export type TextPart = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'id'; readonly id: string };

/** 文の中の論点・質問の ID（shared の ID の形から、行頭・行末の印を外して作る） */
const unanchored = (pattern: RegExp): string => pattern.source.replace(/^\^|\$$/gu, '');
const ID_IN_TEXT = new RegExp(`\\b(${unanchored(ISSUE_ID)}|${unanchored(ITEM_ID)})\\b`, 'gu');
const ANSWER_REF = new RegExp(`\\banswer:(${unanchored(ANSWER_ID)})\\b`, 'gu');
const INTAKE_REF = new RegExp(`\\bintake:(${unanchored(INTAKE_ID)})\\b`, 'gu');

/**
 * AI の文の中の回答への参照（根拠のパス `answer:A-0001`）を、その回答が答えた質問の ID に読み替える
 * （「発注元の返事（answer:A-0001）」→「発注元の返事（K-0009）」：質問の題のリンクになる）。見つからなければそのまま
 */
function answerRefs(view: View, text: string): string {
  return text.replace(ANSWER_REF, (whole, id: string) => {
    const items = [...view.issues.flatMap((i) => i.items), ...view.unassigned];
    return items.find((it) => it.answers.some((a) => a.id === id))?.id ?? whole;
  });
}

/**
 * AI の文の中の取り込みへの参照（`intake:T-0001`）を、「題」とその返事のある所の ID に読み替える
 * （文への返事ならその論点、返事から振り分けた回答があればその質問）。行き先が無ければそのまま
 */
function intakeRefs(view: View, text: string): string {
  return text.replace(INTAKE_REF, (whole, id: string) => {
    const reply = view.issues.find((i) => i.timeline.some((m) => m.kind === 'letter_reply' && m.intake === id));
    const items = [...view.issues.flatMap((i) => i.items), ...view.unassigned];
    const at = reply?.id ?? items.find((it) => it.answers.some((a) => a.evidence?.path === `intake:${id}`))?.id ?? null;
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

/** ID から開く先：論点の ID はその論点、質問の ID はその質問のある論点（未分類なら null） */
export function issueOfId(view: View, id: string): { readonly issue: string; readonly item: string | null } | null {
  if (ISSUE_ID.test(id)) return view.issues.some((i) => i.id === id) ? { issue: id, item: null } : null;
  const issue = view.issues.find((i) => i.items.some((it) => it.id === id));
  return issue ? { issue: issue.id, item: id } : null;
}

/** ID の読み替え：論点は題、質問は文の頭（画面の文では ID の代わりに出す。見つからなければ null） */
export function idTitle(view: View, id: string): string | null {
  if (ISSUE_ID.test(id)) return view.issues.find((i) => i.id === id)?.title ?? null;
  for (const issue of view.issues) {
    const item = issue.items.find((it) => it.id === id);
    if (item) return clip(item.text, 20);
  }
  const loose = view.unassigned.find((it) => it.id === id);
  return loose ? clip(loose.text, 20) : null;
}

/** 文の切れ端：文か、読み替える題を添えた ID（題が無ければ null） */
export type TitledPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'id'; readonly id: string; readonly title: string | null };

/**
 * 文を、文と ID に分けて、ID には読み替える題を添える。
 * ID のすぐ後に「題」が書いてあれば、題は添えない（同じ題が 2 度並ばないように）
 */
export function idParts(view: View, text: string): TitledPart[] {
  const parts = splitIds(intakeRefs(view, answerRefs(view, text)));
  return parts.map((part, i) => {
    if (part.kind === 'text') return part;
    const next = parts[i + 1];
    const titled = next?.kind === 'text' && next.text.startsWith('「');
    return { kind: 'id', id: part.id, title: titled ? null : idTitle(view, part.id) };
  });
}

/**
 * 記録の文の「I-005「題」」から、ID のすぐ後の「題」を外す。IdLinks が今の題に読み替えて「題」のリンクにし、ID を小さく後ろに出す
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
