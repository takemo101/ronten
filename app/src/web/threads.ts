// 質問のスレッド（ルームの左「聞くこと」）：質問 1 つ＝スレッド 1 つの状態と札、絞り込み、
// 並び（いまやること順・案のまとまり・文のまとまり・済んだもの）、主ボタンを置く 1 つ。
// 相手に出す文（L-…）に入れた質問は、文のカードの中だけに出す（質問のカードにしない。数えるのも文で 1 つ）。

import { questionLine } from '../shared/export';
import type { ItemId } from '../shared/ids';
import type { LetterState, ViewIssue, ViewItem } from '../shared/model';
import { isPending, wasSent } from '../shared/sending';
import { groupTimeline, type LetterMessage, type QuestionMessage } from './timeline';

/**
 * 質問のスレッドの状態：案（あなたが確かめる）・AI が書いている・未送・返事待ち・答えあり・やめた・社内で決める。
 * 相手に出す文（L-…）に入れた質問は、文の状態に従う：AI が文を書く・文を確かめる・未送（文で送る）。札は質問の札と同じ語
 * （文を書く・確かめるの間は「案」）。文に入れた質問は文のカードの中に出し、主ボタンは文のカードに 1 つ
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
      text: plainQuestion(item.draft?.text ?? q?.text ?? item.text),
    };
  });
}

/** 質問の返事から生まれた追加の質問（`from` がその質問の回答のもの） */
export const derivedFrom = (issue: ViewIssue, item: ViewItem): ViewItem[] =>
  issue.items.filter((i) => i.from !== null && item.answers.some((a) => a.id === i.from));

/**
 * 質問の文は相手にそのまま渡す平文：AI が書いた Markdown の強調・コードの記号（`**`・`__`・`` ` ``）を外す
 */
