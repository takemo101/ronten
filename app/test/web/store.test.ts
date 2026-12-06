// @vitest-environment jsdom
// live の同期：遅れて届いた古い state で、op の結果を戻さない。3 秒ごとに読み直す。前に開いた往復を覚える。AI の応答を待っているかを見分ける。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../../src/shared/model';
import { aiWorkingOn } from '../../src/web/aiTurn';
import type { Reply, RontenApi } from '../../src/web/api';
import { createRontenStore, nextThinking, startPolling, THINKING_STALL_MS } from '../../src/web/store';
import { issueIdOf } from '../support/ids';
import { memorySeen, sampleView } from './support';

const titled = (view: View, title: string): View => ({
  ...view,
  issues: view.issues.map((i, n) => (n === 0 ? { ...i, title } : i)),
});

afterEach(() => vi.useRealTimers());

describe('live の同期', () => {
  it('op を送っている間に始めた読み直しの結果は使わない（op の結果を古い state で戻さない）', async () => {
    const base = sampleView('live');
    const poll = Promise.withResolvers<Reply>();
    const api: RontenApi = {
      state: vi.fn(() => poll.promise),
      op: vi.fn(async () => ({ ok: true as const, view: titled(base, 'op のあと') })),
      report: vi.fn(),
    };
    const store = createRontenStore({ mode: 'live', view: base, api });

    const refreshing = store.getState().refresh();
    await store.getState().run({ op: 'park', issue: issueIdOf('I-001'), parked: true });
    poll.resolve({ ok: true, view: titled(base, 'op の前') });
    await refreshing;

    expect(store.getState().view?.issues[0]?.title).toBe('op のあと');
  });

  it('読み直しの失敗は出し、次に読めたら消す（op の失敗は、読み直しでは消さない）', async () => {
    const base = sampleView('live');
    const state = vi.fn<RontenApi['state']>().mockResolvedValueOnce({ ok: false, error: 'つながりません' });
    state.mockResolvedValue({ ok: true, view: base });
    const api: RontenApi = { state, op: vi.fn(async () => ({ ok: false as const, error: 'だめ' })), report: vi.fn() };
    const store = createRontenStore({ mode: 'live', view: base, api });

    await store.getState().refresh();
    expect(store.getState().error?.text).toBe('つながりません');
    await store.getState().refresh();
    expect(store.getState().error).toBeNull();
    await store.getState().run({ op: 'read_messages' });
    await store.getState().refresh();
    expect(store.getState().error?.text).toBe('だめ');
  });

  it('3 秒ごとに読み直し、止められる', async () => {
    vi.useFakeTimers();
    const base = sampleView('live');
    const state = vi.fn(async () => ({ ok: true as const, view: base }));
    const store = createRontenStore({ mode: 'live', view: base, api: { state, op: vi.fn(), report: vi.fn() } });
    const stop = startPolling(store);
    await vi.advanceTimersByTimeAsync(9000);
    expect(state).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(9000);
    expect(state).toHaveBeenCalledTimes(3);
  });
});

describe('AI に頼む欄', () => {
  it('ほかのページで開いた全体の欄は、ページを移ると閉じる（同じページの中では開いたまま）', () => {
    const store = createRontenStore({ mode: 'live', view: sampleView('live'), api: null });
    store.getState().go('knowledge');
    store.getState().openAi({ all: true });
    store.getState().go('knowledge');
    expect(store.getState().ai.open).toBe(true);
    store.getState().go('home');
    expect(store.getState().ai.open).toBe(false);
    store.getState().openAi({ all: true });
    store.getState().openIssue('I-001');
    expect(store.getState().ai.open).toBe(false);
    store.getState().openAi({ all: false });
    store.getState().openIssue('I-002');
    expect(store.getState().ai.open).toBe(true);
  });
});

