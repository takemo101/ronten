// 画面に渡す形（View）。保存しないもの（スレッドの状態・遅れ・AI が読んでいない・置き換え済み・結論の見直し・あなたの確認）は、ここで導く。
// digest・まとめ（report.ts）・show も、この形から作る（導き方を 1 か所に）。
import { inboxChanges, inboxIssues } from './apply';
import { clearedMessages } from './conversation';
import { byId, type DecisionId, type IssueId, idNumber, type PersonId, requirementLabel } from './ids';
import { lintItems } from './lint';
import { isOwnSide, sentDrafts } from './messages';
import {
  type Config,
  type Issue,
  LINK_TYPES,
  type Message,
  type PersonSide,
  type RoundRecord,
  type State,
  type Thread,
  type View,
  type ViewConclusion,
  type ViewDecision,
  type ViewIssue,
  type ViewLink,
  type ViewMaterial,
  type ViewMessage,
  type ViewPerson,
  type ViewThread,
  type ViewTodo,
} from './model';
import type { MaterialReader } from './ops/context';
import { meOf, unknownSpeakers } from './people';
import { countSources } from './sources';
import { instantOf, toUtc } from './timezone';
import { messageGone, trashItems } from './trash';

export interface ViewOptions {
  readonly mode: View['mode'];
  /** ISO 8601。遅れの計算と generatedAt */
  readonly now: string;
  /** 往復の記録（最近の変化に、新しい順に RECENT_ROUNDS まで並べる） */
  readonly rounds?: readonly RoundRecord[];
  /** エージェントが `pull --wait` で待っているか（store が `.ronten/ai-waiting` から決める） */
  readonly aiLive?: boolean;
  /**
   * 資料の本文のファイル（store が読む）。外での直し（edited）・無い（missing）・行数（lines）に使う。
   * 省くとファイルを見ない（まとめは資料を使わない）：edited は人の直しだけ・missing は false・lines は 0
   */
  readonly materials?: MaterialReader;
  /** ホストの写しに入れなかった、資料のもとにした AI との会話の数（資料 ID → 数。ホストだけ） */
  readonly conversationBasis?: ConversationBasis;
}

/** 資料 ID → もとにした AI との会話（ホストの写しに入れなかった問いと答え）の数 */
export type ConversationBasis = Readonly<Record<string, number>>;

/** 画面の「最近の変化」に出す往復の数 */
export const RECENT_ROUNDS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

// 削除したもの（ゴミ箱）は、ここで外す（スレッドの状態・最後の発言・人の関わり・だれか分からない発言者・未読も数えない）

/** AI が読んでいないメッセージか：reviewedAt より後に入った発言・問い（view と digest の共通の規則。view のメッセージに使う） */
export const isUnread = (m: Pick<Message, 'kind' | 'created'>, reviewedAt: string | null): boolean =>
  (m.kind === 'said' || m.kind === 'ask') && (reviewedAt === null || m.created > reviewedAt);

/** メッセージの並び：発言の日時（無い・読めなければ入った時刻）の順。同じなら ID の順。書き方が違っても、案件のタイムゾーンでそろえて比べる */
function messageOrder(messages: readonly Message[], zone: string): (a: Message, b: Message) => number {
  const times = new Map<string, number>();
  for (const m of messages) {
    const at = m.at === null ? Number.NaN : instantOf(m.at, zone);
    times.set(m.id, Number.isNaN(at) ? Date.parse(m.created) : at);
  }
  return (a, b) => (times.get(a.id) ?? 0) - (times.get(b.id) ?? 0) || byId(a, b);
}

const latest = (times: readonly (string | null)[]): string =>
  times.reduce<string>((max, t) => (t !== null && t > max ? t : max), '');

/** 項目を鍵ごとの列にする（鍵が null のものは入れない。列の中は元の順） */
function groupBy<T, K>(items: readonly T[], key: (item: T) => K | null): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

/** 置き換え済み：有効な決定の replaces に入っている決定 → 置き換えた決定（いちばん若い ID） */
export function supersededMap(state: State): Map<string, DecisionId> {
  const map = new Map<string, DecisionId>();
  for (const d of Object.values(state.decisions).sort(byId))
    if (d.status === 'active') for (const old of d.replaces) if (!map.has(old)) map.set(old, d.id);
  return map;
}

