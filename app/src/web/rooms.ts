// 論点の一覧（ルームの一覧）：結論の進み具合のまとめ・絞り込み・並び・最後のやり取りの短い文・結論までの進み具合・札（手当てが要ること）。
// ルームの頭と「詳しく」の状態の 1 行（結論の進み具合・次の一手）と、ルームのやり取りの履歴の中の変化の記録（往復ごと）。

import { clip, MESSAGE_CHANGE } from '../shared/labels';
import { plainOf } from '../shared/markdown';
import type { FlagType, Turn, View, ViewFlag, ViewIssue, ViewItem, ViewMessage } from '../shared/model';
import { isAwaiting, isPending } from '../shared/sending';
import { titledText, withoutSelf } from './idText';
import { hasAllTags, matchesQuery } from './search';

/** 最後のやり取りの時刻（無ければ論点の更新） */
export const lastActivity = (issue: ViewIssue): string => issue.timeline.at(-1)?.at ?? issue.updated;

/**
 * 一覧の結論の進み具合（6 つの段階を、結論の言葉 4 つにまとめる：まだ・案・確定・見直し）。段階の名前（未着手・深掘り中・結論待ち）は
 * 画面に出さない（図では形で示す）
 */
export const STAGES = ['dig', 'decide', 'settled', 'review'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Readonly<Record<Stage, string>> = {
  dig: 'まだ',
  decide: '案',
  settled: '確定',
  review: '見直し',
};
const STAGE_OF: Readonly<Record<ViewIssue['phase'], Stage>> = {
  fresh: 'dig',
  digging: 'dig',
  ready: 'dig',
  proposed: 'decide',
  settled: 'settled',
  review: 'review',
};

export const stageOf = (issue: ViewIssue): Stage => STAGE_OF[issue.phase];

/** 1 つで読める言い方（ルームの頭・詳しく・図の点と小窓）。結論がまだの保留は「保留」だけ、ほかは「・保留」を添える */
const STAGE_TEXT: Readonly<Record<Stage, string>> = {
  dig: '結論はまだ',
  decide: '結論の案',
  settled: '確定',
  review: '見直し',
};

export const stageWords = (stage: Stage, parked: boolean): string => {
  if (!parked) return STAGE_TEXT[stage];
  return stage === 'dig' ? '保留' : `${STAGE_TEXT[stage]}・保留`;
};

export const stageText = (issue: ViewIssue): string => stageWords(stageOf(issue), issue.status === 'parked');

/** 次の一手の文（画面の言い方：中の ID（「D-0001 を置き換える」など）は題に読み替える） */
export const nextText = (view: View, issue: ViewIssue): string => titledText(view, issue.next);

/**
 * 次の一手（出すときだけ）。だれの番が無い（やることなし）論点の次の一手は「確定」「保留中」で、結論の進み具合の言い直しなので出さない
 * （そのときは、だれの番の印の代わりに結論の進み具合を出す）
 */
export const nextStep = (view: View, issue: ViewIssue): string | null =>
  issue.turn === 'none' ? null : nextText(view, issue);

/** 経緯の往復 1 つ分（同じ往復・同じ人の記録をまとめる。文は起きた順） */
export interface LogRound {
  readonly key: string;
  readonly round: number;
  readonly by: ViewIssue['log'][number]['by'];
  /** いちばん新しい記録の時刻 */
  readonly at: string;
  readonly texts: readonly string[];
}

/** 論点の変化の記録（古い順）。AI のメッセージ（「メッセージ：…」）は、やり取りの履歴に吹き出しで出るので除く */
export const issueLog = (issue: ViewIssue): ViewIssue['log'] =>
  issue.log.filter((l) => !l.text.startsWith(MESSAGE_CHANGE));

/** 論点の変化の記録の、新しい `count` 件を、新しい順の往復ごとにまとめる（文の頭の、この論点自身の ID と題は外す） */
export function logRounds(issue: ViewIssue, count: number): LogRound[] {
  const rounds: { key: string; round: number; by: LogRound['by']; at: string; texts: string[] }[] = [];
  const log = issueLog(issue);
  for (const l of log.slice(Math.max(0, log.length - count)).reverse()) {
    const text = withoutSelf(issue.id, l.text);
    const last = rounds.at(-1);
    if (last && last.round === l.round && last.by === l.by) last.texts.unshift(text);
    else rounds.push({ key: `${l.round}:${rounds.length}`, round: l.round, by: l.by, at: l.at, texts: [text] });
  }
  return rounds;
}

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
  return hasAllTags(issue, f.tags);
}

/** ルームの一覧：文字で探し・絞り込み、「あなたの番」を先に、あとは最近動いた順 */
export function roomOrder(view: View, query: string, filter: RoomFilter = NO_ROOM_FILTER): ViewIssue[] {
  return view.issues
    .filter((issue) => matchesQuery(issue, query) && matchesFilter(issue, filter))
    .sort((a, b) => {
      const you = Number(b.turn === 'you') - Number(a.turn === 'you');
      return you !== 0 ? you : lastActivity(b).localeCompare(lastActivity(a));
    });
}

