// AI が答えたときの知らせ（判断 22）：開いている画面から、OS の通知（Notification API）と、その場で合成する短い音（Web Audio）。
// 外へは何も送らない（Web Push・Service Worker は使わない）ので、画面を開いている間だけ効く。
// 知らせるかと文は noticeOf（純粋な関数）。AI との接続が切れた（「未接続」が続いた）知らせは linkOf（純粋な関数。時刻を渡す）。続けて届いた往復を 1 回にまとめ、出し方を選ぶ（見ていないときは通知と音、
// 見ているときは小さな音だけ。タブの題に未読の印）のは createNotifier。設定はこのブラウザに覚える（案件ごとではない）。
import { clip } from '../shared';
import { plainOf } from '../shared/markdown';
import type { View, ViewTodo } from '../shared/model';
import { SAY_CONTINUE } from './aiTurn';
import { iconPng } from './icon';
import { browserMemory, canRemember } from './memory';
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
}

/** 知らせ方：音と OS の通知（それぞれ切り替える） */
export interface NotifySettings {
  readonly sound: boolean;
  readonly popup: boolean;
}

export const NOTIFY_OFF: NotifySettings = { sound: false, popup: false };

export interface NotifyMemory {
  recall(): NotifySettings;
  remember(settings: NotifySettings): void;
  /** 「知らせを受け取る」の案内を閉じたか */
  hintSeen(): boolean;
  markHintSeen(): void;
}

export function browserNotifyMemory(): NotifyMemory {
  const sound = browserMemory('ronten:notify-sound');
  const popup = browserMemory('ronten:notify-popup');
  const hint = browserMemory('ronten:notify-hint-seen');
  return {
    recall: () => ({ sound: sound.read() === '1', popup: popup.read() === '1' }),
    remember: (s) => {
      sound.write(s.sound ? '1' : null);
      popup.write(s.popup ? '1' : null);
    },
    // 覚えられないブラウザでは、閉じても覚えられないので、案内を出さない
    hintSeen: () => !canRemember() || hint.read() !== null,
    markHintSeen: () => hint.write('1'),
  };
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
  const messages = allMessages(next).filter((m) => !m.hidden);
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

/** 続けて届いた往復を待つ長さ（最後の往復からこれだけ静かなら知らせる）と、最初の往復からの上限 */
export const GATHER_MS = 6000;
export const GATHER_MAX_MS = 20_000;

/** 音の大きさ（0〜1）：見ていないとき・見ているとき（小さく） */
const VOLUME_AWAY = 0.12;
const VOLUME_HERE = 0.04;
/** 柔らかい 2 音：AI が答えた（上がる。ミ → ラ）・AI が止まった（応答なし・接続が切れた。下がる。ミ → ド） */
const TONES_UP = [659.25, 880] as const;
const TONES_DOWN = [659.25, 523.25] as const;

export type NotifyPermission = NotificationPermission | 'unsupported';

export interface Notifier {
  /** 画面の view が入れ替わった（ストアの onView） */
  heard(change: ViewChange): void;
  /** 人が画面を触った：音を出す準備（AudioContext を開く。自動再生の制限で、触る前には開けない） */
  unlock(): void;
  /** 試しに鳴らす（通知がオンで許可済みなら、通知も出す）。音を出せたら true */
  test(title: string): Promise<boolean>;
  permission(): NotifyPermission;
  /** 通知の許可を求める（オンにしたときに初めて） */
  ask(): Promise<NotifyPermission>;
  stop(): void;
}

/** 2 音を鳴らす（音のファイルは使わず、その場で作る） */
function playTones(audio: AudioContext, volume: number, tones: readonly number[]): void {
  const start = audio.currentTime + 0.02;
  tones.forEach((freq, i) => {
    const at = start + i * 0.18;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.6);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.65);
  });
}

