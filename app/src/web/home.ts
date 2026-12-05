// いま（ホーム）：いま押すべき 1 つ（カード）・ほかのやること・返事待ち・遅れている返事・件数の 1 行・相手に送るもの・決まりの候補。
// どれも状態から機械で作る（AI の文に頼らない）。

import { questionLine } from '../shared/export';
import type { ItemId } from '../shared/ids';
import type { HumanOp, View, ViewFact, ViewIssue, ViewItem, ViewTodo } from '../shared/model';
import { isAwaiting, isPending } from '../shared/sending';
import { AI_GO, SAY_CONTINUE } from './aiTurn';
import { groupTimeline, type LetterMessage, type QuestionMessage } from './timeline';

/** 確認先ごとに今送るもの（送る対象は shared が決め、view の outbox が ID で持つ） */
export type Outbox = View['outbox'][number];

/** 送りの中の 1 点の質問（論点の吹き出しのあるもの。論点・やり取りの順） */
export function outboxQuestions(view: View, out: Outbox): { readonly issue: ViewIssue; readonly q: QuestionMessage }[] {
  const ids = new Set(out.items);
  return view.issues.flatMap((issue) =>
    issue.timeline.flatMap((m) => (m.kind === 'question' && ids.has(m.item) ? [{ issue, q: m }] : [])),
  );
}

/** 相手ごとにまとめて送り済みにした（`mark_sent`）ものを戻す op：その送りの 1 点の質問と文 */
export const outboxUnmark = (out: Outbox): HumanOp[] => [
  ...out.items.map((item): HumanOp => ({ op: 'unmark_sent_item', item })),
  ...out.letters.map((letter): HumanOp => ({ op: 'unmark_letter_sent', letter })),
];

export interface AwaitingGroup {
  readonly party: string;
  readonly items: readonly ViewItem[];
}

/** 返事待ちの質問を、聞く相手ごとに（論点の順・未分類は最後） */
export function awaitingByParty(view: View): AwaitingGroup[] {
  const groups = new Map<string, ViewItem[]>();
  const add = (item: ViewItem) => {
    if (!isAwaiting(item)) return;
    const party = item.party ?? '相手';
    const list = groups.get(party);
    if (list) list.push(item);
    else groups.set(party, [item]);
  };
  for (const issue of view.issues) for (const item of issue.items) add(item);
  for (const item of view.unassigned) add(item);
  return [...groups.entries()].map(([party, items]) => ({ party, items }));
}

/** 遅れている返事の 1 つ：送った文（文に入れた質問）か、単独の質問 */
export interface LateReply {
  readonly issue: ViewIssue | null;
  /** 文に入れた質問なら、その文 */
  readonly letter: LetterMessage | null;
  /** 遅れている質問（文なら、その文の中の遅れている点） */
  readonly items: readonly ViewItem[];
  /** もう一度送る文（文の本文か、質問の行） */
  readonly text: string;
}

/** 返事が遅れている（replyDays を過ぎた）ものを、確認先ごとに（todo の nudge の順）。同じ文の点は 1 つにまとめる */
export function lateReplies(view: View): { readonly party: string; readonly replies: LateReply[] }[] {
  const groups = new Map<string, LateReply[]>();
  for (const t of view.todo) {
    if (t.kind !== 'nudge' || t.item === null) continue;
    const issue = view.issues.find((i) => i.id === t.issue) ?? null;
    const item = (issue?.items ?? view.unassigned).find((i) => i.id === t.item);
    if (!item) continue;
    const party = t.party ?? item.party ?? '相手';
    const list = groups.get(party) ?? [];
    if (!groups.has(party)) groups.set(party, list);
    const letter =
      issue?.timeline.find(
        (m): m is LetterMessage => m.kind === 'letter' && m.letter === item.letter && item.letter !== null,
      ) ?? null;
    const same = letter ? list.find((r) => r.letter?.letter === letter.letter) : undefined;
    if (same) {
      list[list.indexOf(same)] = { ...same, items: [...same.items, item] };
      continue;
    }
    const q = issue?.timeline.find((m): m is QuestionMessage => m.kind === 'question' && m.item === item.id);
    const text = letter
      ? letter.text
      : q
        ? questionLine(q.text, q.item, q.ext)
        : questionLine(item.text, item.id, item.ext);
    list.push({ issue, letter, items: [item], text });
  }
  return [...groups.entries()].map(([party, replies]) => ({ party, replies }));
}