/** だれの番の切り替えに添える件数（文字・ほかの条件で絞った中で） */
export function turnCounts(view: View, query: string, filter: RoomFilter): Readonly<Record<Turn | 'all', number>> {
  const counts = { all: 0, you: 0, ai: 0, them: 0, none: 0 };
  for (const issue of view.issues) {
    if (!matchesQuery(issue, query) || !matchesFilter(issue, filter, true)) continue;
    counts.all += 1;
    counts[issue.turn] += 1;
  }
  return counts;
}

const SIDE_NAME: Readonly<Record<'me' | 'ai', string>> = { me: 'あなた', ai: 'AI' };

/** やり取り 1 件の短い文（一覧の「最後のやり取り」に使う）。AI が書く文は Markdown の記号を外し、中の ID は題に読み替える */
export function messageLine(view: View, m: ViewMessage): string {
  const plain = (text: string) => titledText(view, plainOf(text));
  switch (m.kind) {
    case 'question':
      return `こちら：${clip(m.text, 30)}`;
    case 'reply':
      return `${m.from ?? '相手'}：${clip(m.text, 30)}`;
    case 'memo':
      return `${SIDE_NAME[m.side]}：${clip(plain(m.text), 30)}`;
    case 'decided':
      return `わかってきたこと：${clip(plain(m.text), 26)}`;
    case 'conclusion':
      return `結論${m.state === 'approved' ? '（確定）' : m.state === 'proposed' ? 'の案' : '（却下）'}：${clip(plain(m.text), 26)}`;
    case 'want_conclusion':
      return 'あなた：結論の案を頼んだ';
    case 'message':
      return `AI：${clip(plain(m.text), 30)}`;
    case 'letter':
      return m.state === 'requested' ? 'こちら（文）：AI が書いています' : `こちら（文）：${clip(m.text, 26)}`;
    case 'letter_reply':
      return `${m.from}：${clip(m.text, 30)}`;
  }
}

/** 一覧の 2 行目：最後のやり取り（削除した質問のやり取りと、人が取り消した返事は飛ばす） */
export function lastLine(view: View, issue: ViewIssue): string | null {
  const hidden = new Set(issue.items.flatMap((i) => (i.hidden ? [i.id] : [])));
  const last = issue.timeline.findLast(
    (m) =>
      !((m.kind === 'question' || m.kind === 'reply') && hidden.has(m.item)) &&
      !((m.kind === 'reply' || m.kind === 'letter_reply') && m.withdrawn),
  );
  return last ? messageLine(view, last) : null;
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
  const awaiting = issue.items.filter(isAwaiting).length;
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

// ---------- 札（手当てが要ること） ----------

/** 札の並び：人が決めること（食い違い・重複）→ 見直し → 前提が古い → 放置 → だれ待ち不明 */
const FLAG_ORDER: readonly FlagType[] = ['conflict', 'duplicate', 'review', 'outdated', 'stale', 'no_owner'];

/**
 * 論点の札（AI の札と機械の札）を並べる。見直しのときの「前提が古い」は、見直しの理由に入っているので出さない
 */
export function issueFlagList(issue: ViewIssue): ViewFlag[] {
  const all = [...issue.flags, ...issue.autoFlags];
  const review = all.some((f) => f.type === 'review');
  return all
    .filter((f) => !(review && f.type === 'outdated'))
    .sort((a, b) => FLAG_ORDER.indexOf(a.type) - FLAG_ORDER.indexOf(b.type));
}

/** 一覧の行の札（同じ種類は 1 つ） */
export const rowFlags = (issue: ViewIssue): FlagType[] => [...new Set(issueFlagList(issue).map((f) => f.type))];

/** ルームの頭の札：だれ待ち不明は出さない（その質問のカードが「聞く相手」を出す） */
export const roomFlags = (issue: ViewIssue): ViewFlag[] => issueFlagList(issue).filter((f) => f.type !== 'no_owner');

/** 札ごとの、何をすればよいかの短い案内（見直しは、AI の番の「次」が言うので無し） */
export const FLAG_HINTS: Readonly<Partial<Record<FlagType, string>>> = {
  conflict: 'どちらを採るか決める',
  duplicate: 'まとめるか AI に頼む',
  stale: '進めるか、保留にする',
  outdated: '根拠を確かめる',
};

/**
 * 質問の札（カード・未分類の行）。だれ待ち不明は、聞く相手を選ぶ欄か「聞く相手は未定」を出している所（`ownerShown`）では出さない
 */
export const itemFlags = (item: ViewItem, ownerShown: boolean): FlagType[] =>
  item.autoFlags.flatMap((f) => (f.type === 'no_owner' && ownerShown ? [] : [f.type]));
