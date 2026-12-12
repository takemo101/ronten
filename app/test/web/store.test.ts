// @vitest-environment jsdom
// 画面の状態：live の同期（遅れて届いた古い state で、op の結果を戻さない・3 秒ごとに読み直す）・元に戻す・前に開いた往復・
// 最後に開いていた所・AI の応答を待っているか。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decisionId, issueId, threadId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { aiWorkingOn } from '../../src/web/aiTurn';
import type { Reply, RontenApi } from '../../src/web/api';
import { createRontenStore, nextThinking, startPolling, THINKING_STALL_MS } from '../../src/web/store';
import { decision, emptyView, issue, thread } from './sample';
import { fakeServer, memoryResume, memorySeen } from './support';

const I_A = issueId(1);
const I_B = issueId(2);
const T_A = threadId(1);
const D_A = decisionId(1);
/** 最後の往復の番号 */
const ROUND = 3;

/** 論点 2 つ（1 つ目にスレッド 1 つと決定の案 1 つ）と、最後の往復（AI） */
const smallView = (): View =>
  emptyView({
    issues: [issue(1, '論点 A', { threads: [T_A], decisions: [D_A] }), issue(2, '論点 B')],
    threads: [thread(1, I_A, 'mail', 'メール', '論点 A の話', [])],
    decisions: [decision(1, I_A, '案の文', '今回対応', { status: 'proposed', state: 'proposed' })],
    recent: [{ n: ROUND, by: 'ai', at: '2026-12-02T00:00:00.000Z', message: null, changes: [] }],
  });

const titled = (view: View, title: string): View => ({
  ...view,
  issues: view.issues.map((i, n) => (n === 0 ? { ...i, title } : i)),
});

afterEach(() => vi.useRealTimers());

describe('live の同期', () => {
  it('op を送っている間に始めた読み直しの結果は使わない（op の結果を古い state で戻さない）', async () => {
    const base = smallView();
    const poll = Promise.withResolvers<Reply>();
    const api: RontenApi = {
      state: vi.fn(() => poll.promise),
      op: vi.fn(async () => ({ ok: true as const, view: titled(base, 'op のあと') })),
      material: vi.fn(),
    };
    const store = createRontenStore({ mode: 'live', view: base, api });

    const refreshing = store.getState().refresh();
    await store.getState().run({ op: 'settle_thread', thread: T_A, settled: false });
    poll.resolve({ ok: true, view: titled(base, 'op の前') });
    await refreshing;

    expect(store.getState().view?.issues[0]?.title).toBe('op のあと');
  });

  it('読み直しの失敗は出し、次に読めたら消す（op の失敗は、読み直しでは消さない）', async () => {
    const base = smallView();
    const state = vi.fn<RontenApi['state']>().mockResolvedValueOnce({ ok: false, error: 'つながりません' });
    state.mockResolvedValue({ ok: true, view: base });
    const api: RontenApi = { state, op: vi.fn(async () => ({ ok: false as const, error: 'だめ' })), material: vi.fn() };
    const store = createRontenStore({ mode: 'live', view: base, api });

    await store.getState().refresh();
    expect(store.getState().error?.text).toBe('つながりません');
    await store.getState().refresh();
    expect(store.getState().error).toBeNull();
    await store.getState().run({ op: 'settle_thread', thread: T_A, settled: false });
    await store.getState().refresh();
    expect(store.getState().error?.text).toBe('だめ');
  });

  it('3 秒ごとに読み直し、止められる', async () => {
    vi.useFakeTimers();
    const base = smallView();
    const state = vi.fn(async () => ({ ok: true as const, view: base }));
    const store = createRontenStore({ mode: 'live', view: base, api: { state, op: vi.fn(), material: vi.fn() } });
    const stop = startPolling(store);
    await vi.advanceTimersByTimeAsync(9000);
    expect(state).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(9000);
    expect(state).toHaveBeenCalledTimes(3);
  });
});

describe('元に戻す', () => {
  it('できた op のあとに出し、押すと戻す op を送って消える。次の op を送ったら、前の「元に戻す」は消す', async () => {
    const server = fakeServer(smallView());
    const store = createRontenStore({ mode: 'live', view: server.view, api: server.api });
    const undo = {
      text: '決定にしました',
      about: '案の文',
      ops: [{ op: 'unconfirm_decision', decision: D_A }],
    } as const;
    await store.getState().act({ op: 'confirm_decision', decision: D_A }, undo);
    expect(store.getState().undo).toEqual(undo);
    await store.getState().runUndo();
    expect(server.ops).toEqual([
      { op: 'confirm_decision', decision: D_A },
      { op: 'unconfirm_decision', decision: D_A },
    ]);
    expect(store.getState().undo).toBeNull();

    await store.getState().act({ op: 'confirm_decision', decision: D_A }, undo);
    await store.getState().run({ op: 'settle_thread', thread: T_A, settled: false });
    expect(store.getState().undo).toBeNull();
  });

  it('op が失敗したら出さない（エラーを出す）', async () => {
    const server = fakeServer(smallView());
    server.failNext = '決定の案ではありません';
    const store = createRontenStore({ mode: 'live', view: server.view, api: server.api });
    const ok = await store
      .getState()
      .act({ op: 'confirm_decision', decision: D_A }, { text: '決定にしました', about: null, ops: [] });
    expect(ok).toBe(false);
    expect(store.getState().undo).toBeNull();
    expect(store.getState().error?.text).toBe('決定の案ではありません');
  });
});

