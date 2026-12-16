// AI に聞く欄の会話：選べる対象（開いているものだけ）・有効な対象・問いと答えとメモの並び。view から導くだけで、保存しない。
// 欄の部品（features/AiPanel.tsx）は、これを表示とイベントにつなぐだけ。
import { conversationKey } from '../shared/conversation';
import { ID_IN_TEXT, type IssueId } from '../shared/ids';
import type { HumanOp, View, ViewIssue, ViewMaterial, ViewMessage, ViewThread } from '../shared/model';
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

const MATERIAL_ASK_HEAD = 'この答えを資料にしてください（';

/**
 * 答えを資料にする頼み：その答えの問いと同じ対象（スレッド・論点・資料・全体）への ask_ai。文に答えの ID を入れる
 * （AI はこの ID の答えを、まとめた資料にする。頼んだかは、この ID を含む問いがあるかで導く）
 */
export const materialAsk = (ask: ViewMessage, answer: ViewMessage): HumanOp => ({
  op: 'ask_ai',
  thread: ask.thread,
  issue: ask.issue,
  material: ask.material,
  message: null,
  text: `${MATERIAL_ASK_HEAD}${answer.id}）。`,
});

/** 「資料にする」の頼みの問いか（その答え＝「資料にしました」には、また「資料にする」を出さない） */
export const isMaterialAsk = (ask: ViewMessage): boolean => ask.text.startsWith(MATERIAL_ASK_HEAD);

/** 問いの本文に出てくる ID：その答えを資料にするよう、もう頼んだかを見る（保存しない） */
export function askedIds(view: View): Set<string> {
  const ids = new Set<string>();
  for (const m of allMessages(view))
    if (m.kind === 'ask') for (const hit of m.text.matchAll(ID_IN_TEXT)) ids.add(hit[1] ?? hit[0]);
  return ids;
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
 * 対象の会話：スレッドはスレッドの中、論点・資料・全体はスレッドの外の問いとメモ（古い順）。
 * 答えは問いへの AI の文（問いごとに、古い順）
 */
export function exchanges(view: View, subject: AiSubject): Exchange[] {
  const source = (subject.thread ? subject.thread.messages : view.asks.filter((m) => inScope(m, subject))).filter(
    (m) => m.kind === 'ask' || m.kind === 'memo',
  );
  const asked = new Set<string>(source.flatMap((m) => (m.kind === 'ask' ? [m.id] : [])));
  const answers = new Map<string, ViewMessage[]>();
  for (const m of allMessages(view)) {
    if (m.kind !== 'note' || m.replyTo === null || !asked.has(m.replyTo)) continue;
    const list = answers.get(m.replyTo);
    if (list) list.push(m);
    else answers.set(m.replyTo, [m]);
  }
  return source.map(
    (m): Exchange =>
      m.kind === 'memo' ? { kind: 'memo', memo: m } : { kind: 'ask', ask: m, answers: answers.get(m.id) ?? [] },
  );
}

/** 会話を、クリアで区切った「前の会話」（問いと答え）と、今の会話（区切りより後の問いと、すべてのメモ）に分ける（どちらも古い順） */
export function splitCleared(list: readonly Exchange[]): { readonly past: Exchange[]; readonly current: Exchange[] } {
  const past = list.filter((e) => e.kind === 'ask' && e.ask.cleared);
  return { past, current: list.filter((e) => !past.includes(e)) };
}

/** 会話の答えの数（新しい答えが届いたかを見る） */
export const answerCount = (list: readonly Exchange[]): number =>
  list.reduce((n, e) => n + (e.kind === 'ask' ? e.answers.length : 0), 0);

/** 問いに引用する発言（ID）：選んだ発言が、対象のスレッドの発言のときだけ。ほかは null */
export const quotedMessage = (thread: ViewThread | null, about: ViewMessage['id'] | null): ViewMessage['id'] | null =>
  about === null ? null : (thread?.messages.find((m) => m.id === about && m.kind === 'said')?.id ?? null);

/** 今の会話に問いがあるか（クリアできるか。メモは数えない） */
export const hasCurrentAsk = (current: readonly Exchange[]): boolean => current.some((e) => e.kind === 'ask');

/** 対象の会話をクリアする op と、元に戻す op（前の区切りに戻す。区切りが無ければ null） */
export function clearOps(view: View, subject: AiSubject): { readonly clear: HumanOp; readonly undo: HumanOp } {
  const place = {
    thread: subject.thread?.id ?? null,
    issue: subject.issue?.id ?? null,
    material: subject.material?.id ?? null,
  };
  return {
    clear: { op: 'clear_ai', ...place },
    undo: { op: 'unclear_ai', ...place, through: view.aiCleared[conversationKey(place)] ?? null },
  };
}
