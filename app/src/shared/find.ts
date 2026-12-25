// CLI の `find <語…>`：発言・問い・AI の解説・下書き・メモ・論点・スレッド・決定・資料（本文まで）を言葉で探す（AI が読む。ID つき）。
// 語のそろえ方は画面の絞り込みと同じ（search.ts）。並びは 題に当たったもの → 決定 → 論点・スレッド（題のほか）→ 発言 → 資料の本文、
// それぞれ新しい順。削除したもの（ゴミ箱の論点・スレッド・発言・資料と、削除した論点の決定）と、取り下げた決定の案・
// まとめて閉じた論点は、頼まれたときだけ（--deleted）。
import { idNumber, requirementLabel } from './ids';
import { DECISION_STATE_LABELS, sourceLabel } from './labels';
import type { MessageKind, State } from './model';
import type { MaterialReader } from './ops/context';
import { fail, ok, type Result } from './result';
import { foldForSearch, hasAllWords, searchWords } from './search';
import { instantOf, zonedTime } from './timezone';
import { messageGone } from './trash';
import { supersededMap } from './view';

export type FindKind = 'issue' | 'thread' | 'decision' | 'material' | MessageKind;

export interface FindRef {
  readonly id: string;
  readonly title: string;
}

export interface FindHit {
  readonly id: string;
  readonly kind: FindKind;
  /** どこにあるか（論点・スレッド。スレッドは出どころつき） */
  readonly where: {
    readonly issue: FindRef | null;
    readonly thread: (FindRef & { readonly source: string }) | null;
  };
  /** 発言者の名前（メッセージだけ。名簿に無い名前はそのまま、名簿に無いあなたの問い・メモは「あなた」、AI の文は「AI」） */
  readonly by: string | null;
  readonly at: string | null;
  /** 当たった所の前後 */
  readonly snippet: string;
  /** 画面でそこを開く URL（link を渡したとき。画面に出ていないものには付かない） */
  readonly url?: string;
  /** 決定の状態（決定だけ）と要件の番号（確定したものだけ） */
  readonly state?: string;
  readonly requirement?: string;
  /** 削除したもの・取り下げた決定の案・まとめて閉じた論点（--deleted のときだけ出る） */
  readonly deleted?: true;
}

export interface FindResult {
  readonly words: readonly string[];
  /** 当たった数（limit で切る前） */
  readonly total: number;
  readonly hits: readonly FindHit[];
}

export interface FindOptions {
  readonly materials: MaterialReader;
  /** 案件のタイムゾーン（設定の timezone）：新しい順に比べる・日時を書く */
  readonly timezone: string;
  readonly limit: number;
  readonly deleted: boolean;
  /** ID → 画面の URL（placeLink.ts の linker。画面のサーバーが動いていなければ省く） */
  readonly link?: (id: string) => string | undefined;
}

export const FIND_LIMIT = 20;

/** 並びの組：題に当たった → 決定 → 論点・スレッド（題のほか）→ 発言 → 資料の本文 */
const GROUP = { title: 0, decision: 1, record: 2, message: 3, body: 4 } as const;
type Group = (typeof GROUP)[keyof typeof GROUP];

interface Candidate {
  readonly hit: Omit<FindHit, 'snippet' | 'url'>;
  /** 題（論点・スレッド・資料。当たれば先に並ぶ） */
  readonly title: string | null;
  /** 当たった所を切り出す文（題のあとに見る） */
  readonly texts: readonly string[];
  /** 探す先にだけ入れる文（発言者の名前・相手・要件の番号） */
  readonly extra: readonly string[];
  readonly group: Group;
}

const SNIPPET_BEFORE = 20;
const SNIPPET_AFTER = 60;