function viewDecisions(state: State): ViewDecision[] {
  const replacedBy = supersededMap(state);
  return Object.values(state.decisions)
    .sort(byId)
    .map((d) => {
      const by = d.status === 'active' ? (replacedBy.get(d.id) ?? null) : null;
      return {
        ...d,
        state: by === null ? d.status : 'superseded',
        supersededBy: by,
        label: d.number === null ? null : requirementLabel(d.number),
      };
    });
}

/** メッセージに、答えたか（ask）・送ったとみなせるか（draft）を足す。sorted は 1 つのスレッドの、並べたメッセージ */
function viewMessages(
  sorted: readonly Message[],
  answered: ReadonlySet<string>,
  cleared: ReadonlySet<string>,
  sideOf: ReadonlyMap<string, PersonSide>,
): ViewMessage[] {
  // 人が「送った」にした下書きは done（送った発言の日時が下書きより前でも）。
  // ほかは、後ろから見て、自分の側の発言があったか（draft のあとに自分の側の発言があれば done）
  const done = new Set<string>(sentDrafts(sorted).keys());
  let ownAfter = false;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const m = sorted[i];
    if (!m) continue;
    if (m.kind === 'draft' && ownAfter) done.add(m.id);
    if (m.kind === 'said' && m.by !== null && isOwnSide(sideOf.get(m.by))) ownAfter = true;
  }
  return sorted.map((m) => ({
    ...m,
    answered: m.kind === 'ask' && answered.has(m.id),
    done: done.has(m.id),
    cleared: cleared.has(m.id),
  }));
}

function viewThread(
  thread: Thread,
  messages: readonly ViewMessage[],
  decisions: readonly ViewDecision[],
  sideOf: ReadonlyMap<string, PersonSide>,
  now: number,
  { replyDays, timezone }: Pick<Config, 'replyDays' | 'timezone'>,
): ViewThread {
  const said = messages.filter((m) => m.kind === 'said');
  const lastSaid = said.at(-1);
  const waiting =
    !thread.settled && lastSaid !== undefined && lastSaid.by !== null && isOwnSide(sideOf.get(lastSaid.by));
  const waitingSince = waiting && lastSaid ? (lastSaid.at ?? lastSaid.created) : null;
  const since = waitingSince === null ? Number.NaN : instantOf(waitingSince, timezone);
  const unread = messages.some((m) => isUnread(m, thread.reviewedAt));
  return {
    ...thread,
    state: thread.settled ? 'settled' : waiting ? 'waiting' : 'open',
    waitingSince,
    late: !Number.isNaN(since) && now - since > replyDays * DAY_MS,
    unread,
    messages,
    decisions: decisions.map((d) => d.id),
    last: lastSaid ? { by: lastSaid.by, name: lastSaid.name, text: lastSaid.text, at: lastSaid.at } : null,
    activity: latest([thread.updated, ...messages.map((m) => m.created), ...decisions.map((d) => d.updated)]),
  };
}

/** 確定のあとに、論点の決定が変わったか（確定した・取り消した・置き換えられた） */
function needsReview(
  issue: Issue,
  decisions: readonly ViewDecision[],
  byIdMap: ReadonlyMap<string, ViewDecision>,
): boolean {
  const c = issue.conclusion;
  if (c?.state !== 'approved' || c.decidedAt === null) return false;
  const at = c.decidedAt;
  const after = (t: string | null | undefined): boolean => t != null && t > at;
  return decisions.some(
    (d) =>
      (d.status === 'active' && after(d.decidedAt)) ||
      (d.status === 'retired' && after(d.updated)) ||
      (d.supersededBy !== null && after(byIdMap.get(d.supersededBy)?.decidedAt)),
  );
}

/**
 * 開いた論点ごとの関連：出る向きは保存したもの、入る向きはほかの開いた論点の関連から。閉じた論点はまとめた先に読み替え
 * （開いた論点にたどり着かないもの・自分自身への読み替えは捨てる）。同じ相手・向き・種類は 1 つ。相手の ID の順（同じ相手は出る向き・種類の順）
 */
