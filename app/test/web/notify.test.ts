// @vitest-environment jsdom
// AI が答えたときの知らせ：知らせるかと文（純粋な関数）と、まとめ方・出し方（OS の通知と音は偽物を差し込む）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View, ViewTodo } from '../../src/shared/model';
import {
  createNotifier,
  GATHER_MS,
  LOST_BODY,
  LOST_MS,
  linkOf,
  NO_LINK,
  type Notifier,
  type NotifySettings,
  noticeOf,
  STALL_BODY,
  type ViewChange,
} from '../../src/web/notify';
import { issueIdOf } from '../support/ids';
import { sampleView } from './support';

const AT = '2026-12-01T00:00:00.000Z';

/** AI（か人）の往復を 1 つ足す（extra でほかの欄も変える） */
function round(view: View, by: 'ai' | 'human', message: string | null, extra: Partial<View> = {}): View {
  const n = (view.recent[0]?.n ?? 0) + 1;
  return { ...view, ...extra, recent: [{ n, by, at: AT, message, changes: [] }, ...view.recent] };
}

/** AI がメッセージを書いた往復 */
function aiSays(view: View, text: string, issue: string | null = null): View {
  const n = (view.recent[0]?.n ?? 0) + 1;
  return round(view, 'ai', null, {
    messages: [
      ...view.messages,
      { at: AT, round: n, text, read: false, issue: issue === null ? null : issueIdOf(issue), item: null },
    ],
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
  const base = sampleView('live');

  it('AI のメッセージが届いたら 1 回知らせる：題は案件名、本文は「AI：」と頭（ID は題に読み替える）、押したらその論点', () => {
    const notice = noticeOf(change(base, aiSays(base, 'I-002 の質問の案を出しました', 'I-002')));
    expect(notice).toEqual({
      title: '経費精算システムの刷新',
      body: 'AI：「交通費の自動計算」の質問の案を出しました',
      issue: 'I-002',
      stopped: false,
    });
  });

  it('自分の操作の返り・人の往復・開いた直後（前が無い）は知らせない', () => {
    expect(noticeOf(change(base, aiSays(base, '届きました'), { own: true }))).toBeNull();
    expect(noticeOf(change(base, round(base, 'human', null)))).toBeNull();
    expect(noticeOf(change(null, aiSays(base, '届きました')))).toBeNull();
    // 前からあるもの（同じ view を読み直しただけ）
    expect(noticeOf(change(base, base))).toBeNull();
  });

  it('続けて書いた往復（メッセージ 2 つ）は、1 回の知らせにまとめる（ほか n 件）', () => {
    const next = aiSays(aiSays(base, '1 つめ'), '2 つめ');
    expect(noticeOf(change(base, next))?.body).toBe('AI：1 つめ（ほか 1 件）');
  });

  it('依頼に答えた・AI が人のやることを作ったら知らせる。人の操作や日にちで生まれるやること（送る）だけなら知らせない', () => {
    const answered = round(base, 'ai', null, {
      requests: base.requests.map((r) =>
        r.answer === null ? { ...r, answer: { text: '課長に聞く質問を足しました', at: AT, changed: [] } } : r,
      ),
    });
    expect(noticeOf(change(base, answered))).toMatchObject({ body: 'AI：課長に聞く質問を足しました', issue: 'I-001' });

    const todo = (kind: ViewTodo['kind'], text: string): ViewTodo => ({
      kind,
      issue: issueIdOf('I-003'),
      item: null,
      party: '新しい相手',
      text,
    });
    const drafted = round(base, 'ai', null, { todo: [todo('draft', '質問を確かめる：「振込日は」'), ...base.todo] });
    expect(noticeOf(change(base, drafted))).toMatchObject({ body: 'AI：質問を確かめる：「振込日は」', issue: 'I-003' });
    const send = round(base, 'ai', null, { todo: [todo('send', '新しい相手に質問 1 件を送る'), ...base.todo] });
    expect(noticeOf(change(base, send))).toBeNull();
  });

  it('人が AI の応答を待っていたら、人に向いたものが無くても往復の一言で知らせる', () => {
    const next = round(base, 'ai', '読み直しました');
    expect(noticeOf(change(base, next))).toBeNull();
    expect(noticeOf(change(base, next, { before: { stalled: false } }))?.body).toBe('AI：読み直しました');
  });

  it('「応答なし」になったときに 1 回だけ、『続けて』を促す（なり続けている間は知らせない）', () => {
    expect(noticeOf(change(base, base, { before: { stalled: false }, after: { stalled: true } }))).toEqual({
      title: '経費精算システムの刷新',
      body: STALL_BODY,
      issue: null,
      stopped: true,
    });
    expect(noticeOf(change(base, base, { before: { stalled: true }, after: { stalled: true } }))).toBeNull();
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
  const off = sampleView('live');
  const waiting: View = { ...off, ai: { live: true } };
  const LOST = LOST_MS / 1000;

  it('つながっていた AI が「未接続」のまま続いたら、最後につながっていたときから LOST_MS で 1 回（AI が止まった知らせ）', () => {
    expect(lostAt([...every(0, 30, waiting), ...every(33, 300, off)])).toEqual([30 + LOST]);
    const r = linkOf({ seen: true, last: 0, told: false }, change(off, off), LOST_MS);
    expect(r.notice).toEqual({ title: '経費精算システムの刷新', body: LOST_BODY, issue: null, stopped: true });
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
  const base = sampleView('live');
  let settings: NotifySettings;
  let visible: boolean;
  let focused: boolean;
  let opened: (string | null)[];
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
    document.title = '経費精算システムの刷新';
    settings = { sound: true, popup: true };
    visible = false;
    focused = false;
    opened = [];
    stopped = [];
    notifier = createNotifier({
      settings: () => settings,
      open: (issue) => opened.push(issue),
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
    const first = aiSays(base, '質問の案を出しました', 'I-002');
    const second = aiSays(first, '結論の案も出しました', 'I-001');
    notifier.heard(change(base, first));
    vi.advanceTimersByTime(GATHER_MS - 1000);
    notifier.heard(change(first, second));
    vi.advanceTimersByTime(GATHER_MS - 1000);
    expect(FakeNotification.shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);

    expect(FakeNotification.shown).toHaveLength(1);
    const [shown] = FakeNotification.shown;
    expect(shown?.title).toBe('経費精算システムの刷新');
    expect(shown?.options).toMatchObject({
      body: 'AI：質問の案を出しました（ほか 1 件）',
      tag: 'ronten:経費精算システムの刷新',
      renotify: true,
      silent: true,
      icon: ICON_PNG,
    });
    expect(FakeAudioContext.tones.map((t) => t.freq)).toHaveLength(2);
    expect(document.title).toBe('(1) 経費精算システムの刷新');

    // 通知を押すと、タブに戻ってその論点を開く
    shown?.onclick?.();
    expect(window.focus).toHaveBeenCalled();
    expect(opened).toEqual(['I-002']);
    expect(shown?.closed).toBe(true);

    visible = true;
    focused = true;
    window.dispatchEvent(new Event('focus'));
    expect(document.title).toBe('経費精算システムの刷新');
  });

  it('通知のアイコン（PNG）は初めて出すときに 1 度だけ作り、試しの通知にも付ける', async () => {
    await notifier.test('経費精算システムの刷新');
    notifier.heard(change(base, aiSays(base, '届きました')));
    await vi.advanceTimersByTimeAsync(GATHER_MS);

    expect(FakeNotification.shown.map((n) => [n.options.body, n.options.icon])).toEqual([
      ['AI：試しの知らせです', ICON_PNG],
      ['AI：届きました', ICON_PNG],
    ]);
    expect(FakeImage.made).toBe(1);
  });

  it('アイコンを作れなければ、アイコンなしで通知する', async () => {
    FakeImage.loads = false;
    await notifier.test('経費精算システムの刷新');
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
    notifier.heard(change(base, aiSays(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS * 4);
    // 接続が切れても
    notifier.heard(change(base, { ...base, ai: { live: true } }));
    vi.advanceTimersByTime(LOST_MS * 2);
    notifier.heard(change(base, base));
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
    expect(document.title).toBe('経費精算システムの刷新');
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
    const next = aiSays(base, '届きました');
    notifier.heard(change(base, next));
    notifier.heard(change(next, round(next, 'human', null), { own: true }));
    vi.advanceTimersByTime(GATHER_MS * 4);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
  });

  it('見ているときは通知を出さず、小さな音だけ', () => {
    visible = true;
    focused = true;
    notifier.heard(change(base, aiSays(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(document.title).toBe('経費精算システムの刷新');
    expect(FakeAudioContext.tones).toHaveLength(2);

    // 見ていないときの音より小さい
    visible = false;
    notifier.heard(change(base, aiSays(base, 'もう 1 つ')));
    vi.advanceTimersByTime(GATHER_MS);
    const [here, , away] = FakeAudioContext.tones;
    expect(here && away && here.volume < away.volume).toBe(true);
  });

  it('通知を許可していなければ、通知は出さず音とタブの題だけ。画面を触る前は音を出せない（失敗にしない）', () => {
    FakeNotification.permission = 'denied';
    notifier.stop();
    notifier = createNotifier({
      settings: () => settings,
      open: (issue) => opened.push(issue),
      stopped: (body) => stopped.push(body),
    });
    notifier.heard(change(base, aiSays(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
    expect(document.title).toBe('(1) 経費精算システムの刷新');
  });
});
