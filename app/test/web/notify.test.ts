// @vitest-environment jsdom
// AI が答えたときの知らせ：知らせるかと文（純粋な関数）と、まとめ方・出し方（OS の通知と音は偽物を差し込む）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decisionId, issueId, messageId, threadId } from '../../src/shared/ids';
import type { View, ViewMessage } from '../../src/shared/model';
import { LOST_BODY, LOST_MS, linkOf, NO_LINK, noticeOf, STALL_BODY, type ViewChange } from '../../src/web/aiNotice';
import { createNotifier, GATHER_MS, type Notifier, type NotifySettings } from '../../src/web/notify';
import { decision, emptyView, issue, message, thread } from './sample';

const AT = '2026-12-01T00:00:00.000Z';
const PROJECT = '作り物の案件';
const I_MOVE = issueId(1);
const I_FEE = issueId(2);
const T_MAIL = threadId(1);
const T_CHAT = threadId(2);
const D_FEE = decisionId(1);
const ASK = messageId(1);

/**
 * 知らせの材料だけの view：論点 2 つ（スレッド 1 つずつ。メールには前からある送る文の下書き、チャットには決定の案）・
 * 答えの済んだ問い・前からあるあなたの確認 1 件・最後の往復（AI）
 */
const base: View = emptyView({
  project: PROJECT,
  issues: [
    issue(1, 'データ移行', { threads: [T_MAIL] }),
    issue(2, '延滞の扱い', { threads: [T_CHAT], decisions: [D_FEE] }),
  ],
  threads: [
    thread(1, I_MOVE, 'mail', 'メール', '移行の範囲', [message(2, T_MAIL, I_MOVE, 'draft', '前からある下書き')]),
    thread(2, I_FEE, 'slack', '#dev', '延滞料', []),
  ],
  decisions: [
    decision(1, I_FEE, '延滞料の計算は次期に回す。', '次期', { thread: T_CHAT, status: 'proposed', state: 'proposed' }),
  ],
  asks: [
    message(1, null, null, 'ask', 'まだ決まっていない大きなことは？', { author: 'human', answered: true }),
    message(3, null, null, 'note', '**データ移行**の範囲がまだ決まっていません。', { replyTo: ASK }),
  ],
  todo: [{ kind: 'speaker', issue: null, thread: null, decision: null, name: 'だれか' }],
  recent: [{ n: 1, by: 'ai', at: AT, message: null, changes: [] }],
});

/** AI（か人）の往復を 1 つ足す（extra でほかの欄も変える） */
function round(view: View, by: 'ai' | 'human', message: string | null, extra: Partial<View> = {}): View {
  const n = (view.recent[0]?.n ?? 0) + 1;
  return { ...view, ...extra, recent: [{ n, by, at: AT, message, changes: [] }, ...view.recent] };
}

/** AI が、スレッドに送る文の下書きを書いた往復 */
function aiDrafts(view: View, text: string, to = T_MAIL): View {
  const id = messageId(100 + view.recent.length);
  const draft: ViewMessage = {
    id,
    thread: to,
    issue: view.threads.find((t) => t.id === to)?.issue ?? null,
    kind: 'draft',
    by: null,
    name: null,
    at: null,
    text,
    key: null,
    url: null,
    evidence: null,
    replyTo: null,
    about: null,
    draft: null,
    material: null,
    author: 'ai',
    deleted: null,
    created: AT,
    answered: false,
    done: false,
    cleared: false,
  };
  return round(view, 'ai', null, {
    threads: view.threads.map((t) => (t.id === to ? { ...t, messages: [...t.messages, draft] } : t)),
  });
}

const change = (prev: View | null, next: View, more: Partial<ViewChange> = {}): ViewChange => ({
  prev,
  next,
  before: null,
  after: null,
  own: false,
  ...more,
});