describe('開く・戻る', () => {
  it('スレッドを開くと、その論点も開く。← はスレッド → 論点 → 一覧', () => {
    const store = createRontenStore({ mode: 'live', view: smallView(), api: null });
    store.getState().openThread(T_A);
    expect(store.getState()).toMatchObject({ page: 'issues', opened: { kind: 'issue', id: I_A }, pane: 'thread' });
    store.getState().back();
    expect(store.getState().pane).toBe('issue');
    store.getState().back();
    expect(store.getState().pane).toBe('list');
  });

  it('最後に開いていた論点を覚え、開き直したらそこから（無くなった論点なら一覧）', () => {
    const resume = memoryResume();
    const first = createRontenStore({ mode: 'live', view: smallView(), api: null, resume });
    first.getState().openIssue(I_B);
    expect(resume.place).toEqual({ page: 'issues', opened: I_B });
    const again = createRontenStore({ mode: 'live', view: smallView(), api: null, resume });
    expect(again.getState()).toMatchObject({
      page: 'issues',
      opened: { kind: 'issue', id: I_B },
      pane: 'issue',
    });
    const gone = createRontenStore({ mode: 'live', view: { ...smallView(), issues: [] }, api: null, resume });
    expect(gone.getState()).toMatchObject({ page: 'issues', opened: null, pane: 'list' });
  });
});

describe('前に開いた往復', () => {
  it('最初の view で前の番号を思い出し、今の最後の往復を覚える（読み直しでは、思い出した番号を変えない）', async () => {
    const base = smallView();
    const seen = memorySeen(base.project, 1);
    const newer: View = {
      ...base,
      recent: [{ n: ROUND + 1, by: 'ai', at: '2026-12-02T01:00:00.000Z', message: null, changes: [] }, ...base.recent],
    };
    const api: RontenApi = {
      state: vi.fn(async () => ({ ok: true as const, view: newer })),
      op: vi.fn(),
      material: vi.fn(),
    };
    const store = createRontenStore({ mode: 'live', view: base, api, seen });
    expect(store.getState().since).toBe(1);
    expect(seen.saved.get(base.project)).toBe(ROUND);

    await store.getState().refresh();
    expect(store.getState().since).toBe(1);
    expect(seen.saved.get(base.project)).toBe(ROUND + 1);
  });
});

describe('AI の応答待ち', () => {
  const base = smallView();
  const withInbox = (count: number, live = false, issues: View['inbox']['issues'] = []): View => ({
    ...base,
    ai: { live },
    inbox: { count, changes: Array.from({ length: count }, (_, i) => `変更 ${i}`), issues },
  });
  const aiRound = (view: View, n: number): View => ({
    ...view,
    recent: [{ n, by: 'ai', at: '2026-12-02T02:00:00.000Z', message: null, changes: [] }, ...view.recent],
  });

  it('受信箱が空になったら待ち始め（渡した受信箱が触った論点を覚える）、AI の往復が届いたら終わる', () => {
    const thinking = nextThinking(withInbox(2, false, [I_B]), withInbox(0), null, 1000);
    expect(thinking).toEqual({ after: ROUND, since: 1000, issues: [I_B], stalled: false });
    expect(nextThinking(withInbox(0), withInbox(0), thinking, 2000)).toBe(thinking);
    expect(nextThinking(withInbox(0), aiRound(withInbox(0), ROUND + 1), thinking, 3000)).toBeNull();
  });

  it('AI がまた画面を待ち始めたら終わる。受信箱が空のままなら待ち始めない', () => {
    const thinking = nextThinking(withInbox(1), withInbox(0), null, 0);
    expect(nextThinking(withInbox(0), withInbox(0, true), thinking, 10)).toBeNull();
    expect(nextThinking(withInbox(0), withInbox(0), null, 0)).toBeNull();
  });

  it('渡してから 2 分応答が無ければ「応答なし」（作業中にしない）。そのあと AI の往復が届いたら終わる', () => {
    const thinking = nextThinking(withInbox(1, false, [I_B]), withInbox(0), null, 0);
    expect(nextThinking(withInbox(0), withInbox(0), thinking, THINKING_STALL_MS)).toBe(thinking);
    const stalled = nextThinking(withInbox(0), withInbox(0), thinking, THINKING_STALL_MS + 1);
    expect(stalled).toEqual({ after: ROUND, since: 0, issues: [I_B], stalled: true });
    expect(aiWorkingOn(withInbox(0), stalled, I_B)).toBe(false);
    expect(aiWorkingOn(withInbox(0), thinking, I_B)).toBe(true);
    expect(aiWorkingOn(withInbox(0), thinking, I_A)).toBe(false);
    expect(nextThinking(withInbox(0), aiRound(withInbox(0), ROUND + 1), stalled, 60 * 60 * 1000)).toBeNull();
  });
});
