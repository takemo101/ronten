// view から画面に出す値を求める（純粋な関数）。段階・だれの番・次の一手・やり取りの並びは view にあるので、
// ここでは並べ方・絞り方と、画面の言葉への写し方（判断 16：言葉は少なく）だけを決める。

import { questionLine } from '../shared/export';
import { ISSUE_ID, ITEM_ID, type ItemId, type LetterId } from '../shared/ids';
import { clip } from '../shared/labels';
import { plainOf } from '../shared/markdown';
import type { HumanOp, LetterState, Turn, View, ViewIssue, ViewItem, ViewMessage, ViewTodo } from '../shared/model';
import { isKnowledgePhase } from '../shared/progress';
import { isAwaiting, isPending } from '../shared/sending';
import { tagKey } from '../shared/tags';

// ---------- 画面の言葉 ----------

const TURN_TEXT: Readonly<Record<Turn, string>> = {
  you: 'あなたの番',
  ai: 'AI の番',
  them: '返事待ち',
  none: 'やることなし',
};

/**
 * だれの番の表示（「あなたの番」「AI の番」「返事待ち」「やることなし」）。
 * AI の番は、AI がその論点を実際に作業している（`working`）ときだけ「AI が作業中」
 */
export const turnText = (turn: Turn, working: boolean): string =>
  turn === 'ai' && working ? 'AI が作業中' : TURN_TEXT[turn];

/**
 * AI が作業しているか：受信箱を AI に渡して応答を待つ間（`thinking`）だけ。AI が画面を待っているだけでは作業中にしない。
 * `issue` を渡すと、その論点（渡した受信箱が触った論点・答えていない依頼のある論点）か。null は、どれかを作業しているか
 */
export function aiWorkingOn(
  view: View | null,
  thinking: { readonly issues: readonly string[] } | null,
  issue: string | null,
): boolean {
  if (!view || !thinking) return false;
  if (issue === null) return true;
  if (thinking.issues.includes(issue)) return true;
  return view.requests.some(
    (r) => r.answer === null && (r.issue === issue || (r.item !== null && issueOfId(view, r.item)?.issue === issue)),
  );
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase();

/** 空白で区切った語のすべてが、文のどこかにある */
function matchesText(query: string, parts: readonly string[]): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = fold(parts.join('\n'));
  return q.split(/\s+/u).every((word) => hay.includes(word));
}

function issueTexts(issue: ViewIssue): string[] {
  return [
    issue.id,
    issue.title,
    issue.gist,
    issue.next,
    ...issue.tags,
    issue.conclusion?.text ?? '',
    issue.conclusion?.why ?? '',
    ...issue.decided.map((d) => d.text),
    ...issue.items.flatMap((item) => [
      item.id,
      item.text,
      item.draft?.text ?? '',
      ...item.tags,
      ...item.answers.map((a) => a.text),
    ]),
  ];
}

/** 論点に付いたタグの鍵（論点とその質問） */
function issueTagKeys(issue: ViewIssue): Set<string> {
  const keys = new Set(issue.tags.map(tagKey));
  for (const item of issue.items) for (const t of item.tags) keys.add(tagKey(t));
  return keys;
}

const hasTags = (keys: ReadonlySet<string>, tags: readonly string[]): boolean => tags.every((t) => keys.has(tagKey(t)));

// ---------- ルーム（論点のやり取り） ----------

/** 最後のやり取りの時刻（無ければ論点の更新） */
export const lastActivity = (issue: ViewIssue): string => issue.timeline.at(-1)?.at ?? issue.updated;

