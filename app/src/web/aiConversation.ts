// AI に聞く欄の会話：選べる対象（開いているものだけ）・有効な対象・問いと答えとメモの並び。view から導くだけで、保存しない。
// 欄の部品（features/AiPanel.tsx）は、これを表示とイベントにつなぐだけ。
import type { IssueId } from '../shared/ids';
import type { View, ViewIssue, ViewMaterial, ViewMessage, ViewThread } from '../shared/model';
import { allMessages } from './names';
import type { AiScope } from './store';

/** 欄を開いている場所で、開いているもの（論点の画面のスレッド・論点、資料のタブの資料。ほかの画面ではすべて null） */
export interface AiPlace {
  readonly thread: ViewThread | null;
  readonly issue: ViewIssue | null;
  readonly material: ViewMaterial | null;
}

/**
 * 有効な対象：選べる対象（スレッド → 論点 → 資料 → 全体の順。開いていないものは選べない）・選んだもの（選べなければ最初）と、
 * その対象のもの（対象でないものは null）・問いとメモを付ける論点・書きかけの鍵・メモを残せるか
 */
export interface AiSubject {
  readonly scopes: readonly AiScope[];
  readonly scope: AiScope;
  readonly thread: ViewThread | null;
  readonly issue: ViewIssue | null;
  readonly material: ViewMaterial | null;
  /** 問い・メモの論点（スレッドの論点・開いている論点・資料の最初の論点。全体は null） */
  readonly issueOfAsk: IssueId | null;
  /** 書きかけを覚える鍵（対象ごと） */
  readonly draftKey: string;
  /** メモを残せる対象（スレッド・論点だけ） */
  readonly memoable: boolean;
}

export function aiSubject(chosen: AiScope, place: AiPlace): AiSubject {
  const scopes: AiScope[] = [
    ...(place.thread ? (['thread'] as const) : []),
    ...(place.issue ? (['issue'] as const) : []),
    ...(place.material ? (['material'] as const) : []),
    'all',
  ];
  const scope: AiScope = scopes.includes(chosen) ? chosen : (scopes[0] ?? 'all');
  const thread = scope === 'thread' ? place.thread : null;
  const issue = scope === 'issue' ? place.issue : null;
  const material = scope === 'material' ? place.material : null;
  return {
    scopes,
    scope,
    thread,
    issue,
    material,
    issueOfAsk: thread ? thread.issue : (issue?.id ?? material?.issues[0] ?? null),
    draftKey: `ask:${thread?.id ?? issue?.id ?? material?.id ?? 'all'}`,
    memoable: scope === 'thread' || scope === 'issue',
  };
}

/** 会話の 1 つ：問い 1 つとその答え（古い順）か、残したメモ */
export type Exchange =
  | { readonly kind: 'ask'; readonly ask: ViewMessage; readonly answers: readonly ViewMessage[] }
  | { readonly kind: 'memo'; readonly memo: ViewMessage };

/** スレッドの外の問い・メモが、その対象のものか（資料の問いは資料だけ。論点・全体には入れない） */
function inScope(m: ViewMessage, subject: AiSubject): boolean {
  if (subject.scope === 'material') return m.material !== null && m.material === subject.material?.id;
  if (m.material !== null) return false;
  return subject.scope === 'issue' ? m.issue === subject.issue?.id : m.issue === null;
}

/**
 * 対象の会話：スレッドはスレッドの中、論点・資料・全体はスレッドの外の問いとメモ（古い順。隠したものは除く）。
 * 答えは問いへの AI の文（隠したものは除く。問いごとに、古い順）
 */
export function exchanges(view: View, subject: AiSubject): Exchange[] {
  const source = (subject.thread ? subject.thread.messages : view.asks.filter((m) => inScope(m, subject))).filter(
    (m) => (m.kind === 'ask' || m.kind === 'memo') && !m.hidden,
  );
  const asked = new Set<string>(source.flatMap((m) => (m.kind === 'ask' ? [m.id] : [])));
  const answers = new Map<string, ViewMessage[]>();
  for (const m of allMessages(view)) {
    if (m.kind !== 'note' || m.hidden || m.replyTo === null || !asked.has(m.replyTo)) continue;
    const list = answers.get(m.replyTo);
    if (list) list.push(m);
    else answers.set(m.replyTo, [m]);
  }
  return source.map(
    (m): Exchange =>
      m.kind === 'memo' ? { kind: 'memo', memo: m } : { kind: 'ask', ask: m, answers: answers.get(m.id) ?? [] },
  );
}
