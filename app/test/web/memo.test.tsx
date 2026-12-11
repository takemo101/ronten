// @vitest-environment jsdom
// 人のメモ：AI に聞く欄の「メモとして残す」（memo の op。全体では出さない）・会話に積む・チャットの付箋（隠す）・論点の欄の「メモ」の節（新しい順・隠したものは畳んで戻す）。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageId } from '../../src/shared/ids';
import type { View, ViewMessage } from '../../src/shared/model';
import { I_NOTICE, ME, S_BACKLOG, sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const panel = () => screen.getByRole('complementary', { name: 'AI に聞く' });
const box = () => within(panel()).getByRole('textbox', { name: 'AI に聞くこと' });
const chat = () => screen.getByRole('region', { name: 'スレッド' });
const mid = () => screen.getByRole('region', { name: '論点' });

/** 見本に、スレッドのメモ 1 つと、論点のメモ 2 つ（古い・新しい）を足す */
function withMemos(view: View, hidden = false): View {
  const base = view.asks[0];
  if (!base) throw new Error('見本に問いが無い');
  const memo = (n: number, thread: ViewMessage['thread'], text: string, at: string): ViewMessage => ({
    ...base,
    id: messageId(n),
    thread,
    issue: I_NOTICE,
    kind: 'memo',
    by: ME,
    author: 'human',
    text,
    at,
    created: at,
    answered: false,
    hidden: false,
  });
  return {
    ...view,
    threads: view.threads.map((t) =>
      t.id === S_BACKLOG
        ? {
            ...t,
            messages: [...t.messages, memo(40, S_BACKLOG, '鈴木さんは電話のほうが早い', '2026-12-02T09:00:00.000Z')],
          }
        : t,
    ),
    asks: [
      ...view.asks,
      memo(41, null, '古いメモ：SMS の単価を調べる', '2026-12-01T10:00:00.000Z'),
      { ...memo(42, null, '新しいメモ：予算は来期', '2026-12-03T10:00:00.000Z'), hidden },
    ],
  };
}

function openNotice(view: View) {
  const user = userEvent.setup();
  const server = fakeServer(view);
  const rendered = renderApp({ view, server });
  act(() => rendered.store.getState().openIssue(I_NOTICE));
  return { user, server, ...rendered };
}

describe('メモとして残す（AI に聞く欄）', () => {
  it('スレッド・論点ではメモとして残すと memo の op を送り（AI には聞かない）、入力を空にする。全体では出さない', async () => {
    const { user, server, store } = openNotice(sampleView());
    await user.type(box(), '鈴木さんの返事は来週');
    await user.click(within(panel()).getByRole('button', { name: 'メモとして残す' }));
    expect(server.ops).toEqual([{ op: 'memo', thread: S_BACKLOG, issue: I_NOTICE, text: '鈴木さんの返事は来週' }]);
    expect(box()).toHaveValue('');

    act(() => store.getState().setAiScope('issue'));
    await user.type(box(), '論点の覚え書き');
    await user.click(within(panel()).getByRole('button', { name: 'メモとして残す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'memo', thread: null, issue: I_NOTICE, text: '論点の覚え書き' });

    act(() => store.getState().setAiScope('all'));
    expect(within(panel()).queryByRole('button', { name: 'メモとして残す' })).toBeNull();
  });

  it('会話に、その対象に残したメモを積む（隠したものは出さない）', () => {
    const { store } = openNotice(withMemos(sampleView(), true));
    expect(within(panel()).getByRole('article', { name: 'あなたのメモ' })).toHaveTextContent(
      '鈴木さんは電話のほうが早い',
    );
    act(() => store.getState().setAiScope('issue'));
    const memos = within(panel()).getAllByRole('article', { name: 'あなたのメモ' });
    expect(memos.map((m) => m.textContent)).toEqual([expect.stringContaining('古いメモ：SMS の単価を調べる')]);
  });
});

describe('メモを見る', () => {
  it('スレッドのメモはチャットに付箋のカードで出て、「…」から隠せる', async () => {
    const { user, server } = openNotice(withMemos(sampleView()));
    const card = within(chat()).getByRole('article', { name: 'メモ' });
    expect(card).toHaveTextContent('メモ');
    expect(card).toHaveTextContent('鈴木さんは電話のほうが早い');
    await user.click(within(card).getByRole('button', { name: 'メモの操作' }));
    await user.click(screen.getByRole('menuitem', { name: '隠す' }));
    expect(server.ops).toEqual([{ op: 'hide_message', message: messageId(40) }]);
  });

  it('論点のメモは論点の欄の「メモ」の節に新しい順。隠したメモは畳んで「戻す」', async () => {
    const { user, server } = openNotice(withMemos(sampleView(), true));
    const section = within(mid()).getByRole('region', { name: 'メモ' });
    expect(section.querySelector('.msg-hidden summary')).toHaveTextContent('隠したメモ');
    expect(
      within(section)
        .getAllByRole('article', { name: 'メモ' })
        .map((a) => a.textContent),
    ).toEqual([expect.stringContaining('古いメモ：SMS の単価を調べる')]);
    const order = [...section.querySelectorAll('.msg-hidden, .memo-card')].map((e) => e.className);
    expect(order).toEqual(['msg-hidden', 'memo-card']);
    await user.click(within(section).getByText('隠したメモ'));
    await user.click(within(section).getByRole('button', { name: '戻す' }));
    expect(server.ops).toEqual([{ op: 'unhide_message', message: messageId(42) }]);
  });
});