describe('知らせるか（noticeOf）', () => {
  /** 確認待ちの無い、静かな view（問いは答え済み） */
  const quiet: View = { ...base, todo: [] };

  it('新しい送る文の下書きが届いたら知らせる：題は案件名、本文は「AI：」と頭、押したらそのスレッド', () => {
    expect(noticeOf(change(quiet, aiDrafts(quiet, 'データ移行の範囲を確かめさせてください。')))).toEqual({
      title: PROJECT,
      body: 'AI：送る文の下書き：データ移行の範囲を確かめさせてください。',
      issue: I_MOVE,
      thread: T_MAIL,
      stopped: false,
    });
  });

  it('自分の操作の返り・人の往復・開いた直後（前が無い）は知らせない', () => {
    const next = aiDrafts(quiet, '届きました');
    expect(noticeOf(change(quiet, next, { own: true }))).toBeNull();
    expect(noticeOf(change(null, next))).toBeNull();
    expect(noticeOf(change(quiet, round(quiet, 'human', null)))).toBeNull();
    // 前からあるもの（あなたの確認・下書き・答えた問い）は、往復が進んでも知らせ直さない
    expect(noticeOf(change(base, round(base, 'ai', null)))).toBeNull();
  });

  it('新しいあなたの確認（決定の案）は文で知らせ、ほかと続けて届いたら 1 回にまとめる（ほか n 件）。ID は出さない', () => {
    const next = aiDrafts(
      { ...quiet, todo: [{ kind: 'decision', issue: I_FEE, thread: T_CHAT, decision: D_FEE, name: null }] },
      '下書き',
    );
    const notice = noticeOf(change(quiet, next));
    expect(notice).toMatchObject({
      body: 'AI：決定の案：延滞料の計算は次期に回す。（ほか 1 件）',
      issue: I_FEE,
      thread: T_CHAT,
    });
  });

  it('問いに AI が答えたら、答えの頭で知らせる（Markdown の記号は外す）', () => {
    const unanswered: View = { ...quiet, asks: quiet.asks.map((m) => ({ ...m, answered: false })).slice(0, 1) };
    expect(unanswered.asks.map((m) => m.id)).toEqual([ASK]);
    const notice = noticeOf(change(unanswered, round(quiet, 'ai', null)));
    expect(notice?.body).toBe('AI：データ移行の範囲がまだ決まっていません。');
  });

  it('人が AI の応答を待っていたら、人に向いたものが無くても往復の一言で知らせる', () => {
    expect(noticeOf(change(quiet, round(quiet, 'ai', '読み終えました'), { before: { stalled: false } }))?.body).toBe(
      'AI：読み終えました',
    );
    expect(noticeOf(change(quiet, round(quiet, 'ai', '読み終えました')))).toBeNull();
  });

  it('「応答なし」になったときに 1 回だけ、『続けて』を促す（なり続けている間は知らせない）', () => {
    expect(noticeOf(change(quiet, quiet, { before: { stalled: false }, after: { stalled: true } }))).toEqual({
      title: PROJECT,
      body: STALL_BODY,
      issue: null,
      thread: null,
      stopped: true,
    });
    expect(noticeOf(change(quiet, quiet, { before: { stalled: true }, after: { stalled: true } }))).toBeNull();
  });
});

/** 3 秒ごとの読み直し 1 回：時刻（秒）・読んだ view・AI の応答を待っているか */
interface Poll {
  readonly at: number;
  readonly view: View;
  readonly after?: { readonly stalled: boolean } | null;
}

/** from 秒から to 秒まで、3 秒ごとに同じ view を読み直す */
const every = (from: number, to: number, view: View, after: Poll['after'] = null): Poll[] =>
  Array.from({ length: Math.floor((to - from) / 3) + 1 }, (_, i) => ({ at: from + i * 3, view, after }));

/** 読み直しを順に linkOf に通し、接続が切れたと知らせた時刻（秒）を返す */
function lostAt(polls: readonly Poll[]): number[] {
  let link = NO_LINK;
  let prev: View | null = null;
  let before: Poll['after'] = null;
  const told: number[] = [];
  for (const p of polls) {
    const after = p.after ?? null;
    const r = linkOf(link, change(prev, p.view, { before, after }), p.at * 1000);
    link = r.link;
    if (r.notice) told.push(p.at);
    prev = p.view;
    before = after;
  }
  return told;
}