export function createNotifier(deps: {
  readonly settings: () => NotifySettings;
  /** AI が答えた通知を押した：そのスレッドか論点を開く（どちらも null は きょう）。AI が止まった通知は、タブに戻すだけ（画面の中の知らせがある） */
  readonly open: (target: { readonly issue: string | null; readonly thread: string | null }) => void;
  /** 画面の中の知らせ（AI が止まった：応答なし・接続が切れた）を出す。つながり直したら null で消す。設定に関わらず呼ぶ */
  readonly stopped: (body: string | null) => void;
}): Notifier {
  const baseTitle = document.title;
  let unread = 0;
  let audio: AudioContext | null = null;
  // まとめている間の、最初の変化（前の view）と最後の変化（今の view）
  let gathering: { readonly from: ViewChange; to: ViewChange; readonly since: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let link = NO_LINK;
  // 通知のアイコン（PNG）：初めて通知を出すときに 1 度だけ作る（作れなければ、アイコンなしで出す）
  let icon: Promise<string | null> | undefined;

  const looking = (): boolean => document.visibilityState === 'visible' && document.hasFocus();
  const supported = (): boolean => typeof Notification !== 'undefined';

  const unlock = (): void => {
    if (typeof AudioContext === 'undefined') return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void chime(0, TONES_UP);
  };

  /** 鳴らす（volume 0 は開くだけ）。開いていない・ブラウザが止めたら false */
  async function chime(volume: number, tones: readonly number[]): Promise<boolean> {
    if (!audio) return false;
    try {
      if (audio.state !== 'running') await audio.resume();
      if (volume > 0) playTones(audio, volume, tones);
      return true;
    } catch {
      // ブラウザが音を止めた（自動再生の制限など）：鳴らさないだけ（知らせは通知とタブの題に残る）
      return false;
    }
  }

  const show = (notice: Notice, png: string | null): void => {
    // 案件ごとに同じ tag：前の通知を置き換えて溜めない（renotify で、置き換えても知らせ直す）
    const options: NotificationOptions & { readonly renotify: boolean } = {
      body: notice.body,
      tag: `ronten:${notice.title}`,
      renotify: true,
      // 音はこちらで鳴らす（OS の音と重ねない）
      silent: deps.settings().sound,
      ...(png === null ? {} : { icon: png }),
    };
    const shown = new Notification(notice.title, options);
    shown.onclick = () => {
      window.focus();
      if (!notice.stopped) deps.open({ issue: notice.issue, thread: notice.thread });
      shown.close();
    };
  };

  const popup = (notice: Notice): void => {
    if (!supported() || Notification.permission !== 'granted') return;
    icon ??= iconPng();
    void icon.then((png) => show(notice, png));
  };

  const deliver = (notice: Notice): void => {
    const settings = deps.settings();
    const here = looking();
    if (!here) {
      unread += 1;
      document.title = `(${unread}) ${baseTitle}`;
      if (settings.popup) popup(notice);
    }
    if (settings.sound) void chime(here ? VOLUME_HERE : VOLUME_AWAY, notice.stopped ? TONES_DOWN : TONES_UP);
  };

  const flush = (): void => {
    const g = gathering;
    gathering = null;
    if (!g) return;
    const notice = noticeOf({ ...g.to, prev: g.from.prev, before: g.from.before, own: false });
    if (notice) deliver(notice);
  };

  const arm = (since: number): void => {
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(GATHER_MS, since + GATHER_MAX_MS - Date.now())));
  };

  const drop = (): void => {
    clearTimeout(timer);
    gathering = null;
  };

  /** 見に来たら、タブの題の未読の印を消す */
  const seen = (): void => {
    if (unread === 0 || !looking()) return;
    unread = 0;
    document.title = baseTitle;
  };
  /** 人が画面を触ったら、音の準備（音がオンのときだけ） */
  const touched = (): void => {
    if (deps.settings().sound) unlock();
  };
  document.addEventListener('visibilitychange', seen);
  window.addEventListener('focus', seen);
  document.addEventListener('pointerdown', touched, true);
  document.addEventListener('keydown', touched, true);

  return {
    heard: (change) => {
      const settings = deps.settings();
      // つながりは、知らせないときも追う（オンにしたあとに、前からの切れ目を知らせない）
      const lost = linkOf(link, change, Date.now());
      link = lost.link;
      // 画面の中の知らせは、設定がオフでも・自分の操作の返りでも出す（つながり直したら消す）
      const halt = lost.notice ?? stallOf(change);
      if (halt) deps.stopped(halt.body);
      else if (linked(change)) deps.stopped(null);
      // 自分の操作の返り（人が画面を触っている）・設定がオフ：知らせない（まとめていたものも捨てる）
      if (change.own || (!settings.sound && !settings.popup)) {
        drop();
        return;
      }
      if (lost.notice) deliver(lost.notice);
      if (!gathering) {
        if (!noticeOf(change)) return;
        gathering = { from: change, to: change, since: Date.now() };
        arm(gathering.since);
        return;
      }
      const moved = change.next.recent[0]?.n !== gathering.to.next.recent[0]?.n;
      gathering.to = change;
      // 新しい往復が来たら、もう少し待つ（上限まで）
      if (moved) arm(gathering.since);
    },
    unlock,
    test: async (title) => {
      unlock();
      const settings = deps.settings();
      if (settings.popup) popup({ title, body: 'AI：試しの知らせです', issue: null, thread: null, stopped: false });
      return chime(VOLUME_AWAY, TONES_UP);
    },
    permission: () => (supported() ? Notification.permission : 'unsupported'),
    ask: async () => (supported() ? Notification.requestPermission() : 'unsupported'),
    stop: () => {
      drop();
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('focus', seen);
      document.removeEventListener('pointerdown', touched, true);
      document.removeEventListener('keydown', touched, true);
    },
  };
}