describe('前に開いた往復', () => {
  it('最初の view で前の番号を思い出し、今の最後の往復を覚える（読み直しでは、思い出した番号を変えない）', async () => {
    const base = sampleView('live');
    const seen = memorySeen(base.project, 4);
    const newer: View = {
      ...base,
      recent: [
        { n: 8, by: 'ai', at: '2026-12-01T01:00:00.000Z', message: null, changes: ['あらすじを書き直した'] },
        ...base.recent,
      ],
    };
    const api: RontenApi = {
      state: vi.fn(async () => ({ ok: true as const, view: newer })),
      op: vi.fn(),
      report: vi.fn(),
    };
    const store = createRontenStore({ mode: 'live', view: base, api, seen });
    expect(store.getState().since).toBe(4);
    expect(seen.saved.get(base.project)).toBe(7);

    await store.getState().refresh();
    expect(store.getState().since).toBe(4);
    expect(seen.saved.get(base.project)).toBe(8);
  });

  it('最初の view が無い live は、読めたときに思い出す。覚えていなければ印を出さない（null）', async () => {
    const base = sampleView('live');
    const seen = memorySeen(base.project, null);
    const api: RontenApi = {
      state: vi.fn(async () => ({ ok: true as const, view: base })),
      op: vi.fn(),
      report: vi.fn(),
    };
    const store = createRontenStore({ mode: 'live', view: null, api, seen });
    await store.getState().refresh();
    expect(store.getState().since).toBeNull();
    expect(seen.saved.get(base.project)).toBe(7);
  });
});

describe('AI の応答待ち', () => {
  const base = sampleView('live');
  const withInbox = (count: number, live = false, issues: readonly string[] = []): View => ({
    ...base,
    ai: { live },
    inbox: {
      count,
      changes: Array.from({ length: count }, (_, i) => `変更 ${i}`),
      issues: issues.map(issueIdOf),
    },
  });
  const aiRound = (view: View, n: number): View => ({
    ...view,
    recent: [
      { n, by: 'ai', at: '2026-12-01T02:00:00.000Z', message: null, changes: ['結論の案を出した'] },
      ...view.recent,
    ],
  });

  it('受信箱が空になったら待ち始め（渡した受信箱が触った論点を覚える）、AI の往復が届いたら終わる', () => {
    const thinking = nextThinking(withInbox(2, false, ['I-002']), withInbox(0), null, 1000);
    expect(thinking).toEqual({ after: 7, since: 1000, issues: ['I-002'], stalled: false });
    expect(nextThinking(withInbox(0), withInbox(0), thinking, 2000)).toBe(thinking);
    expect(nextThinking(withInbox(0), aiRound(withInbox(0), 8), thinking, 3000)).toBeNull();
  });

  it('AI がまた画面を待ち始めたら終わる。受信箱が空のままなら待ち始めない', () => {
    const thinking = nextThinking(withInbox(1), withInbox(0), null, 0);
    expect(nextThinking(withInbox(0), withInbox(0, true), thinking, 10)).toBeNull();
    expect(nextThinking(withInbox(0), withInbox(0), null, 0)).toBeNull();
  });

  it('渡してから 2 分応答が無ければ「応答なし」（作業中にしない）。そのあと AI の往復が届くか、また待ち始めたら終わる', () => {
    const thinking = nextThinking(withInbox(1, false, ['I-002']), withInbox(0), null, 0);
    expect(nextThinking(withInbox(0), withInbox(0), thinking, THINKING_STALL_MS)).toBe(thinking);
    const stalled = nextThinking(withInbox(0), withInbox(0), thinking, THINKING_STALL_MS + 1);
    expect(stalled).toEqual({ after: 7, since: 0, issues: ['I-002'], stalled: true });
    expect(aiWorkingOn(withInbox(0), stalled, issueIdOf('I-002'))).toBe(false);
    expect(aiWorkingOn(withInbox(0), thinking, issueIdOf('I-002'))).toBe(true);
    expect(nextThinking(withInbox(0), withInbox(0), stalled, 60 * 60 * 1000)).toBe(stalled);
    expect(nextThinking(withInbox(0), aiRound(withInbox(0), 8), stalled, 60 * 60 * 1000)).toBeNull();
  });
});