/** いま押すべき 1 つ。状態から機械で作る（AI の文に頼らない） */
export type HomeStep =
  /** あなたの番の論点を開く（`item` はその質問。カードの「ルームで見る」でそのカードを開く） */
  | { readonly kind: 'room'; readonly issue: ViewIssue; readonly item: ItemId | null; readonly text: string }
  /** 相手に出す質問を送る（相手ごと） */
  | { readonly kind: 'send'; readonly party: string | null; readonly text: string }
  /** 遅れている返事を確かめる（催促するかは人が決める） */
  | { readonly kind: 'nudge'; readonly party: string; readonly replies: readonly LateReply[] }
  /** まだ論点に入っていない質問で、あなたが決めること（社内で決める・聞く相手を決める） */
  | { readonly kind: 'unassigned'; readonly text: string }
  /** 提案中のルールを確かめる */
  | { readonly kind: 'rule'; readonly text: string }
  | FactsCard
  /** エージェントに言う（say があればコピーできる）・待つ */
  | { readonly kind: 'say'; readonly text: string; readonly say: string | null };

/** やること（todo）1 つを、いまのカードにする。保留の論点・見つからない論点は飛ばす */
function todoStep(view: View, t: ViewTodo): HomeStep | null {
  if (t.kind === 'rule') return { kind: 'rule', text: t.text };
  if (t.kind === 'facts') {
    const issue = t.issue === null ? null : view.issues.find((i) => i.id === t.issue);
    if (issue === undefined || issue?.status === 'parked') return null;
    const facts = view.facts.filter((f) => f.state === 'proposed' && f.issue === t.issue);
    return facts.length > 0 ? { kind: 'facts', issue, facts } : null;
  }
  if (t.kind === 'nudge') {
    const late = lateReplies(view).find((g) => g.party === (t.party ?? '相手'));
    return late ? { kind: 'nudge', party: late.party, replies: late.replies } : null;
  }
  if (t.issue === null) {
    if (t.kind === 'send') {
      // 送るものが無くなった相手（送り済みにした直後など）は飛ばす
      return view.outbox.some((o) => o.party === t.party) ? { kind: 'send', party: t.party, text: t.text } : null;
    }
    return { kind: 'unassigned', text: t.text };
  }
  const issue = view.issues.find((i) => i.id === t.issue);
  if (!issue || issue.status === 'parked') return null;
  return { kind: 'room', issue, item: t.item, text: `「${issue.title}」：${issue.next}` };
}

/** `thinking`：受信箱が AI に渡り、AI の応答を待っている。カードは、やること（`view.todo`）の順の先頭 */
export function homeStep(view: View, thinking: boolean): HomeStep {
  for (const t of view.todo) {
    const step = todoStep(view, t);
    if (step) return step;
  }
  const mine = view.issues.find((i) => i.turn === 'you' && i.status !== 'parked');
  if (mine) return { kind: 'room', issue: mine, item: null, text: `「${mine.title}」：${mine.next}` };
  const out = view.outbox[0];
  if (out) return { kind: 'send', party: out.party, text: `${out.party}に質問を ${out.count} 件送る` };
  if (view.inbox.count > 0) {
    return view.ai.live
      ? { kind: 'say', text: '決めたことを AI に届けています。少し待つと、AI が続けます。', say: null }
      : {
          kind: 'say',
          text: `AI に伝えることが ${view.inbox.count} 件あります。エージェントに『続けて』と言ってください。`,
          say: SAY_CONTINUE,
        };
  }
  if (thinking) return { kind: 'say', text: 'AI が考えています。少し待つと、ここに出ます。', say: null };
  if (view.issues.length === 0) {
    return {
      kind: 'say',
      text: 'エージェントに『資料から論点を洗い出して』と頼んでください。',
      say: '資料から論点を洗い出して',
    };
  }
  const ai = view.issues.filter((i) => i.turn === 'ai');
  const first = ai[0];
  if (first) {
    // AI が画面を待っているだけ・止まっている：何を頼んでいるかを出す（止まっていれば『続けて』で進めてもらう）
    const more = ai.length > 1 ? `（ほか ${ai.length - 1} 件）` : '';
    return view.ai.live
      ? { kind: 'say', text: `AI の番：「${first.title}」の${first.next}${more}。`, say: null }
      : { kind: 'say', text: `AI の番：「${first.title}」の${first.next}${more}。${AI_GO}。`, say: SAY_CONTINUE };
  }
  if (view.issues.some((i) => i.turn === 'them')) {
    return {
      kind: 'say',
      text: '返事待ちです。返事が来たら、その質問のカードの「返事を貼る」で貼ってください（文で送ったものは、文のカードの「この文への返事を貼る」）。',
      say: null,
    };
  }
  return { kind: 'say', text: 'いま、することはありません。', say: null };
}