function viewLinks(state: State): Map<IssueId, ViewLink[]> {
  const openOf = (id: IssueId): Issue | undefined => {
    let cur = state.issues[id];
    const seen = new Set<string>();
    while (cur?.status === 'closed' && cur.mergedInto !== null && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = state.issues[cur.mergedInto];
    }
    return cur?.status === 'open' && cur.deleted === null ? cur : undefined;
  };
  const out = new Map<IssueId, ViewLink[]>();
  const add = (at: Issue, link: ViewLink): void => {
    const list = out.get(at.id) ?? [];
    if (!list.some((l) => l.issue === link.issue && l.dir === link.dir && l.type === link.type)) list.push(link);
    out.set(at.id, list);
  };
  for (const from of Object.values(state.issues)) {
    if (from.status !== 'open' || from.deleted !== null) continue;
    for (const l of from.links) {
      const to = openOf(l.to);
      if (!to || to.id === from.id) continue;
      add(from, { type: l.type, dir: 'out', issue: to.id, title: to.title, note: l.note });
      add(to, { type: l.type, dir: 'in', issue: from.id, title: from.title, note: l.note });
    }
  }
  for (const list of out.values())
    list.sort(
      (a, b) =>
        idNumber(a.issue) - idNumber(b.issue) ||
        (a.dir === b.dir ? 0 : a.dir === 'out' ? -1 : 1) ||
        LINK_TYPES.indexOf(a.type) - LINK_TYPES.indexOf(b.type),
    );
  return out;
}

function viewIssue(
  issue: Issue,
  threads: readonly ViewThread[],
  decisions: readonly ViewDecision[],
  outside: readonly Message[],
  byIdMap: ReadonlyMap<string, ViewDecision>,
  links: readonly ViewLink[],
): ViewIssue {
  const conclusion: ViewConclusion | null = issue.conclusion
    ? { ...issue.conclusion, review: needsReview(issue, decisions, byIdMap) }
    : null;
  const count = (p: (t: ViewThread) => boolean): number => threads.filter(p).length;
  return {
    ...issue,
    conclusion,
    threads: threads.map((t) => t.id),
    decisions: decisions.map((d) => d.id),
    links,
    counts: {
      threads: threads.length,
      active: decisions.filter((d) => d.state === 'active').length,
      pending: decisions.filter((d) => d.state === 'proposed').length + (conclusion?.state === 'proposed' ? 1 : 0),
      waiting: count((t) => t.state === 'waiting'),
      late: count((t) => t.late),
      unread: count((t) => t.unread),
    },
    activity: latest([
      issue.updated,
      ...threads.map((t) => t.activity),
      ...outside.map((m) => m.created),
      ...decisions.map((d) => d.updated),
    ]),
  };
}

/**
 * 資料（ID の順。削除したものは除く）。edited：人が書いた・直したあと AI が読んでいない（by が human で aiRead が updated より前）か、
 * ファイルの本文のハッシュが hash と違う（外で直した）
 */
function viewMaterials(
  state: State,
  read: MaterialReader | undefined,
  conversation: ConversationBasis | undefined,
): ViewMaterial[] {
  return Object.values(state.materials)
    .filter((m) => m.deleted === null)
    .sort(byId)
    .map((m) => {
      const body = read?.(m.id);
      const unread = m.by === 'human' && (m.aiRead === null || m.aiRead < m.updated);
      return {
        ...m,
        edited: unread || (body != null && body.hash !== m.hash),
        missing: body === null,
        lines: body?.lines ?? 0,
        conversationBasis: conversation?.[m.id] ?? 0,
      };
    });
}

/** 人が関わるスレッドか：相手（with）に入っている・そのスレッドで発言した（人の一覧の数と show の人で同じ） */
export const involvesPerson = (t: ViewThread, person: PersonId): boolean =>
  t.with.includes(person) || t.messages.some((m) => m.kind === 'said' && m.by === person);

function viewPeople(state: State, threads: readonly ViewThread[], decisions: readonly ViewDecision[]): ViewPerson[] {
  return Object.values(state.people)
    .sort(byId)
    .map((p) => ({
      ...p,
      threads: threads.filter((t) => involvesPerson(t, p.id)).length,
      agreed: decisions.filter((d) => d.state === 'active' && d.agreed.includes(p.id)).length,
    }));
}

