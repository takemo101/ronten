// @vitest-environment jsdom
// AI が答えたときの知らせ：知らせるかと文（純粋な関数）と、まとめ方・出し方（OS の通知と音は偽物を差し込む）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View, ViewTodo } from '../../src/shared/model';
import {
  createNotifier,
  GATHER_MS,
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
    });
    expect(noticeOf(change(base, base, { before: { stalled: true }, after: { stalled: true } }))).toBeNull();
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
    notifier = createNotifier({ settings: () => settings, open: (issue) => opened.push(issue) });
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

  it('設定がオフなら、何も出さない・鳴らさない', () => {
    settings = { sound: false, popup: false };
    notifier.heard(change(base, aiSays(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS * 4);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
    expect(document.title).toBe('経費精算システムの刷新');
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
    notifier = createNotifier({ settings: () => settings, open: (issue) => opened.push(issue) });
    notifier.heard(change(base, aiSays(base, '届きました')));
    vi.advanceTimersByTime(GATHER_MS);
    expect(FakeNotification.shown).toHaveLength(0);
    expect(FakeAudioContext.tones).toHaveLength(0);
    expect(document.title).toBe('(1) 経費精算システムの刷新');
  });
});
