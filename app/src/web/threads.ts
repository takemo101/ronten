// 質問のスレッド（ルームの左「聞くこと」）：質問 1 つ＝スレッド 1 つの状態と札、絞り込み、
// 並び（いまやること順・案のまとまり・済んだもの）、主ボタンを置く 1 つ、文のカードを置く位置。

import { questionLine } from '../shared/export';
import type { ItemId } from '../shared/ids';
import type { LetterState, ViewIssue, ViewItem } from '../shared/model';
import { isPending, wasSent } from '../shared/sending';
import { groupTimeline, type LetterMessage, type QuestionMessage } from './timeline';

/**
 * 質問のスレッドの状態：案（あなたが確かめる）・AI が書いている・未送・返事待ち・答えあり・やめた・社内で決める。
 * 相手に出す文（L-…）に入れた質問は、文の状態に従う：AI が文を書く・文を確かめる・未送（文で送る）。札は質問の札と同じ語
 * （文を書く・確かめるの間は「案」。文のことは添え書きで）。文に入れた質問のカードには主ボタンを出さない（文のカードに主ボタンがある）
 */
export type ThreadStatus =
  | 'draft'
  | 'writing'
  | 'unsent'
  | 'letterWriting'
  | 'letterCheck'
  | 'letterUnsent'
  | 'waiting'
  | 'answered'
  | 'dropped'
  | 'internal';

/** 質問の状態の札（画面のどこでも、この語で言う） */
export const THREAD_LABELS: Readonly<Record<ThreadStatus, string>> = {
  draft: '案',
  writing: '案',
  unsent: '未送',
  letterWriting: '案',
  letterCheck: '案',
  letterUnsent: '未送',
  waiting: '返事待ち',
  answered: '答えあり',
  dropped: 'やめた',
  internal: '社内で決める',
};

/** 質問 1 つ＝スレッド 1 つ：確認事項と、そのやり取りの質問（案・送った質問。文に入れた質問は無い） */
export interface Thread {
  readonly item: ViewItem;
  /** やり取りの質問（無ければ、確認事項の文だけ） */
  readonly q: QuestionMessage | null;
  readonly status: ThreadStatus;
  /** 相手に聞く文（質問の文。無ければ確認事項の文） */
  readonly text: string;
}

/**
 * 状態は確認事項（status・draft・letter・askedAt）から作る（timeline は文に入れた質問の question を出さないため）。
 * `letter` は、その質問を入れた文の状態（文に入れていなければ null）
 */
export function threadStatus(item: ViewItem, letter: LetterState | null, internalParty: string): ThreadStatus {
  if (item.status === 'dropped') return 'dropped';
  if (!isPending(item.status)) return 'answered';
  if (item.party === internalParty) return 'internal';
  if (wasSent(item)) return 'waiting';
  if (item.letter !== null && letter !== null) {
    if (letter === 'sent') return 'waiting';
    if (letter === 'approved') return 'letterUnsent';
    // 別案を頼んだ前の版の文（rejected）も、このまま OK・直す・別案ができる（文を確かめる）
    if (letter === 'proposed' || letter === 'rejected') return 'letterCheck';
    return 'letterWriting';
  }
  // 別案を頼んだ前の版の案（rejected）も、このまま OK できる案
  if (item.draft?.state === 'proposed' || item.draft?.state === 'rejected') return 'draft';
  if (item.draft?.state === 'approved') return 'unsent';
  return 'writing';
}

/** 論点の質問のスレッド（確認事項の順。削除したものも含む：item.hidden） */
export function threadsOf(issue: ViewIssue, internalParty: string): Thread[] {
  const letters = new Map(issue.timeline.flatMap((m) => (m.kind === 'letter' ? [[m.letter, m.state] as const] : [])));
  return issue.items.map((item) => {
    const q = issue.timeline.find((m): m is QuestionMessage => m.kind === 'question' && m.item === item.id) ?? null;
    const letter = item.letter === null ? null : (letters.get(item.letter) ?? null);
    return {
      item,
      q,
      status: threadStatus(item, letter, internalParty),
      text: item.draft?.text ?? q?.text ?? item.text,
    };
  });
}

