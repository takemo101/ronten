// @vitest-environment jsdom
// ベル（お知らせ）：「AI から」（解説・答え・きょうの報告）と「最近の変化」の切り替え、開くと既読（ブラウザに覚える。状態に書かない）、
// 押すとその場所へ。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { S_BACKLOG, sampleView } from './sample';
import { fakeServer, installBrowserFakes, memoryBell, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const LATER = '2026-12-03T09:00:00.000Z';

/** Backlog のスレッドに AI の解説を 1 つ足した view（きょうの報告・全体の答えより新しい） */
function withNote(view: View): View {
  return {
    ...view,
    threads: view.threads.map((t) =>
      t.id === S_BACKLOG
        ? {
            ...t,
            messages: [
              ...t.messages,
              {
                ...(t.messages[0] ?? view.asks[0]),
                id: messageId(40),
                kind: 'note' as const,
                by: null,
                author: 'ai' as const,
                at: null,
                key: null,
                text: 'SMS を次期に回すと、**予算の確認**が要ります。',
                created: LATER,
              },
            ],
          }
        : t,
    ),
  } as View;
}

const bell = () => screen.getByRole('button', { name: /^お知らせ/u });
const sheet = () => screen.getByRole('dialog', { name: 'お知らせ' });

describe('ベル', () => {
  it('開いたことが無ければ AI からはどれも新しい。開くと既読を覚え、数が消える（この回は「新しい」のまま）', async () => {
    const user = userEvent.setup();
    const view = withNote(sampleView());
    const memory = memoryBell();
    renderApp({ view, server: fakeServer(view), bellSeen: memory });
    // 解説・全体の答え・きょうの報告
    expect(bell()).toHaveAccessibleName('お知らせ（AI から 新しい 3 件）');
    await user.click(bell());
    expect(memory.mark).toEqual({ at: LATER, round: 3 });
    expect(bell()).toHaveAccessibleName('お知らせ');
    const list = within(sheet()).getByRole('region', { name: 'AI から' });
    const items = within(list).getAllByRole('listitem');
    // 新しい順：解説（スレッド）→ きょうの報告・答え
    expect(items[0]).toHaveTextContent('解説');
    expect(items[0]).toHaveTextContent('予約の連絡手段 › 予約の連絡手段');
    expect(items[0]).toHaveTextContent('新しい');
    expect(within(sheet()).getByRole('button', { name: /AI から/u })).toHaveTextContent('3');
  });

  it('覚えた既読より新しいものだけに印。「最近の変化」に切り替えると往復の変化（ID は題に）', async () => {
    const user = userEvent.setup();
    const view = withNote(sampleView());
    renderApp({ view, server: fakeServer(view), bellSeen: memoryBell({ at: '2026-12-02T00:00:00.000Z', round: 2 }) });
    expect(bell()).toHaveAccessibleName('お知らせ（AI から 新しい 1 件）');
    await user.click(bell());
    const items = within(within(sheet()).getByRole('region', { name: 'AI から' })).getAllByRole('listitem');
    expect(items.filter((i) => i.hasAttribute('data-new'))).toHaveLength(1);
    await user.click(within(sheet()).getByRole('button', { name: /^最近の変化/u }));
    const changes = within(sheet()).getByRole('region', { name: '最近の変化' });
    expect(changes).toHaveTextContent('AI');
    expect(changes).toHaveTextContent(/Backlog LIB-12「予約の連絡手段」.*に 2 件取り込んだ/u);
    expect(changes).not.toHaveTextContent('S-001');
    expect(changes).toHaveTextContent('新しい');
  });

  it('「スレッドを開く」でその場所へ移り、シートを閉じる。きょうの報告は きょう へ', async () => {
    const user = userEvent.setup();
    const view = withNote(sampleView());
    const first = renderApp({ view, server: fakeServer(view), bellSeen: memoryBell() });
    act(() => first.store.getState().go('people'));
    await user.click(bell());
    await user.click(within(sheet()).getByRole('button', { name: /スレッドを開く/u }));
    expect(first.store.getState().page).toBe('issues');
    expect(first.store.getState().thread).toBe(S_BACKLOG);
    expect(screen.queryByRole('dialog', { name: 'お知らせ' })).toBeNull();
    first.unmount();

    const second = renderApp({ view, server: fakeServer(view), bellSeen: memoryBell() });
    act(() => second.store.getState().go('people'));
    await user.click(bell());
    await user.click(within(sheet()).getByRole('button', { name: /きょうを開く/u }));
    expect(second.store.getState().page).toBe('home');
  });
});
