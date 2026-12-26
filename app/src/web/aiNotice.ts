// AI が答えたときの知らせ（判断 22）の判断（純粋な関数）：知らせるかと文は noticeOf、AI の応答を待っていて「応答なし」になった
// 知らせは stallOf、AI との接続が切れた（「未接続」が続いた）知らせは linkOf（時刻を渡す）。出し方（OS の通知・音・タブの題）は notify.ts。
import { clip } from '../shared/labels';
import { plainOf } from '../shared/markdown';
import type { View, ViewTodo } from '../shared/model';
import { SAY_CONTINUE } from './aiTurn';
import { allMessages, decisionOf, issueOf, titledText } from './names';

/**
 * 画面の view が入れ替わった（ストアの onView）：前と今の view・AI の応答を待っていたか（前と今。待っていなければ null）・
 * 自分の操作の返りか。知らせるかを決める材料
 */
export interface ViewChange {
  readonly prev: View | null;
  readonly next: View;
  readonly before: { readonly stalled: boolean } | null;
  readonly after: { readonly stalled: boolean } | null;
  readonly own: boolean;
  /** 画面から動かすエージェントを選んでいる（頼むと動くので、つながりの切れは無い） */
  readonly agent?: boolean;
}

/**
 * 1 回の知らせ：題は案件名、本文は「AI：…」（ID は出さず名前・題で）、押したら開く論点・スレッド（どちらも null は きょう）。
 * AI が止まった知らせ（応答なし・接続が切れた）か（音を、答えたときの上がる 2 音でなく、下がる 2 音にする）
 */
export interface Notice {
  readonly title: string;
  readonly body: string;
  readonly issue: string | null;
  readonly thread: string | null;
  readonly stopped: boolean;
}

const todoKey = (t: ViewTodo): string => `${t.kind}|${t.issue}|${t.decision}|${t.name}`;

const BODY_MAX = 80;
const said = (view: View, text: string): string => clip(titledText(view, plainOf(text)), BODY_MAX);

/** あなたの確認 1 件の知らせの文 */
function todoText(view: View, t: ViewTodo): string {
  if (t.kind === 'speaker') return `だれか分からない発言者「${t.name ?? ''}」がいます`;
  if (t.kind === 'conclusion') {
    const issue = issueOf(view, t.issue);
    return `「${issue?.title ?? ''}」の結論の案：${said(view, issue?.conclusion?.text ?? '')}`;
  }
  return `決定の案：${said(view, decisionOf(view, t.decision)?.text ?? '')}`;
}

export const STALL_BODY = `AI から応答がありません。エージェントに『${SAY_CONTINUE}』と言ってください`;

/** AI の応答を待っていて、この読み直しで「応答なし」になったか（その知らせ。AI の新しい往復が届いていれば null） */
export function stallOf(change: ViewChange): Notice | null {
  const { prev, next, before, after } = change;
  if (!prev || after?.stalled !== true || before?.stalled === true) return null;
  const last = prev.recent[0]?.n ?? 0;
  if (next.recent.some((r) => r.by === 'ai' && r.n > last)) return null;
  return { title: next.project || 'ronten', body: STALL_BODY, issue: null, thread: null, stopped: true };
}

/**
 * 知らせるか（知らせるなら、その文）。前の view より新しい AI の往復があり、そこで人に向いたもの
 * （新しいあなたの確認・問いへの答え・新しい送る文の下書き。AI の応答を待っていたなら、その往復の一言）が生まれたときだけ。
 * 自分の操作の返り・開いた直後（前が無い）は知らせない。AI の応答を待っていて「応答なし」になったときも知らせる
 */