/** 質問の返事から生まれた追加の質問（`from` がその質問の回答のもの） */
export const derivedFrom = (issue: ViewIssue, item: ViewItem): ViewItem[] =>
  issue.items.filter((i) => i.from !== null && item.answers.some((a) => a.id === i.from));

/** 質問をコピーする文（相手に出す形。ID と、相手の道具の参照を添える） */
export const questionCopyText = (t: Thread): string =>
  t.q ? questionLine(t.q.text, t.item.id, t.q.ext) : questionLine(t.item.text, t.item.id, t.item.ext);

/** 別案を頼んだ案（AI が書き直すのを待つ。AI が書いているものと同じ順に置き、主ボタンにしない） */
export const redrafting = (t: Thread): boolean => t.status === 'draft' && t.item.draft?.state === 'rejected';

/** 一覧の絞り込みの札（すべて・案・返事待ち・答えあり） */
export type ThreadFilter = 'all' | 'draft' | 'waiting' | 'answered';

export const inFilter = (t: Thread, filter: ThreadFilter): boolean =>
  filter === 'all' ||
  (filter === 'draft' &&
    (t.status === 'draft' || t.status === 'writing' || t.status === 'letterWriting' || t.status === 'letterCheck')) ||
  (filter === 'waiting' && t.status === 'waiting') ||
  (filter === 'answered' && t.status === 'answered');

/** カードに主ボタンがあるか（ある状態のうち、先頭のものだけを塗る） */
const hasAction = (t: Thread): boolean =>
  t.status === 'draft' ||
  (t.status === 'unsent' && t.item.party !== null) ||
  t.status === 'waiting' ||
  t.status === 'internal';

/** 主ボタンを先に置く状態（あなたがすぐできること → 相手の返事しだいのこと） */
const LEAD_ORDER: readonly ThreadStatus[] = ['draft', 'unsent', 'internal', 'waiting'];

/**
 * 一覧の並び（いまやること順）：案 → 確かめる文 → 送る（未送）→ 社内で決める（あなたがすぐ書ける）→ 返事待ち → AI が書いている → 済んだもの。
 * 同じ順位のあいだは確認事項の順
 */
const RANK: Readonly<Record<ThreadStatus, number>> = {
  draft: 0,
  letterCheck: 1,
  unsent: 2,
  letterUnsent: 2,
  internal: 3,
  waiting: 4,
  writing: 5,
  letterWriting: 5,
  answered: 6,
  dropped: 7,
};

/** 済んだ質問（一覧の最後に畳む） */
const isDone = (t: Thread): boolean => t.status === 'answered' || t.status === 'dropped';

const rank = (t: Thread): number => (redrafting(t) ? RANK.writing : RANK[t.status]);

/** 同じ確認先の案（2 点以上）のまとまり：見出し・その案のカード（絞り込みに合うもの）・選ぶ操作 */
export interface DraftBand {
  readonly party: string | null;
  readonly items: readonly ItemId[];
  readonly qs: readonly QuestionMessage[];
  readonly cards: readonly Thread[];
}