describe('接続が切れたか（linkOf）', () => {
  const off = base;
  const waiting: View = { ...off, ai: { live: true } };
  const LOST = LOST_MS / 1000;

  it('つながっていた AI が「未接続」のまま続いたら、最後につながっていたときから LOST_MS で 1 回（AI が止まった知らせ）', () => {
    expect(lostAt([...every(0, 30, waiting), ...every(33, 300, off)])).toEqual([30 + LOST]);
    const r = linkOf({ seen: true, last: 0, told: false }, change(off, off), LOST_MS);
    expect(r.notice).toEqual({ title: PROJECT, body: LOST_BODY, issue: null, thread: null, stopped: true });
  });

  it('短い未接続（pull --wait を出し直す間）・ふつうの往復（受け取って考え、op を続けて書き、また待つ）では知らせない', () => {
    expect(
      lostAt([...every(0, 30, waiting), ...every(33, 33 + LOST - 6, off), ...every(33 + LOST, 300, waiting)]),
    ).toEqual([]);
    // 受け取る → 考え中 90 秒 → 40 秒ごとに op を 3 回（その間は未接続に見える）→ 50 秒後にまた待つ
    const a1 = round(off, 'ai', '1 つめ');
    const a2 = round(a1, 'ai', '2 つめ');
    const a3 = round(a2, 'ai', '3 つめ');
    const polls = [
      ...every(0, 30, waiting),
      ...every(33, 123, off, { stalled: false }),
      ...every(126, 165, a1),
      ...every(166, 205, a2),
      ...every(206, 255, a3),
      ...every(258, 400, { ...a3, ai: { live: true } }),
    ];
    expect(lostAt(polls)).toEqual([]);
  });

  it('開いたときから未接続なら知らせない（AI が op を書いても）', () => {
    expect(lostAt([...every(0, 300, off), ...every(303, 600, round(off, 'ai', '書きました'))])).toEqual([]);
  });

  it('「応答なし」を知らせたあとは、同じ切れ目で接続が切れたと重ねない', () => {
    const answered = round(off, 'ai', '遅れて書きました');
    const polls = [
      ...every(0, 30, waiting),
      ...every(33, 150, off, { stalled: false }),
      ...every(153, 300, off, { stalled: true }),
      ...every(303, 600, answered),
    ];
    expect(lostAt(polls)).toEqual([]);
  });

  it('つながり直して、また切れたら、もう 1 回', () => {
    const polls = [
      ...every(0, 30, waiting),
      ...every(33, 300, off),
      ...every(303, 330, waiting),
      ...every(333, 600, off),
    ];
    expect(lostAt(polls)).toEqual([30 + LOST, 330 + LOST]);
  });
});

/** OS の通知の偽物：出した通知を記録する */
class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static readonly shown: FakeNotification[] = [];
  static readonly requestPermission = vi.fn(async () => FakeNotification.permission);
  onclick: (() => void) | null = null;
  closed = false;
  constructor(
    readonly title: string,
    readonly options: NotificationOptions & { readonly renotify?: boolean },
  ) {
    FakeNotification.shown.push(this);
  }
  close(): void {
    this.closed = true;
  }
}

/** Web Audio の偽物：鳴らした音の高さと大きさを記録する */
class FakeAudioContext {
  static readonly tones: { readonly freq: number; readonly volume: number }[] = [];
  state: AudioContextState = 'running';
  currentTime = 0;
  readonly destination = {};
  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  createGain() {
    const peak = { value: 0 };
    return {
      peak,
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn((v: number) => {
          peak.value = Math.max(peak.value, v);
        }),
      },
      connect: vi.fn(),
    };
  }
  createOscillator() {
    let gain: { peak: { value: number } } | null = null;
    const osc = {
      type: 'sine',
      frequency: { value: 0 },
      connect: vi.fn((g: { peak: { value: number } }) => {
        gain = g;
      }),
      start: vi.fn(() => FakeAudioContext.tones.push({ freq: osc.frequency.value, volume: gain?.peak.value ?? 0 })),
      stop: vi.fn(),
    };
    return osc;
  }
}