export function buildView(state: State, config: Config, opts: ViewOptions): View {
  const now = Date.parse(opts.now);
  const sideOf = new Map<string, PersonSide>(Object.values(state.people).map((p) => [p.id, p.side]));
  // 発言の時刻は UTC にそろえて渡す（画面は見る人の時刻で出す。日付だけのものは暦の日のまま）
  const messages = Object.values(state.messages)
    .filter((m) => !messageGone(state, m))
    .map((m) => (m.at === null ? m : { ...m, at: toUtc(m.at, config.timezone) }));
  const order = messageOrder(messages, config.timezone);
  const answered = new Set(messages.flatMap((m) => (m.kind === 'note' && m.replyTo !== null ? [m.replyTo] : [])));
  const cleared = clearedMessages(state);
  const byThread = groupBy(messages, (m) => m.thread);
  const outside = messages.filter((m) => m.thread === null);
  const outsideByIssue = groupBy(outside, (m) => m.issue);
  // 削除した論点の決定は、論点と一緒にゴミ箱
  const decisions = viewDecisions(state).filter((d) => state.issues[d.issue]?.deleted == null);
  const decisionMap = new Map(decisions.map((d) => [d.id, d]));
  const decisionsByThread = groupBy(decisions, (d) => d.thread);
  const decisionsByIssue = groupBy(decisions, (d) => d.issue);
  const links = viewLinks(state);
  const threads = Object.values(state.threads)
    .filter((t) => t.deleted === null)
    .sort(byId)
    .map((t) =>
      viewThread(
        t,
        viewMessages((byThread.get(t.id) ?? []).sort(order), answered, cleared, sideOf),
        decisionsByThread.get(t.id) ?? [],
        sideOf,
        now,
        config,
      ),
    );
  const threadsByIssue = groupBy(threads, (t) => t.issue);
  const issues = Object.values(state.issues)
    .filter((i) => i.status === 'open' && i.deleted === null)
    .sort(byId)
    .map((i) =>
      viewIssue(
        i,
        threadsByIssue.get(i.id) ?? [],
        decisionsByIssue.get(i.id) ?? [],
        outsideByIssue.get(i.id) ?? [],
        decisionMap,
        links.get(i.id) ?? [],
      ),
    );
  const materials = viewMaterials(state, opts.materials, opts.conversationBasis);
  const speakers = unknownSpeakers(messages);
  const todo: ViewTodo[] = [
    ...issues
      .filter((i) => i.conclusion?.state === 'proposed')
      .map((i): ViewTodo => ({ kind: 'conclusion', issue: i.id, thread: null, decision: null, name: null })),
    ...decisions
      .filter((d) => d.state === 'proposed')
      .map((d): ViewTodo => ({ kind: 'decision', issue: d.issue, thread: d.thread, decision: d.id, name: null })),
    ...speakers.map(
      (u): ViewTodo => ({ kind: 'speaker', issue: null, thread: u.threads[0] ?? null, decision: null, name: u.name }),
    ),
  ];
  return {
    mode: opts.mode,
    project: config.name,
    generatedAt: opts.now,
    me: meOf(state)?.id ?? null,
    people: viewPeople(state, threads, decisions),
    unknownSpeakers: speakers,
    issues,
    threads,
    decisions,
    materials,
    asks: viewMessages(outside.sort(order), answered, cleared, sideOf),
    aiCleared: state.aiCleared,
    trash: trashItems(state),
    todo,
    lint: lintItems(state, decisions, materials),
    overview: state.overview,
    brief: state.brief ? { ...state.brief, behind: state.seq.round - state.brief.round } : null,
    sources: countSources(state),
    ai: { live: opts.aiLive ?? false },
    recent: [...(opts.rounds ?? [])]
      .sort((a, b) => b.n - a.n)
      .slice(0, RECENT_ROUNDS)
      .map((r) => ({ n: r.n, by: r.by, at: r.at, message: r.message, changes: r.changes })),
    inbox: { count: state.inbox.length, changes: inboxChanges(state), issues: inboxIssues(state) },
    replyDays: config.replyDays,
    timezone: config.timezone,
  };
}