/** 聞くことの一覧の並び */
export interface ThreadLayout {
  /** 削除していないスレッド（絞り込みの件数はこの中で数える） */
  readonly shown: readonly Thread[];
  /** 削除したスレッド（一覧の最後の「削除した質問」） */
  readonly hidden: readonly Thread[];
  /** 絞り込みに合うスレッド（開いているカードは、合わなくても出す） */
  readonly list: readonly Thread[];
  /** 案のまとまり（一覧の先頭。「すべて」「案」で絞ったときだけ） */
  readonly bands: readonly DraftBand[];
  /** 案のまとまりに入る質問（カードに「この質問で OK」を出さず、文に入れるかのチェックを出す） */
  readonly grouped: ReadonlySet<string>;
  /** まだ済んでいないもの（いまやること順） */
  readonly doing: readonly Thread[];
  /** 済んだもの（最後に畳む） */
  readonly done: readonly Thread[];
  /** 文のカードを、その上に置く質問（質問の ID → 文） */
  readonly letterBefore: ReadonlyMap<string, LetterMessage>;
  /**
   * 主ボタンを置く 1 つ（置いてよいときに）：`group`（先頭の案のまとまり）・`letter:L-…`・`item:K-…`。
   * 選ぶまとまり → 確かめる・送る文 → 開いたカード → 先にすること（案 → 未送 → 社内 → 返事待ち）の先頭
   */
  readonly lead: string;
}

/**
 * 聞くことの一覧を並べる。`opened` は開いているカード、`aiItem` は AI に頼む対象の質問
 * （どちらも、済んでいても畳まない）
 */
export function layoutThreads(
  issue: ViewIssue,
  internalParty: string,
  at: { readonly filter: ThreadFilter; readonly opened: string | null; readonly aiItem: string | null },
): ThreadLayout {
  const { filter, opened, aiItem } = at;
  const threads = threadsOf(issue, internalParty);
  const shown = threads.filter((t) => !t.item.hidden);
  const hidden = threads.filter((t) => t.item.hidden);
  const list = shown.filter((t) => inFilter(t, filter) || t.item.id === opened);
  const groups = groupTimeline(issue.timeline).flatMap((e) =>
    e.kind === 'drafts' ? [{ party: e.party, items: e.qs.map((q) => q.item), qs: e.qs }] : [],
  );
  const grouped = new Set<string>(groups.flatMap((g) => g.items));
  // 案のまとまり（見出し・その案のカード・選ぶ操作）は一覧の先頭に、カードと隣り合わせで置く
  const bands = (filter === 'all' || filter === 'draft' ? groups : []).map((g) => ({
    ...g,
    cards: g.items.flatMap((id) => list.filter((t) => t.item.id === id)),
  }));
  const inBands = new Set(bands.flatMap((g) => g.cards.map((t) => t.item.id)));
  const keep = (t: Thread) => t.item.id === opened || t.item.id === aiItem;
  const rest = list.filter((t) => !inBands.has(t.item.id));
  const doing = rest.filter((t) => !isDone(t) || keep(t)).sort((a, b) => rank(a) - rank(b));
  const done = rest.filter((t) => isDone(t) && !keep(t));
  const letters = issue.timeline.filter((m): m is LetterMessage => m.kind === 'letter');

  const actionable = letters.find(
    (l) =>
      (l.state === 'proposed' || l.state === 'approved') &&
      l.points.some((p) => list.some((t) => t.item.id === p.item)),
  );
  const canLead = (t: Thread) => hasAction(t) && !grouped.has(t.item.id) && !redrafting(t);
  const openThread = list.find((t) => t.item.id === opened && canLead(t));
  const first = LEAD_ORDER.flatMap((s) => doing.filter((t) => t.status === s && canLead(t)))[0];
  const lead = bands[0]
    ? 'group'
    : actionable
      ? `letter:${actionable.letter}`
      : `item:${(openThread ?? first)?.item.id ?? ''}`;

  // 文は、その文に入れた点のうち、一覧で最初に出るカードの上に置く（済んだ質問の中でも）
  const letterBefore = new Map<string, LetterMessage>();
  const order = [...bands.flatMap((g) => g.cards), ...doing, ...done];
  for (const l of letters) {
    const place = order.find((t) => l.points.some((p) => p.item === t.item.id));
    if (place && !letterBefore.has(place.item.id)) letterBefore.set(place.item.id, l);
  }
  return { shown, hidden, list, bands, grouped, doing, done, letterBefore, lead };
}