/** 1 文字ずつそろえ、そろえた文の位置 → 元の文の位置の表を作る（NFKC で字の数が変わっても、元の文から切り出す） */
function foldedWithOrigin(text: string): { readonly folded: string; readonly origin: readonly number[] } {
  let folded = '';
  const origin: number[] = [];
  let at = 0;
  for (const ch of text) {
    const f = foldForSearch(ch);
    folded += f;
    for (let i = 0; i < f.length; i++) origin.push(at);
    at += ch.length;
  }
  return { folded, origin };
}

/** 語の当たった所の前後（短い文は全体）。1 文字ずつのそろえでは見つからない語（濁点の合成など）は、文の頭から */
function snippetOf(text: string, words: readonly string[]): string {
  if (text.length <= SNIPPET_BEFORE + SNIPPET_AFTER) return text.replace(/\s+/gu, ' ').trim();
  const { folded, origin } = foldedWithOrigin(text);
  let pos = -1;
  let len = 0;
  for (const word of words) {
    const i = folded.indexOf(word);
    if (i >= 0 && (pos < 0 || i < pos)) {
      pos = i;
      len = word.length;
    }
  }
  const start = pos < 0 ? 0 : (origin[pos] ?? 0);
  const end = pos < 0 ? 0 : (origin[pos + len - 1] ?? start) + 1;
  const from = Math.max(0, start - SNIPPET_BEFORE);
  const to = Math.min(text.length, Math.max(end, start) + SNIPPET_AFTER);
  const cut = text.slice(from, to).replace(/\s+/gu, ' ').trim();
  return `${from > 0 ? '…' : ''}${cut}${to < text.length ? '…' : ''}`;
}

/** 当たった語の多い文（同じなら前のもの）を切り出す */
function bestText(texts: readonly string[], words: readonly string[]): string {
  let best = texts[0] ?? '';
  let most = -1;
  for (const text of texts) {
    const hay = foldForSearch(text);
    const n = words.filter((w) => hay.includes(w)).length;
    if (n > most) {
      best = text;
      most = n;
    }
  }
  return best;
}

function candidates(state: State, opts: FindOptions): Candidate[] {
  const issueRef = (id: string | null): FindRef | null => {
    const issue = id === null ? undefined : state.issues[id];
    return issue ? { id: issue.id, title: issue.title } : null;
  };
  const threadRef = (id: string | null) => {
    const t = id === null ? undefined : state.threads[id];
    return t ? { id: t.id, title: t.about, source: sourceLabel(t) } : null;
  };
  const nameOf = (id: string): string => state.people[id]?.name ?? id;
  const deletedMark = (deleted: boolean) => (deleted ? { deleted: true as const } : {});
  const out: Candidate[] = [];

  for (const issue of Object.values(state.issues)) {
    const deleted = issue.status === 'closed' || issue.deleted !== null;
    if (deleted && !opts.deleted) continue;
    out.push({
      hit: {
        id: issue.id,
        kind: 'issue',
        where: { issue: null, thread: null },
        by: null,
        at: issue.updated,
        ...deletedMark(deleted),
      },
      title: issue.title,
      texts: [...(issue.chapter ? [`章：${issue.chapter}`] : []), ...(issue.conclusion ? [issue.conclusion.text] : [])],
      extra: [],
      group: GROUP.record,
    });
  }

  for (const t of Object.values(state.threads)) {
    const deleted = t.deleted !== null;
    if (deleted && !opts.deleted) continue;
    out.push({
      hit: {
        id: t.id,
        kind: 'thread',
        where: { issue: issueRef(t.issue), thread: null },
        by: null,
        at: t.updated,
        ...deletedMark(deleted),
      },
      title: `${sourceLabel(t)} ${t.about}`,
      texts: t.with.length ? [`相手：${t.with.map(nameOf).join('・')}`] : [],
      extra: [],
      group: GROUP.record,
    });
  }

  for (const m of Object.values(state.messages)) {
    const deleted = messageGone(state, m);
    if (deleted && !opts.deleted) continue;
    const thread = threadRef(m.thread);
    const issueId = m.issue ?? (m.thread === null ? null : (state.threads[m.thread]?.issue ?? null));
    const by = m.by !== null ? nameOf(m.by) : (m.name ?? (m.kind === 'ask' || m.kind === 'memo' ? 'あなた' : 'AI'));
    out.push({
      hit: {
        id: m.id,
        kind: m.kind,
        where: { issue: issueRef(issueId), thread },
        by,
        at: m.at ?? m.created,
        ...deletedMark(deleted),
      },
      title: null,
      texts: [m.text],
      extra: [by],
      group: GROUP.message,
    });
  }

  const replaced = supersededMap(state);
  for (const d of Object.values(state.decisions)) {
    const deleted = d.status === 'withdrawn' || state.issues[d.issue]?.deleted != null;
    if (deleted && !opts.deleted) continue;
    const requirement = d.number === null ? null : requirementLabel(d.number);
    const superseded = d.status === 'active' && replaced.has(d.id);
    out.push({
      hit: {
        id: d.id,
        kind: 'decision',
        where: { issue: issueRef(d.issue), thread: threadRef(d.thread) },
        by: null,
        at: d.decidedAt ?? d.updated,
        state: DECISION_STATE_LABELS[superseded ? 'superseded' : d.status],
        ...(requirement ? { requirement } : {}),
        ...deletedMark(deleted),
      },
      title: null,
      texts: [d.text],
      extra: requirement ? [requirement] : [],
      group: GROUP.decision,
    });
  }

  for (const m of Object.values(state.materials)) {
    const deleted = m.deleted !== null;
    if (deleted && !opts.deleted) continue;
    const body = opts.materials(m.id);
    out.push({
      hit: {
        id: m.id,
        kind: 'material',
        where: { issue: issueRef(m.issues[0] ?? null), thread: null },
        by: null,
        at: m.updated,
        ...deletedMark(deleted),
      },
      title: m.title,
      texts: body ? [body.text] : [],
      extra: [],
      group: GROUP.body,
    });
  }
  return out;
}

