// AI の状態の印の分類（web/aiTurn.ts）：つながらないが最優先、届けている・応答なし・考え中・待機中・未接続の順。答えを待っている問い。
import { describe, expect, it } from 'vitest';
import { issueId, threadId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { aiState, waitingAsks } from '../../src/web/aiTurn';
import { emptyView, message, thread } from './sample';

const view = (count: number, live: boolean): View =>
  emptyView({
    ai: { live },
    inbox: { count, changes: Array.from({ length: count }, (_, i) => `変更 ${i}`), issues: [] },
  });
const thinking = { stalled: false };
const stalled = { stalled: true };

describe('aiState', () => {
  it('画面のサーバーにつながらないときは、ほかの状態より先に「停止」', () => {
    expect(aiState(view(2, true), stalled, true)).toMatchObject({ kind: 'down', stopped: false });
  });

  it('AI が待っていて伝えることがあれば、応答なしより先に「届けている」', () => {
    expect(aiState(view(2, true), stalled, false)).toMatchObject({
      kind: 'busy',
      text: '決めたことを AI に届けています',
      stopped: false,
    });
  });

  it('応答なしは考え中より先で、止まっている扱い（伝えることの数と『続けて』を出す）', () => {
    expect(aiState(view(2, false), stalled, false)).toMatchObject({ kind: 'quiet', stopped: true });
    expect(aiState(view(0, true), stalled, false).kind).toBe('quiet');
    expect(aiState(view(0, true), thinking, false)).toMatchObject({ kind: 'busy', text: 'AI が考えています' });
  });

  it('考えていなければ、AI が待っているかで待機中か未接続（未接続は止まっている扱い）', () => {
    expect(aiState(view(0, true), null, false)).toMatchObject({ kind: 'waiting', stopped: false });
    expect(aiState(view(3, false), null, false)).toMatchObject({ kind: 'off', stopped: true });
  });
});

describe('waitingAsks', () => {
  it('答えていない問いだけを、スレッドの中、外の順に（答えた・クリアした問いとほかのメッセージは出さない）', () => {
    const I = issueId(1);
    const T = threadId(1);
    const v = emptyView({
      threads: [
        thread(1, I, 'mail', 'メール', '話', [
          message(1, T, I, 'said', '発言'),
          message(2, T, I, 'ask', 'スレッドの問い'),
          message(3, T, I, 'ask', '答えた問い', { answered: true }),
        ]),
      ],
      asks: [
        message(4, null, I, 'ask', '論点の問い'),
        message(5, null, null, 'ask', 'クリアした問い', { cleared: true }),
      ],
    });
    expect(waitingAsks(v).map((m) => m.text)).toEqual(['スレッドの問い', '論点の問い']);
  });
});