/**
 * 「論点：あなたの番 2・AI の番 2／返事待ちの質問 5 件」。だれの番は論点の数（論点の一覧の数と同じ）、返事待ちは質問の数（件）。
 * 0 の数は出さない（全部 0 なら空）。AI がどれかの論点を作業しているときは「AI の番 2（作業中 1）」
 */
export function homeCounts(view: View, working: (issue: string) => boolean): string {
  const awaiting = awaitingByParty(view).reduce((n, g) => n + g.items.length, 0);
  const you = view.issues.filter((i) => i.turn === 'you').length;
  const ai = view.issues.filter((i) => i.turn === 'ai');
  const busy = ai.filter((i) => working(i.id)).length;
  const turns = [
    ...(you > 0 ? [`あなたの番 ${you}`] : []),
    ...(ai.length > 0 ? [`AI の番 ${ai.length}${busy > 0 ? `（作業中 ${busy}）` : ''}`] : []),
  ];
  return [
    ...(turns.length > 0 ? [`論点：${turns.join('・')}`] : []),
    ...(awaiting > 0 ? [`返事待ちの質問 ${awaiting} 件`] : []),
  ].join('／');
}

/** いまやること 1 つ（いまのカード） */
export type HomeCard =
  /** あなたの番の論点で、OK 済みの質問を相手に送る（カードの中で コピー → 送り済みにする） */
  | {
      readonly kind: 'send-room';
      readonly issue: ViewIssue;
      readonly party: string;
      readonly qs: readonly { readonly issue: ViewIssue; readonly q: QuestionMessage }[];
    }
  /** あなたの番の論点で、同じ確認先に質問の案が何件か：選んで文を作ってもらう（カードの中で） */
  | {
      readonly kind: 'drafts';
      readonly issue: ViewIssue;
      readonly party: string | null;
      readonly qs: readonly QuestionMessage[];
    }
  /** あなたの番の論点で、相手に出す文を確かめる・送る（ルームの文の吹き出しと同じ部品） */
  | { readonly kind: 'letter'; readonly issue: ViewIssue; readonly m: LetterMessage }
  /** あなたの番の論点を開いて決める（`item` はその質問：「ルームで見る」でそのカードを開く） */
  | { readonly kind: 'room'; readonly issue: ViewIssue; readonly item: string | null }
  /** 相手に出す質問（相手ごと）を送る */
  | { readonly kind: 'send'; readonly out: Outbox }
  /** 返事が遅れている（確認先ごと）：もう一度コピー・ルームで見る（催促するかは人が決める） */
  | { readonly kind: 'nudge'; readonly party: string; readonly replies: readonly LateReply[] }
  /** まだ論点に入っていない質問で、あなたが決めること */
  | { readonly kind: 'unassigned'; readonly text: string }
  /** 提案中のルールを確かめる */
  | { readonly kind: 'rule'; readonly text: string }
  | FactsCard
  /** エージェントに言う（say があればコピー）・待つ */
  | { readonly kind: 'say'; readonly text: string; readonly say: string | null };

/** 論点（null は論点なし）の決まりの候補を確かめる（カードの中で選んで決まりにする） */
export interface FactsCard {
  readonly kind: 'facts';
  readonly issue: ViewIssue | null;
  readonly facts: readonly ViewFact[];
}

/** カードの対象（替わったら、カードを作り直す：前のカードの「コピーした」を次に持ち越さない） */
export function cardKey(card: HomeCard): string {
  switch (card.kind) {
    case 'send-room':
      return `send-room:${card.issue.id}:${card.party}`;
    case 'drafts':
      return `drafts:${card.issue.id}:${card.party ?? ''}:${card.qs.map((q) => q.item).join(',')}`;
    case 'letter':
      return `letter:${card.m.letter}:${card.m.state}`;
    case 'room':
      return `room:${card.issue.id}:${card.item ?? ''}`;
    case 'send':
      return `send:${card.out.party}`;
    case 'nudge':
      return `nudge:${card.party}`;
    case 'facts':
      return `facts:${card.issue?.id ?? ''}:${card.facts.map((f) => f.id).join(',')}`;
    case 'unassigned':
    case 'rule':
    case 'say':
      return `${card.kind}:${card.text}`;
  }
}