export const plainQuestion = (text: string): string => text.replace(/\*\*|__|`/gu, '');

/** 質問をコピーする文（相手に出す形。ID と、相手の道具の参照を添える） */
export const questionCopyText = (t: Thread): string => questionLine(t.text, t.item.id, t.q ? t.q.ext : t.item.ext);

/** 別案を頼んだ案（AI が書き直すのを待つ。AI が書いているものと同じ順に置き、主ボタンにしない） */
export const redrafting = (t: Thread): boolean => t.status === 'draft' && t.item.draft?.state === 'rejected';

/** 一覧の絞り込み：すべてと、カードの札と同じ語（値は札の状態の名前） */
export type ThreadFilter = 'all' | 'draft' | 'unsent' | 'internal' | 'waiting' | 'answered' | 'dropped';

/** 絞り込みの並び（すべての後ろ。札の語は `THREAD_LABELS`）。主な札（`THREAD_MAIN`）はいつも出して 0 件は薄く、まれな札はあるときだけ */
export const THREAD_FILTERS: readonly Exclude<ThreadFilter, 'all'>[] = [
  'draft',
  'unsent',
  'internal',
  'waiting',
  'answered',
  'dropped',
];

/** 主な札（0 件でも出す）。未送・社内で決める・やめたは、まれな札 */
export const THREAD_MAIN: ReadonlySet<ThreadFilter> = new Set(['all', 'draft', 'waiting', 'answered']);

/** 状態がどの絞り込みに入るか（カードの札と同じ語のもの） */
const FILTER_OF: Readonly<Record<ThreadStatus, Exclude<ThreadFilter, 'all'>>> = {
  draft: 'draft',
  writing: 'draft',
  letterWriting: 'draft',
  letterCheck: 'draft',
  unsent: 'unsent',
  letterUnsent: 'unsent',
  internal: 'internal',
  waiting: 'waiting',
  answered: 'answered',
  dropped: 'dropped',
};

export const inFilter = (t: Thread, filter: ThreadFilter): boolean =>
  filter === 'all' || FILTER_OF[t.status] === filter;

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

/** 一覧の 1 行：質問のカードか、相手に出す文のカード（その文に入れた質問を中に持つ） */
export type ThreadRow =
  | { readonly kind: 'thread'; readonly t: Thread }
  | { readonly kind: 'letter'; readonly m: LetterMessage; readonly points: readonly Thread[] };

/** 行に入っている質問 */
const rowThreads = (r: ThreadRow): readonly Thread[] => (r.kind === 'thread' ? [r.t] : r.points);

/** 聞くことの一覧の並び */
export interface ThreadLayout {
  /** 削除したスレッド（一覧の最後の「削除した質問」） */
  readonly hidden: readonly Thread[];
  /** 効いている絞り込み（選んだ絞り込みが 0 件になったら「すべて」） */
  readonly filter: ThreadFilter;
  /** 絞り込みごとの行の数（文は、入れた質問の数によらず 1 つ。削除したものは数えない） */
  readonly counts: Readonly<Record<ThreadFilter, number>>;
  /** 絞り込みに合う行が無い（開いているカードは、合わなくても出す） */
  readonly empty: boolean;
  /** 案のまとまり（一覧の先頭。「すべて」「案」で絞ったときだけ） */
  readonly bands: readonly DraftBand[];
  /** 案のまとまりに入る質問（カードに「この質問で OK」を出さず、文に入れるかのチェックを出す） */
  readonly grouped: ReadonlySet<string>;
  /** まだ済んでいないもの（いまやること順） */
  readonly doing: readonly ThreadRow[];
  /** 済んだもの（最後に畳む） */
  readonly done: readonly ThreadRow[];
  /**
   * 主ボタンを置く 1 つ（置いてよいときに）：`group`（先頭の案のまとまり）・`letter:L-…`・`item:K-…`。
   * 選ぶまとまり → 確かめる・送る文 → 開いたカード → 先にすること（案 → 未送 → 社内 → 返事待ち）の先頭
   */
  readonly lead: string;
}

/**
 * 聞くことの一覧を並べる。`opened` は開いているカード（文の中の質問も）、`aiItem` は AI に頼む対象の質問
 * （どちらも、済んでいても畳まない）
 */
export function layoutThreads(
  issue: ViewIssue,
  internalParty: string,
  at: { readonly filter: ThreadFilter; readonly opened: string | null; readonly aiItem: string | null },
): ThreadLayout {
  const { opened, aiItem } = at;
  const threads = threadsOf(issue, internalParty);
  const hidden = threads.filter((t) => t.item.hidden);
  // 文に入れた質問は、その文の行にまとめる（文の行は、最初の質問の位置に）
  const letterOf = new Map(issue.timeline.flatMap((m) => (m.kind === 'letter' ? [[m.letter, m] as const] : [])));
  const members = new Map<string, Thread[]>();
  const rows: ThreadRow[] = [];
  for (const t of threads) {
    if (t.item.hidden) continue;
    const m = t.item.letter === null ? undefined : letterOf.get(t.item.letter);
    if (!m) {
      rows.push({ kind: 'thread', t });
      continue;
    }
    const points = members.get(m.letter);
    if (points) points.push(t);
    else {
      const first = [t];
      members.set(m.letter, first);
      rows.push({ kind: 'letter', m, points: first });
    }
  }
  const count = (f: ThreadFilter) => rows.filter((r) => rowThreads(r).some((t) => inFilter(t, f))).length;
  const counts: Record<ThreadFilter, number> = {
    all: rows.length,
    draft: count('draft'),
    unsent: count('unsent'),
    internal: count('internal'),
    waiting: count('waiting'),
    answered: count('answered'),
    dropped: count('dropped'),
  };
  const filter = counts[at.filter] > 0 ? at.filter : 'all';
  const list = rows.filter((r) => rowThreads(r).some((t) => inFilter(t, filter) || t.item.id === opened));

  const groups = groupTimeline(issue.timeline).flatMap((e) =>
    e.kind === 'drafts' ? [{ party: e.party, items: e.qs.map((q) => q.item), qs: e.qs }] : [],
  );
  const grouped = new Set<string>(groups.flatMap((g) => g.items));
  // 案のまとまり（見出し・その案のカード・選ぶ操作）は一覧の先頭に、カードと隣り合わせで置く
  const bands = (filter === 'all' || filter === 'draft' ? groups : []).map((g) => ({
    ...g,
    cards: g.items.flatMap((id) => list.flatMap((r) => (r.kind === 'thread' && r.t.item.id === id ? [r.t] : []))),
  }));
  const inBands = new Set(bands.flatMap((g) => g.cards.map((t) => t.item.id)));
  const keep = (r: ThreadRow) => rowThreads(r).some((t) => t.item.id === opened || t.item.id === aiItem);
  const finished = (r: ThreadRow) => rowThreads(r).every(isDone);
  // 文の行の順位は、まだ済んでいない質問のうち先のもの
  const rowRank = (r: ThreadRow) => {
    const ts = rowThreads(r);
    const open = ts.filter((t) => !isDone(t));
    return Math.min(...(open.length > 0 ? open : ts).map(rank));
  };
  const rest = list.filter((r) => !(r.kind === 'thread' && inBands.has(r.t.item.id)));
  const doing = rest.filter((r) => !finished(r) || keep(r)).sort((a, b) => rowRank(a) - rowRank(b));
  const done = rest.filter((r) => finished(r) && !keep(r));

  const actionable = doing.find((r) => r.kind === 'letter' && (r.m.state === 'proposed' || r.m.state === 'approved'));
  const cards = (rs: readonly ThreadRow[]) => rs.flatMap((r) => (r.kind === 'thread' ? [r.t] : []));
  const canLead = (t: Thread) => hasAction(t) && !grouped.has(t.item.id) && !redrafting(t);
  const openThread = cards(list).find((t) => t.item.id === opened && canLead(t));
  const first = LEAD_ORDER.flatMap((s) => cards(doing).filter((t) => t.status === s && canLead(t)))[0];
  const lead = bands[0]
    ? 'group'
    : actionable?.kind === 'letter'
      ? `letter:${actionable.m.letter}`
      : `item:${(openThread ?? first)?.item.id ?? ''}`;

  return { hidden, filter, counts, empty: list.length === 0, bands, grouped, doing, done, lead };
}