/** 一覧の段階（6 つの段階を 3 つ＋見直しにまとめる） */
export const STAGES = ['dig', 'decide', 'settled', 'review'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Readonly<Record<Stage, string>> = {
  dig: '深掘り中',
  decide: '結論待ち',
  settled: '確定',
  review: '見直し',
};
const STAGE_OF: Readonly<Record<ViewIssue['phase'], Stage>> = {
  fresh: 'dig',
  digging: 'dig',
  ready: 'decide',
  proposed: 'decide',
  settled: 'settled',
  review: 'review',
};
export const stageOf = (issue: ViewIssue): Stage => STAGE_OF[issue.phase];

/** 一覧の絞り込み（覚えない。開き直したら全部） */
export interface RoomFilter {
  /** だれの番（all はすべて。none は「済」） */
  readonly turn: Turn | 'all';
  /** 段階（空なら全部。複数は「どれか」） */
  readonly stages: readonly Stage[];
  readonly parked: 'include' | 'exclude' | 'only';
  /** タグ（複数は「すべて付いている」） */
  readonly tags: readonly string[];
}

export const NO_ROOM_FILTER: RoomFilter = { turn: 'all', stages: [], parked: 'include', tags: [] };

/** 付いている条件の数（だれの番・段階・保留・タグ） */
export const roomFilterCount = (f: RoomFilter): number =>
  (f.turn === 'all' ? 0 : 1) + f.stages.length + (f.parked === 'include' ? 0 : 1) + f.tags.length;

/** 絞り込みに合うか（`skipTurn` はだれの番を見ない：切り替えの件数を数えるとき） */
function matchesFilter(issue: ViewIssue, f: RoomFilter, skipTurn = false): boolean {
  if (!skipTurn && f.turn !== 'all' && issue.turn !== f.turn) return false;
  if (f.stages.length > 0 && !f.stages.includes(stageOf(issue))) return false;
  const parked = issue.status === 'parked';
  if ((f.parked === 'exclude' && parked) || (f.parked === 'only' && !parked)) return false;
  return hasTags(issueTagKeys(issue), f.tags);
}

/** ルームの一覧：文字で探し・絞り込み、「あなたの番」を先に、あとは最近動いた順 */
export function roomOrder(view: View, query: string, filter: RoomFilter = NO_ROOM_FILTER): ViewIssue[] {
  return view.issues
    .filter((issue) => matchesText(query, issueTexts(issue)) && matchesFilter(issue, filter))
    .sort((a, b) => {
      const you = Number(b.turn === 'you') - Number(a.turn === 'you');
      return you !== 0 ? you : lastActivity(b).localeCompare(lastActivity(a));
    });
}

/** だれの番の切り替えに添える件数（文字・ほかの条件で絞った中で） */
export function turnCounts(view: View, query: string, filter: RoomFilter): Readonly<Record<Turn | 'all', number>> {
  const counts = { all: 0, you: 0, ai: 0, them: 0, none: 0 };
  for (const issue of view.issues) {
    if (!matchesText(query, issueTexts(issue)) || !matchesFilter(issue, filter, true)) continue;
    counts.all += 1;
    counts[issue.turn] += 1;
  }
  return counts;
}

const SIDE_NAME: Readonly<Record<'me' | 'ai', string>> = { me: 'あなた', ai: 'AI' };

/** やり取り 1 件の短い文（一覧の「最後のやり取り」に使う）。AI が書く文は Markdown の記号を外す */
export function messageLine(m: ViewMessage): string {
  switch (m.kind) {
    case 'question':
      return `こちら：${clip(m.text, 30)}`;
    case 'reply':
      return `${m.from ?? '相手'}：${clip(m.text, 30)}`;
    case 'memo':
      return `${SIDE_NAME[m.side]}：${clip(plainOf(m.text), 30)}`;
    case 'decided':
      return `わかっていること：${clip(plainOf(m.text), 26)}`;
    case 'conclusion':
      return `結論${m.state === 'approved' ? '（確定）' : m.state === 'proposed' ? 'の案' : '（却下）'}：${clip(plainOf(m.text), 26)}`;
    case 'request':
      return 'あなた：結論の案を頼んだ';
    case 'message':
      return `AI：${clip(plainOf(m.text), 30)}`;
    case 'letter':
      return m.state === 'requested' ? 'こちら（文）：AI が書いています' : `こちら（文）：${clip(m.text, 26)}`;
    case 'letter_reply':
      return `${m.from}：${clip(m.text, 30)}`;
  }
}

/** 一覧の 2 行目：最後のやり取り（削除した質問のやり取りは飛ばす） */
export function lastLine(issue: ViewIssue): string | null {
  const hidden = new Set(issue.items.flatMap((i) => (i.hidden ? [i.id] : [])));
  const last = issue.timeline.findLast((m) => !((m.kind === 'question' || m.kind === 'reply') && hidden.has(m.item)));
  return last ? messageLine(last) : null;
}

/** どの質問のやり取りか（札に出す ID。質問・返事だけ。文とその返事は、入れた質問ごとに inThread で見る） */
export const threadOf = (m: ViewMessage): string | null =>
  m.kind === 'question' || m.kind === 'reply' ? m.item : null;

/** 質問 item のやり取りに入るか：その質問・返事、その質問を入れた文、その文への返事 */
export function inThread(m: ViewMessage, item: string, letters: ReadonlySet<string>): boolean {
  if (m.kind === 'letter') return m.points.some((p) => p.item === item);
  if (m.kind === 'letter_reply') return letters.has(m.letter);
  return threadOf(m) === item;
}

/**
 * 結論までの進み具合（「送る 1・返事待ち 2」）。結論が確定・案のときは、それを先に言う
 * （確定のあとに追加で聞いている質問は、残りとして添える）
 */
export function roomProgress(issue: ViewIssue): string {
  const questions = issue.timeline.filter((m) => m.kind === 'question');
  const letters = issue.timeline.filter((m) => m.kind === 'letter');
  const count = (state: string) =>
    questions.filter((q) => q.state === state).length + letters.filter((l) => l.state === state).length;
  const awaiting = issue.items.filter(waitingReply).length;
  // 案（質問・相手に出す文）を確かめる・OK したものを送る・AI が書く（質問・文）は、結論より先にすること
  const parts = [
    ['あなたの確認', count('proposed')],
    ['送る', count('approved')],
    ['返事待ち', awaiting],
    ['AI の深掘り', issue.counts.unexplored],
    [
      'AI が書く',
      questions.filter((q) => q.state === 'todo' && isPending(q.itemStatus)).length +
        letters.filter((l) => l.state === 'requested' || l.state === 'rejected').length,
    ],
  ] as const;
  const shown = parts.filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n}`);
  const c = issue.conclusion;
  if (c?.state === 'approved') return shown.length > 0 ? `確定済み・${shown.join('・')}（来たら見直し）` : '確定済み';
  if (c?.state === 'proposed')
    return shown.length > 0 ? `結論の案が出ています・${shown.join('・')}` : '結論の案が出ています';
  if (shown.length > 0) return shown.join('・');
  if (issue.wantConclusion) return 'AI に結論の案を頼みました';
  return '結論を出せます';
}

type Letter = Extract<ViewMessage, { kind: 'letter' }>;

/** 返事を書ける文：送った文（新しい順）で、まだ返事待ちの点があるもの。文に入れた質問は、文への返事で書く */
export const sentLetters = (issue: ViewIssue): Letter[] =>
  issue.timeline
    .filter(
      (m): m is Letter =>
        m.kind === 'letter' && m.state === 'sent' && m.points.some((p) => !p.answered && isPending(p.itemStatus)),
    )
    .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''));

/** 返事先：送った文か、文に入れていない単独の質問 */
export type ReplyTarget = (
  | { readonly kind: 'letter'; readonly id: LetterId }
  | { readonly kind: 'item'; readonly id: ItemId }
) & {
  /** 題・確認先・送った日（ID は出さない） */
  readonly label: string;
  readonly party: string | null;
  /** その文・質問に入れた質問（絞っている質問から選ぶため） */
  readonly items: readonly ItemId[];
};

/**
 * 返事を書ける先：返事待ちの点がある送った文と、返事待ちの単独の質問（送ったもの・社内で決めるもの）。
 * 返事済み（決着・回答あり）の質問は出さない
 */
export function replyChoices(issue: ViewIssue, internalParty: string): ReplyTarget[] {
  const sent = (at: string | null) => (at ? `・${formatDay(at)} に送った` : '');
  return [
    ...sentLetters(issue).map((l) => ({
      kind: 'letter' as const,
      id: l.letter,
      label: `${l.party}への文（${l.points.length} 点）${sent(l.sentAt)}`,
      party: l.party,
      items: l.points.map((p) => p.item),
    })),
    ...issue.items
      .filter((i) => i.letter === null && (waitingReply(i) || (isPending(i.status) && i.party === internalParty)))
      .map((i) => ({
        kind: 'item' as const,
        id: i.id,
        label: `${clip(i.text, 24)}（${i.party ?? '相手'}）${sent(i.askedAt)}`,
        party: i.party,
        items: [i.id],
      })),
  ];
}

/** 質問の札の文（`延滞中は予約できない決まりか K-0004`。ID は後ろ） */
export const itemLabel = (item: string, about: string): string => `${clip(about, 20)} ${item}`;

type Question = Extract<ViewMessage, { kind: 'question' }>;

/** やり取りの並び：1 件ずつか、同じ確認先の質問の案のまとまり（n 点。選んで文を作ってもらう） */
export type TimelineEntry =
  | { readonly kind: 'one'; readonly m: ViewMessage }
  | { readonly kind: 'drafts'; readonly party: string | null; readonly qs: readonly Question[] };

/** まとめる鍵：案のまま・未決の質問（確認先ごと） */
const draftKey = (m: ViewMessage): string | null =>
  m.kind === 'question' && m.state === 'proposed' && isPending(m.itemStatus) ? `d:${m.party ?? ''}` : null;

/**
 * 残りの案：同じ確認先に、この案より新しい文がある（前に何点かを選んで文にした。選ばなかった点は案のまま残る）
 */
export const leftoverDrafts = (issue: ViewIssue, party: string | null, qs: readonly Question[]): boolean => {
  // 案はやり取りの順（古い順）：最後がいちばん新しい
  const last = qs.at(-1)?.at ?? '';
  return issue.timeline.some((m) => m.kind === 'letter' && m.party === party && m.at >= last);
};

// ---------- 質問のスレッド（ルームの左の一覧） ----------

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
  readonly q: Question | null;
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
  if (isAwaiting(item)) return 'waiting';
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
    const q = issue.timeline.find((m): m is Question => m.kind === 'question' && m.item === item.id) ?? null;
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

/** 同じ確認先の案が 2 つ以上なら、1 つのまとまりにする（置く場所は、いちばん新しい点の位置） */
export function groupTimeline(list: readonly ViewMessage[]): TimelineEntry[] {
  const members = new Map<string, Question[]>();
  for (const m of list) {
    const key = draftKey(m);
    if (key === null || m.kind !== 'question') continue;
    const qs = members.get(key);
    if (qs) qs.push(m);
    else members.set(key, [m]);
  }
  const out: TimelineEntry[] = [];
  for (const m of list) {
    const key = draftKey(m);
    const qs = key === null ? undefined : members.get(key);
    if (!qs || qs.length < 2 || m.kind !== 'question') {
      out.push({ kind: 'one', m });
      continue;
    }
    if (qs.at(-1) === m) out.push({ kind: 'drafts', party: m.party, qs });
  }
  return out;
}

/** 単独の質問を送る文（1 件ならその行、何件かなら番号を付けて並べる。相手に出す形） */
export const letterText = (qs: readonly Question[]): string =>
  qs.length === 1 && qs[0]
    ? questionLine(qs[0].text, qs[0].item, qs[0].ext)
    : qs.map((q, i) => `${i + 1}. ${questionLine(q.text, q.item, q.ext)}`).join('\n');

/**
 * 送る前の AI の注意：まだ送っていない質問（items）について、そのどれかが対象（item がそれ、か item が無く本文にその ID）で、
 * at より新しい AI のメッセージの最新。無ければ null
 */
export function sendNote(issue: ViewIssue, items: readonly string[], at: string): string | null {
  let note: string | null = null;
  for (const m of issue.timeline) {
    if (m.kind !== 'message' || m.at < at) continue;
    const about =
      (m.item !== null && items.includes(m.item)) ||
      (m.item === null && splitIds(m.text).some((p) => p.kind === 'id' && items.includes(p.id)));
    if (about) note = m.text;
  }
  return note;
}

/** 確認先ごとに今送るもの（送る対象は shared が決め、view の outbox が ID で持つ） */
export type Outbox = View['outbox'][number];

/** 送りの中の 1 点の質問（論点の吹き出しのあるもの。論点・やり取りの順） */
export function outboxQuestions(view: View, out: Outbox): { readonly issue: ViewIssue; readonly q: Question }[] {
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

/** 文の中の論点・質問の ID（`I-001`・`K-0001`）を見つけて、文と ID に分ける */
export type TextPart = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'id'; readonly id: string };

/** 文の中の論点・質問の ID（shared の ID の形から、行頭・行末の印を外して作る） */
const unanchored = (pattern: RegExp): string => pattern.source.replace(/^\^|\$$/gu, '');
const ID_IN_TEXT = new RegExp(`\\b(${unanchored(ISSUE_ID)}|${unanchored(ITEM_ID)})\\b`, 'gu');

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

// ---------- いま（ホーム） ----------

export const SAY_CONTINUE = '続けて';
/** 画面のサーバーが止まっているときに、エージェントに言うこと */
export const SAY_OPEN = '論点ボードを開いて';

/** 相手に送って、返事を待っている未決の質問（送った印があるか、状態が「返事待ち」） */
const waitingReply = (item: ViewItem): boolean => isPending(item.status) && isAwaiting(item);

export interface AwaitingGroup {
  readonly party: string;
  readonly items: readonly ViewItem[];
}

/** 返事待ちの質問を、聞く相手ごとに（論点の順・未分類は最後） */
export function awaitingByParty(view: View): AwaitingGroup[] {
  const groups = new Map<string, ViewItem[]>();
  const add = (item: ViewItem) => {
    if (!waitingReply(item)) return;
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
  readonly letter: Letter | null;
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
        (m): m is Letter => m.kind === 'letter' && m.letter === item.letter && item.letter !== null,
      ) ?? null;
    const same = letter ? list.find((r) => r.letter?.letter === letter.letter) : undefined;
    if (same) {
      list[list.indexOf(same)] = { ...same, items: [...same.items, item] };
      continue;
    }
    const q = issue?.timeline.find((m): m is Question => m.kind === 'question' && m.item === item.id);
    const text = letter
      ? letter.text
      : q
        ? questionLine(q.text, q.item, q.ext)
        : questionLine(item.text, item.id, item.ext);
    list.push({ issue, letter, items: [item], text });
  }
  return [...groups.entries()].map(([party, replies]) => ({ party, replies }));
}

/** AI の番のとき、AI を進める言い方（「続けて」） */
export const AI_GO = `エージェントに『${SAY_CONTINUE}』と言うと進みます`;

/**
 * AI のすること：AI が動いている（`active`：画面を待っている・受け取って考えている）ときだけ進行形（「AI が書き直し中」）。
 * 動いていなければ「AI の番：〈task〉（エージェントに『続けて』と言うと進みます）」
 */
export const aiDoing = (active: boolean, doing: string, task: string): string =>
  active ? doing : `AI の番：${task}（${AI_GO}）`;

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
  /** エージェントに言う（say があればコピーできる）・待つ */
  | { readonly kind: 'say'; readonly text: string; readonly say: string | null };

/** やること（todo）1 つを、いまのカードにする。保留の論点・見つからない論点は飛ばす */
function todoStep(view: View, t: ViewTodo): HomeStep | null {
  if (t.kind === 'rule') return { kind: 'rule', text: t.text };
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
 * 「あなたの番 2・返事待ち 5 件・AI の番 2」。あなたの番・AI の番は論点の数（ルールの案もあなたの番に数える）、
 * 返事待ちは質問の数（件）。AI がどれかの論点を作業しているときは「AI の番 2（作業中 1）」
 */
export function homeCounts(view: View, working: (issue: string) => boolean): string {
  const awaiting = awaitingByParty(view).reduce((n, g) => n + g.items.length, 0);
  const turn = (t: Turn) => view.issues.filter((i) => i.turn === t);
  const rules = view.todo.filter((t) => t.kind === 'rule').length;
  const ai = turn('ai');
  const busy = ai.filter((i) => working(i.id)).length;
  return `あなたの番 ${turn('you').length + rules}・返事待ち ${awaiting} 件・AI の番 ${ai.length}${busy > 0 ? `（作業中 ${busy}）` : ''}`;
}

// ---------- タグ ----------

export interface TagEntry {
  readonly name: string;
  /** 分類を除いた名前（`業務:承認` → `承認`） */
  readonly label: string;
  readonly issues: number;
  readonly items: number;
}

export interface TagGroup {
  /** `分類:名前` の分類。分類の無いタグは null */
  readonly category: string | null;
  readonly tags: readonly TagEntry[];
}

/** `分類:名前`（全角の `：` も）を分類と名前に分ける */
export function splitTag(name: string): { readonly category: string | null; readonly label: string } {
  const at = name.search(/[:：]/u);
  if (at <= 0 || at === name.length - 1) return { category: null, label: name };
  return { category: name.slice(0, at), label: name.slice(at + 1) };
}

/** タグを分類でまとめる（分類のあるものを先に、分類の無いものを最後に） */
export function tagGroups(tags: View['tags']): TagGroup[] {
  const groups = new Map<string | null, TagEntry[]>();
  for (const t of tags) {
    const { category, label } = splitTag(t.name);
    const entry: TagEntry = { name: t.name, label, issues: t.issues, items: t.items };
    const list = groups.get(category);
    if (list) list.push(entry);
    else groups.set(category, [entry]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'ja')))
    .map(([category, list]) => ({ category, tags: list }));
}

export const sameTag = (a: string, b: string): boolean => tagKey(a) === tagKey(b);

/** 入力したタグ（`,`・`、` で区切れる）を足す。鍵が同じものは足さない */
export function addTags(current: readonly string[], input: string): string[] {
  const out = [...current];
  for (const raw of input.split(/[,、，]/u)) {
    const tag = raw.trim();
    if (tag && !out.some((t) => sameTag(t, tag))) out.push(tag);
  }
  return out;
}

// ---------- ナレッジ ----------

export interface KnowledgeFilter {
  readonly text: string;
  readonly tags: readonly string[];
}

export const NO_KNOWLEDGE_FILTER: KnowledgeFilter = { text: '', tags: [] };

/** ナレッジ：確定・見直しの論点（タグ・文字で絞る） */
export function knowledgeIssues(view: View, filter: KnowledgeFilter): ViewIssue[] {
  return view.issues.filter(
    (issue) =>
      isSettled(issue) &&
      (filter.tags.length === 0 || hasTags(issueTagKeys(issue), filter.tags)) &&
      matchesText(filter.text, issueTexts(issue)),
  );
}

/** 決まったことの図の点：論点（段階・保留・大きさ）か、タグ（その札が付いた論点とつなぐ） */
export type MapNode =
  | {
      readonly kind: 'issue';
      readonly id: string;
      readonly label: string;
      readonly stage: Stage;
      readonly settled: boolean;
      readonly parked: boolean;
      /** 決まったこと＋確認事項の数（点の大きさに使う） */
      readonly weight: number;
    }
  | { readonly kind: 'tag'; readonly id: string; readonly label: string; readonly weight: number };

/** 図の線：論点どうしの関連（派生・前提・関連・置き換え・食い違い）か、タグと論点 */
export interface MapEdge {
  readonly from: number;
  readonly to: number;
  readonly type: ViewIssue['links'][number]['type'] | 'tag';
  readonly note: string;
}

/** 確定した論点（見直し中も、確定した結論を持つ）：ナレッジに入る段階 */
export const isSettled = (issue: ViewIssue): boolean => isKnowledgePhase(issue.phase);

/**
 * 決まったことの図：論点（ID の順）とタグ（名前の順）を点に、関連（派生を含む。view の関連のまま）とタグの付き方を線に
 * （同じ線は 1 本）。`settledOnly` は確定した論点だけ
 */
export function knowledgeMap(view: View, settledOnly: boolean): { nodes: MapNode[]; edges: MapEdge[] } {
  const issues = view.issues.filter((i) => !settledOnly || isSettled(i)).sort((a, b) => a.id.localeCompare(b.id));
  const index = new Map<string, number>();
  const nodes: MapNode[] = [];
  for (const issue of issues) {
    index.set(issue.id, nodes.length);
    nodes.push({
      kind: 'issue',
      id: issue.id,
      label: issue.title,
      stage: stageOf(issue),
      settled: isSettled(issue),
      parked: issue.status === 'parked',
      weight: issue.decided.length + issue.items.length,
    });
  }
  const tagCount = new Map<string, number>();
  for (const issue of issues) for (const t of issue.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  for (const [name, count] of [...tagCount.entries()].sort(([a], [b]) => a.localeCompare(b, 'ja'))) {
    index.set(`tag:${name}`, nodes.length);
    nodes.push({ kind: 'tag', id: `tag:${name}`, label: name, weight: count });
  }

  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  const add = (fromId: string, toId: string, type: MapEdge['type'], note: string) => {
    const from = index.get(fromId);
    const to = index.get(toId);
    const key = `${fromId}>${toId}`;
    if (from === undefined || to === undefined || from === to || seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, type, note });
  };
  for (const issue of issues) {
    for (const l of issue.links) {
      if (l.dir === 'out') add(issue.id, l.issue, l.type, l.note);
      else add(l.issue, issue.id, l.type, l.note);
    }
  }
  for (const issue of issues) for (const t of issue.tags) add(`tag:${t}`, issue.id, 'tag', '');
  return { nodes, edges };
}

// ---------- 小さな表示 ----------

/** 確認先の候補：設定の確認先・社内・使われている確認先 */
export function partyChoices(view: View): string[] {
  const out = [...view.parties];
  const add = (p: string | null) => {
    if (p && !out.includes(p)) out.push(p);
  };
  add(view.internalParty);
  for (const issue of view.issues) for (const item of issue.items) add(item.party);
  for (const item of view.unassigned) add(item.party);
  return out;
}

/** 社内を除いた確認先（相手に出すもの） */
export const outsideParties = (view: View): string[] => partyChoices(view).filter((p) => p !== view.internalParty);

export function linesLabel(lines: readonly [number, number] | null): string {
  if (!lines) return '';
  return lines[0] === lines[1] ? `L${lines[0]}` : `L${lines[0]}–${lines[1]}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026/12/03 14:05`（利用者の時刻） */
export function formatAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `12/3`（短い日付。やり取りの一覧・「送った」の印） */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