/** 論点の中に、あなたが確かめる案（未決の質問の案・結論の案）があるか */
const hasDraft = (issue: ViewIssue): boolean =>
  issue.timeline.some(
    (m) =>
      (m.kind === 'question' && m.state === 'proposed' && isPending(m.itemStatus)) ||
      (m.kind === 'conclusion' && m.state === 'proposed'),
  );

/**
 * いまのカード：いま押すべき 1 つ（`homeStep`）を、カードの中で済ませられる形にする。
 * あなたの番の論点なら、案のまとまり → 確かめる・送る文 → 送るだけの質問 → ルームを開く
 */
export function pickCard(view: View, thinking: boolean): HomeCard {
  const step = homeStep(view, thinking);
  if (step.kind === 'room') {
    const issue = step.issue;
    const drafts = groupTimeline(issue.timeline).find((e) => e.kind === 'drafts');
    if (drafts?.kind === 'drafts') return { kind: 'drafts', issue, party: drafts.party, qs: drafts.qs };
    const letter = issue.timeline.findLast(
      (m): m is LetterMessage => m.kind === 'letter' && (m.state === 'proposed' || m.state === 'approved'),
    );
    if (letter) return { kind: 'letter', issue, m: letter };
    const unsent = view.outbox.flatMap((o) => outboxQuestions(view, o)).filter((u) => u.issue.id === issue.id);
    const party = unsent[0]?.q.party;
    if (!hasDraft(issue) && party) {
      return { kind: 'send-room', issue, party, qs: unsent.filter((u) => u.q.party === party) };
    }
    return { kind: 'room', issue, item: step.item };
  }
  if (step.kind === 'send') {
    const out = view.outbox.find((o) => o.party === step.party) ?? view.outbox[0];
    if (out) return { kind: 'send', out };
  }
  if (step.kind === 'nudge') return { kind: 'nudge', party: step.party, replies: step.replies };
  if (step.kind === 'facts') return step;
  if (step.kind === 'unassigned' || step.kind === 'rule') return { kind: step.kind, text: step.text };
  return { kind: 'say', text: step.kind === 'say' ? step.text : '', say: step.kind === 'say' ? step.say : null };
}

/** ほかのやることに出す、論点に入らないやること（この種類だけ。題） */
export const OTHER_TODO: Partial<Record<ViewTodo['kind'], string>> = {
  rule: 'ルールの案',
  facts: '論点なし',
  internal: '社内で決めることがある',
  assign: '聞く相手を決める',
};

/** ほかのやること：あなたの番のほかの論点・論点に入らないやること・相手に送る行（相手・残りの件数・一部か） */
export interface OtherTodos {
  readonly mine: readonly ViewIssue[];
  readonly loose: readonly ViewTodo[];
  readonly outbox: readonly { readonly party: string; readonly count: number; readonly left: boolean }[];
}

/**
 * カードに入らなかったやること。同じ質問を 2 か所に出さない：カードで扱っている論点・送りは除き、
 * 送る行に入っている論点（送るだけの論点）は論点の行に出さない
 */
export function otherTodos(view: View, card: HomeCard): OtherTodos {
  const shownIssue =
    card.kind === 'room' || card.kind === 'send-room' || card.kind === 'drafts' || card.kind === 'letter'
      ? card.issue.id
      : card.kind === 'facts'
        ? (card.issue?.id ?? null)
        : null;
  // 送る行の相手と件数（カードで扱っている分は除く）
  const outbox = view.outbox.flatMap((o) => {
    if (card.kind === 'send' && o.party === card.out.party) return [];
    if (card.kind === 'letter' && o.party === card.m.party) return [];
    const rest = card.kind === 'send-room' && o.party === card.party ? o.count - card.qs.length : o.count;
    return rest > 0 ? [{ party: o.party, count: rest, left: rest < o.count }] : [];
  });
  const sending = new Set<string>(view.outbox.flatMap((o) => outboxQuestions(view, o).map((u) => u.issue.id)));
  const sendOnly = (id: string) =>
    sending.has(id) && !view.todo.some((t) => t.issue === id && t.kind !== 'send' && t.kind !== 'nudge');
  const mine = view.issues.filter((i) => i.turn === 'you' && i.id !== shownIssue && !sendOnly(i.id));
  const loose = view.todo.filter(
    (t) =>
      t.issue === null &&
      OTHER_TODO[t.kind] &&
      !(card.kind === 'rule' && t.kind === 'rule') &&
      !(card.kind === 'facts' && card.issue === null && t.kind === 'facts') &&
      !(card.kind === 'unassigned' && t.text === card.text),
  );
  return { mine, loose, outbox };
}