export function noticeOf(change: ViewChange): Notice | null {
  const { prev, next } = change;
  if (change.own || !prev) return null;
  const title = next.project || 'ronten';
  const last = prev.recent[0]?.n ?? 0;
  const rounds = next.recent.filter((r) => r.by === 'ai' && r.n > last);
  if (rounds.length === 0) return stallOf(change);
  const before = new Map(allMessages(prev).map((m) => [m.id, m]));
  const todoBefore = new Set(prev.todo.map(todoKey));
  const messages = allMessages(next);
  const news: { readonly text: string; readonly issue: string | null; readonly thread: string | null }[] = [
    ...next.todo.flatMap((t) =>
      todoBefore.has(todoKey(t)) ? [] : [{ text: todoText(next, t), issue: t.issue, thread: t.thread }],
    ),
    ...messages.flatMap((m) => {
      if (m.kind !== 'ask' || !m.answered || before.get(m.id)?.answered !== false) return [];
      const answer = messages.find((a) => a.replyTo === m.id);
      return answer ? [{ text: said(next, answer.text), issue: m.issue, thread: m.thread }] : [];
    }),
    ...messages.flatMap((m) =>
      m.kind === 'draft' && !m.done && !before.has(m.id)
        ? [{ text: `送る文の下書き：${said(next, m.text)}`, issue: m.issue, thread: m.thread }]
        : [],
    ),
  ];
  const first = news[0];
  if (first) {
    return {
      title,
      body: `AI：${first.text}${news.length > 1 ? `（ほか ${news.length - 1} 件）` : ''}`,
      issue: first.issue,
      thread: first.thread,
      stopped: false,
    };
  }
  // 人に向いたものは無いが、人が AI の応答を待っていた：その往復の一言
  if (!change.before) return null;
  const round = rounds[0];
  const text = round?.message ?? round?.changes[0];
  return { title, body: `AI：${text ? said(next, text) : '答えました'}`, issue: null, thread: null, stopped: false };
}

/**
 * AI と画面のつながり（接続が切れた知らせのため）：開いてから一度でもつながったか・最後につながっていた（か、AI の往復が届いた）時刻・
 * この切れ目をもう知らせたか
 */
export interface Link {
  readonly seen: boolean;
  readonly last: number;
  readonly told: boolean;
}

export const NO_LINK: Link = { seen: false, last: 0, told: false };

/**
 * 「未接続」がこれだけ続いたら、接続が切れたと知らせる。AI は応えたあと、次に `pull --wait` で待ち始めるまで
 * （op を続けて書く間・待ち時間が過ぎて出し直す間）も「未接続」に見える。その間は AI の往復が届くたびに数え直すので、
 * 往復と往復の間（ふつう数十秒まで）より長くとる。受け取ってから最初に応えるまでは「考え中」（2 分で応答なし）で、ここでは数えない
 */
export const LOST_MS = 60_000;

export const LOST_BODY = `AI との接続が切れました。エージェントに『${SAY_CONTINUE}』と言ってください`;

/** AI が画面とつながっている（待機中・考え中。考え中は、応答なしになっていないもの） */
export const linked = (change: ViewChange): boolean =>
  change.next.ai.live || (change.after !== null && !change.after.stalled);

/**
 * 接続が切れたと知らせるか（読み直すたびに、そのときの時刻で呼ぶ）。開いてから一度でも AI がつながっていた
 * （待機中・考え中）のに「未接続」になり、AI の往復も届かないまま `LOST_MS` 続いたときに 1 回。つながり直したら、また 1 回。
 * 開いたときから未接続なら知らせない。「応答なし」になったら、その知らせ（noticeOf）で足りるので、この切れ目では知らせない
 */
export function linkOf(
  link: Link,
  change: ViewChange,
  now: number,
): { readonly link: Link; readonly notice: Notice | null } {
  const { prev, next, after } = change;
  if (change.agent) return { link: NO_LINK, notice: null };
  if (linked(change)) {
    return { link: { seen: true, last: now, told: false }, notice: null };
  }
  if (!link.seen || link.told) return { link, notice: null };
  if (after?.stalled) return { link: { ...link, told: true }, notice: null };
  // AI が op を書いている（新しい往復が届いた）：まだ切れていない。数え直す
  const latest = prev?.recent[0]?.n ?? 0;
  if (next.recent.some((r) => r.by === 'ai' && r.n > latest)) return { link: { ...link, last: now }, notice: null };
  if (now - link.last < LOST_MS) return { link, notice: null };
  return {
    link: { ...link, told: true },
    notice: { title: next.project || 'ronten', body: LOST_BODY, issue: null, thread: null, stopped: true },
  };
}
