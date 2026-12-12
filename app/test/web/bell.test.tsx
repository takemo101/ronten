// @vitest-environment jsdom
// ベル（お知らせ）：「AI から」（解説・答え・きょうの報告）と「最近の変化」の切り替え、開くと既読（ブラウザに覚える。状態に書かない）、
// 押すとその場所へ。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { issueId, messageId, threadId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { emptyView, issue, message, thread } from './sample';
import { fakeServer, installBrowserFakes, memoryBell, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const EARLIER = '2026-12-01T09:00:00.000Z';
const LATER = '2026-12-03T09:00:00.000Z';
const I_A = issueId(1);
const T_A = threadId(1);
const ASK = messageId(10);

/**
 * AI から 3 件（Backlog のスレッドの解説が新しく、全体の問いへの答えときょうの報告は前）と、
 * 往復 2 つ（新しい 2 番の変化の文はスレッドの ID を含む）
 */
const bellView = (): View =>
  emptyView({
    issues: [issue(1, '連絡手段', { threads: [T_A] })],
    threads: [
      thread(1, I_A, 'backlog', 'LIB-12', 'SMS の扱い', [
        message(40, T_A, I_A, 'note', 'SMS を次期に回すと、**予算の確認**が要ります。', { created: LATER }),
      ]),
    ],
    asks: [
      message(10, null, null, 'ask', 'まだ決まっていないことは？', {
        author: 'human',
        answered: true,
        created: EARLIER,
      }),
      message(11, null, null, 'note', '移行の範囲です。', { replyTo: ASK, created: EARLIER }),
    ],
    brief: { text: '取り込みました。', at: EARLIER, round: 2, behind: 0 },
    recent: [
      { n: 2, by: 'ai', at: LATER, message: null, changes: ['S-001 に 2 件取り込んだ'] },
      { n: 1, by: 'ai', at: EARLIER, message: null, changes: [] },
    ],
  });

const bell = () => screen.getByRole('button', { name: /^お知らせ/u });
const sheet = () => screen.getByRole('dialog', { name: 'お知らせ' });

describe('ベル', () => {
  it('開いたことが無ければ AI からはどれも新しい。開くと既読を覚え、数が消える（この回は「新しい」のまま）', async () => {
    const user = userEvent.setup();
    const view = bellView();
    const memory = memoryBell();
    renderApp({ view, server: fakeServer(view), bellSeen: memory });
    // 解説・全体の答え・きょうの報告
    expect(bell()).toHaveAccessibleName('お知らせ（AI から 新しい 3 件）');
    await user.click(bell());
    expect(memory.mark).toEqual({ at: LATER, round: 2 });
    expect(bell()).toHaveAccessibleName('お知らせ');
    const list = within(sheet()).getByRole('region', { name: 'AI から' });
    const items = within(list).getAllByRole('listitem');
    // 新しい順：解説（スレッド）→ きょうの報告・答え
    expect(items[0]).toHaveTextContent('解説');
    expect(items[0]).toHaveTextContent('連絡手段 › SMS の扱い');
    expect(items[0]).toHaveTextContent('新しい');
    expect(within(sheet()).getByRole('button', { name: /AI から/u })).toHaveTextContent('3');
  });

  it('覚えた既読より新しいものだけに印。「最近の変化」に切り替えると往復の変化（ID は題に）', async () => {
    const user = userEvent.setup();
    const view = bellView();
    renderApp({ view, server: fakeServer(view), bellSeen: memoryBell({ at: '2026-12-02T00:00:00.000Z', round: 1 }) });
    expect(bell()).toHaveAccessibleName('お知らせ（AI から 新しい 1 件）');
    await user.click(bell());
    const items = within(within(sheet()).getByRole('region', { name: 'AI から' })).getAllByRole('listitem');
    expect(items.filter((i) => i.hasAttribute('data-new'))).toHaveLength(1);
    await user.click(within(sheet()).getByRole('button', { name: /^最近の変化/u }));
    const changes = within(sheet()).getByRole('region', { name: '最近の変化' });
    expect(changes).toHaveTextContent('AI');
    expect(changes).toHaveTextContent(/Backlog LIB-12「SMS の扱い」.*に 2 件取り込んだ/u);
    expect(changes).not.toHaveTextContent('S-001');
    expect(changes).toHaveTextContent('新しい');
  });

  it('「スレッドを開く」でその場所へ移り、シートを閉じる。きょうの報告は きょう へ', async () => {
    const user = userEvent.setup();
    const view = bellView();
    const first = renderApp({ view, server: fakeServer(view), bellSeen: memoryBell() });
    act(() => first.store.getState().go('people'));
    await user.click(bell());
    await user.click(within(sheet()).getByRole('button', { name: /スレッドを開く/u }));
    expect(first.store.getState().page).toBe('issues');
    expect(first.store.getState().thread).toBe(T_A);
    expect(screen.queryByRole('dialog', { name: 'お知らせ' })).toBeNull();
    first.unmount();

    const second = renderApp({ view, server: fakeServer(view), bellSeen: memoryBell() });
    act(() => second.store.getState().go('people'));
    await user.click(bell());
    await user.click(within(sheet()).getByRole('button', { name: /きょうを開く/u }));
    expect(second.store.getState().page).toBe('home');
  });
});