/** 画像の偽物：src を入れたら読めた（loads が false なら読めなかった）ことにする。作った数を記録する */
class FakeImage {
  static loads = true;
  static made = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeImage.made += 1;
  }
  set src(_: string) {
    queueMicrotask(() => (FakeImage.loads ? this.onload?.() : this.onerror?.()));
  }
}

const ICON_PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('知らせ方（createNotifier）', () => {
  let settings: NotifySettings;
  let visible: boolean;
  let focused: boolean;
  let opened: { readonly issue: string | null; readonly thread: string | null }[];
  let stopped: (string | null)[];
  let notifier: Notifier;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeNotification.shown.length = 0;
    FakeNotification.permission = 'granted';
    FakeAudioContext.tones.length = 0;
    FakeImage.loads = true;
    FakeImage.made = 0;
    vi.stubGlobal('Notification', FakeNotification);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('Image', FakeImage);
    // jsdom の canvas は描けないので偽物に：描いて PNG にする
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(ICON_PNG);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (visible ? 'visible' : 'hidden'),
    });
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    document.title = PROJECT;
    settings = { sound: true, popup: true };
    visible = false;
    focused = false;
    opened = [];
    stopped = [];
    notifier = createNotifier({
      settings: () => settings,
      open: (target) => opened.push(target),
      stopped: (body) => stopped.push(body),
    });
    // 人が一度画面を触った（音の準備）
    document.dispatchEvent(new Event('pointerdown'));
  });

  afterEach(() => {
    notifier.stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('見ていない間に AI が続けて書いたら、静かになってから通知と音を 1 回。題に未読の印、見に来たら消す', async () => {
    const first = aiDrafts(base, '質問の案を出しました');
    const second = aiDrafts(first, '結論の案も出しました');
    notifier.heard(change(base, first));
    vi.advanceTimersByTime(GATHER_MS - 1000);
    notifier.heard(change(first, second));
    vi.advanceTimersByTime(GATHER_MS - 1000);
    expect(FakeNotification.shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);

    expect(FakeNotification.shown).toHaveLength(1);
    const [shown] = FakeNotification.shown;
    expect(shown?.title).toBe(PROJECT);
    expect(shown?.options).toMatchObject({
      body: 'AI：送る文の下書き：質問の案を出しました（ほか 1 件）',
      tag: `ronten:${PROJECT}`,
      renotify: true,
      silent: true,
      icon: ICON_PNG,
    });
    expect(FakeAudioContext.tones.map((t) => t.freq)).toHaveLength(2);
    expect(document.title).toBe(`(1) ${PROJECT}`);

    // 通知を押すと、タブに戻ってその論点を開く
    shown?.onclick?.();
    expect(window.focus).toHaveBeenCalled();
    expect(opened).toEqual([{ issue: I_MOVE, thread: T_MAIL }]);
    expect(shown?.closed).toBe(true);

    visible = true;
    focused = true;
    window.dispatchEvent(new Event('focus'));
    expect(document.title).toBe(PROJECT);
  });

  it('通知のアイコン（PNG）は初めて出すときに 1 度だけ作り、試しの通知にも付ける', async () => {
    await notifier.test(PROJECT);
    notifier.heard(change(base, aiDrafts(base, '届きました')));
    await vi.advanceTimersByTimeAsync(GATHER_MS);

    expect(FakeNotification.shown.map((n) => [n.options.body, n.options.icon])).toEqual([
      ['AI：試しの知らせです', ICON_PNG],
      ['AI：送る文の下書き：届きました', ICON_PNG],
    ]);
    expect(FakeImage.made).toBe(1);
  });

  it('アイコンを作れなければ、アイコンなしで通知する', async () => {
    FakeImage.loads = false;
    await notifier.test(PROJECT);
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeNotification.shown).toHaveLength(1);
    expect(FakeNotification.shown[0]?.options).not.toHaveProperty('icon');
  });

  it('接続が切れたら、通知と下がる 2 音（答えたときと聞き分ける）。押してもタブに戻すだけ（画面は切り替えない）', async () => {
    const waiting: View = { ...base, ai: { live: true } };
    notifier.heard(change(base, waiting));
    for (let t = 0; t <= LOST_MS; t += 3000) {
      vi.advanceTimersByTime(3000);
      notifier.heard(change(base, base));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeNotification.shown.map((n) => n.options.body)).toEqual([LOST_BODY]);
    const [first, second] = FakeAudioContext.tones;
    expect(first && second && second.freq < first.freq).toBe(true);
    FakeNotification.shown[0]?.onclick?.();
    expect(window.focus).toHaveBeenCalled();
    expect(opened).toEqual([]);
    expect(FakeNotification.shown[0]?.closed).toBe(true);
  });

  it('設定がオフなら、何も出さない・鳴らさない', () => {
    settings = { sound: false, popup: false };
    notifier.heard(change(base, aiDrafts(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS * 4);
    // 接続が切れても
    notifier.heard(change(base, { ...base, ai: { live: true } }));
    vi.advanceTimersByTime(LOST_MS * 2);
    notifier.heard(change(base, base));
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
    expect(document.title).toBe(PROJECT);
  });

  it('AI が止まった（接続が切れた・応答なし）ら、設定がオフでも画面の中の知らせを出し、つながり直したら消す', () => {
    settings = { sound: false, popup: false };
    const waiting: View = { ...base, ai: { live: true } };
    notifier.heard(change(base, waiting));
    vi.advanceTimersByTime(LOST_MS);
    notifier.heard(change(waiting, base));
    expect(stopped.filter((s) => s !== null)).toEqual([LOST_BODY]);
    // 一度出したら、同じ切れ目では出し直さない
    vi.advanceTimersByTime(LOST_MS);
    notifier.heard(change(base, base));
    expect(stopped.filter((s) => s !== null)).toEqual([LOST_BODY]);
    notifier.heard(change(base, waiting));
    expect(stopped.at(-1)).toBeNull();

    // 応答なし（自分の操作の返りでも）
    stopped.length = 0;
    notifier.heard(change(base, base, { before: { stalled: false }, after: { stalled: true }, own: true }));
    expect(stopped).toEqual([STALL_BODY]);
    notifier.heard(change(base, base, { before: { stalled: true }, after: null }));
    expect(stopped).toEqual([STALL_BODY]);
    notifier.heard(change(base, waiting));
    expect(stopped.at(-1)).toBeNull();
  });

  it('開いたときから未接続なら、画面の中の知らせも出さない', () => {
    notifier.heard(change(null, base));
    vi.advanceTimersByTime(LOST_MS * 2);
    notifier.heard(change(base, base));
    expect(stopped.filter((s) => s !== null)).toEqual([]);
  });

  it('自分の操作の返り・開いた直後は知らせない（まとめていた AI の往復も、人が触ったら捨てる）', () => {
    notifier.heard(change(null, base));
    const next = aiDrafts(base, '届きました');
    notifier.heard(change(base, next));
    notifier.heard(change(next, round(next, 'human', null), { own: true }));
    vi.advanceTimersByTime(GATHER_MS * 4);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
  });

  it('見ているときは通知を出さず、小さな音だけ', () => {
    visible = true;
    focused = true;
    notifier.heard(change(base, aiDrafts(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(document.title).toBe(PROJECT);
    expect(FakeAudioContext.tones).toHaveLength(2);

    // 見ていないときの音より小さい
    visible = false;
    notifier.heard(change(base, aiDrafts(base, 'もう 1 つ')));
    vi.advanceTimersByTime(GATHER_MS);
    const [here, , away] = FakeAudioContext.tones;
    expect(here && away && here.volume < away.volume).toBe(true);
  });

  it('通知を許可していなければ、通知は出さず音とタブの題だけ。画面を触る前は音を出せない（失敗にしない）', () => {
    FakeNotification.permission = 'denied';
    notifier.stop();
    notifier = createNotifier({
      settings: () => settings,
      open: (target) => opened.push(target),
      stopped: (body) => stopped.push(body),
    });
    notifier.heard(change(base, aiDrafts(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
    expect(document.title).toBe(`(1) ${PROJECT}`);
  });
});