interface Found {
  readonly hit: FindHit;
  readonly group: Group;
  /** 並べるための時刻（日時の無い・読めないものは -Infinity） */
  readonly time: number;
}

function timeOf(at: string | null, zone: string): number {
  const ms = at === null ? Number.NaN : instantOf(at, zone);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

/** 新しい順（日時の無いものは後ろ）、同じなら ID の順 */
const newerFirst = (a: Found, b: Found): number => {
  if (a.time !== b.time) return b.time > a.time ? 1 : -1;
  return a.hit.kind.localeCompare(b.hit.kind) || idNumber(a.hit.id) - idNumber(b.hit.id);
};

/** 語で探す。語が無ければエラー。materials は資料の本文のファイル */
export function findRecords(state: State, query: string, opts: FindOptions): Result<FindResult, string> {
  const words = searchWords(query);
  if (words.length === 0) return fail('find には探す語を書いてください（例：find 予約 メール）');
  const found: Found[] = [];
  for (const c of candidates(state, opts)) {
    const texts = c.title === null ? c.texts : [c.title, ...c.texts];
    if (!hasAllWords([...texts, ...c.extra], words)) continue;
    const titleHit = c.title !== null && hasAllWords([c.title], words);
    const shown = titleHit && c.title !== null ? c.title : bestText(texts, words);
    const { at } = c.hit;
    found.push({
      hit: { ...c.hit, at: at === null ? null : zonedTime(at, opts.timezone), snippet: snippetOf(shown, words) },
      group: titleHit ? GROUP.title : c.group,
      time: timeOf(at, opts.timezone),
    });
  }
  found.sort((a, b) => a.group - b.group || newerFirst(a, b));
  const hits = found.slice(0, opts.limit).map(({ hit }) => {
    const url = opts.link?.(hit.id);
    return url === undefined ? hit : { ...hit, url };
  });
  return ok({ words, total: found.length, hits });
}
