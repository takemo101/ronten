// @vitest-environment jsdom
// 画面の場所と URL：リンクで開く・場所を移ると URL が変わる・戻る・削除や無い ID の知らせ・文の中のリンク。
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { View } from '../../src/shared/model';
import { startRouting } from '../../src/web/route';
import { createRontenStore } from '../../src/web/store';
import { A_FEE, I_LATE_FEE, I_NOTICE, M_DRAFT, S_BACKLOG, S_QA, S_UNSORTED, sampleView } from './sample';
import { fakeServer, installBrowserFakes, memoryResume, renderApp } from './support';

beforeEach(() => {
  installBrowserFakes();
  history.replaceState(null, '', '/');
});

/** URL を開いた画面（最後に開いていた所は「延滞の扱い」） */
function openAt(hash: string, view: View = sampleView()) {
  history.replaceState(null, '', `/${hash}`);
  const resume = memoryResume();
  resume.place = { page: 'issues', opened: I_LATE_FEE };
  const server = fakeServer(view);
  const app = renderApp({ view, server, resume });
  act(() => startRouting(app.store));
  return { ...app, server };
}

describe('URL の場所を開く', () => {
  it('発言のリンク：最後に開いていた所でなく、そのスレッドの発言を目立たせる', () => {
    openAt('#/M-0002');
    expect(screen.getByRole('region', { name: 'スレッド' })).toHaveTextContent('予約の連絡手段');
    expect(document.querySelector('[data-focus]')).toHaveAttribute('data-message', 'M-0002');
    expect(location.hash).toBe('#/M-0002');
  });

  it('下書きのリンクも目立たせる。決定のリンクは根拠の発言の URL にそろえる（履歴は増やさない）', () => {
    openAt(`#/${M_DRAFT}`);
    expect(document.querySelector('[data-focus]')).toHaveTextContent('SMS は次期の検討として記録');
    const before = history.length;
    openAt('#/D-0001');
    expect(location.hash).toBe('#/M-0003');
    expect(history.length).toBe(before);
  });

  it('画面の名前（まとめの図・未分類・資料）と、場所の無い URL（最後に開いていた所のまま、URL に書く）', () => {
    expect(openAt('#/map').store.getState()).toMatchObject({ page: 'report', reportView: 'map' });
    expect(openAt('#/unsorted').store.getState().opened).toEqual({ kind: 'unsorted' });
    expect(openAt(`#/${A_FEE}`).store.getState()).toMatchObject({ page: 'materials', material: A_FEE });
    expect(openAt('').store.getState().opened).toEqual({ kind: 'issue', id: I_LATE_FEE });
    expect(location.hash).toBe(`#/${I_LATE_FEE}`);
  });

  it('削除したもの・無い ID は、理由を知らせて一覧を開く（ほかの論点を開いて見せない）', () => {
    const { store } = openAt('#/S-099');
    expect(screen.getByRole('alert')).toHaveTextContent('S-099 は開けません');
    expect(store.getState()).toMatchObject({ page: 'issues', opened: null });
    expect(location.hash).toBe('#/issues');
    openAt('#/A-003');
    expect(location.hash).toBe('#/materials');
    expect(screen.getAllByRole('alert').at(-1)).toHaveTextContent('削除したもの');
  });

  it('view があとから届く（起動データに無い）ときは、届いてから開く', async () => {
    history.replaceState(null, '', `/#/${S_QA}`);
    const server = fakeServer(sampleView());
    const store = createRontenStore({ mode: 'live', view: null, api: server.api });
    startRouting(store);
    await store.getState().refresh();
    expect(store.getState().thread).toBe(S_QA);
    expect(location.hash).toBe(`#/${S_QA}`);
  });
});

describe('場所を移ると URL が変わる', () => {
  it('論点 → スレッド → まとめ。ブラウザの「戻る」で前の場所へ', async () => {
    const { store } = openAt(`#/${I_NOTICE}`);
    act(() => store.getState().openThread(S_BACKLOG));
    expect(location.hash).toBe(`#/${S_BACKLOG}`);
    act(() => store.getState().go('report'));
    expect(location.hash).toBe('#/report');
    act(() => history.back());
    await waitFor(() => expect(store.getState()).toMatchObject({ page: 'issues', thread: S_BACKLOG }));
    act(() => history.back());
    await waitFor(() => expect(store.getState()).toMatchObject({ opened: { id: I_NOTICE }, thread: null }));
    expect(location.hash).toBe(`#/${I_NOTICE}`);
  });

  it('読み直しで開いていたスレッドが無くなったら、履歴に積まずに書き換える', async () => {
    const { store, server } = openAt(`#/${S_UNSORTED}`);
    const before = history.length;
    server.view = { ...server.view, threads: server.view.threads.filter((t) => t.id !== S_UNSORTED) };
    await act(() => store.getState().refresh());
    expect(location.hash).toBe('#/unsorted');
    expect(history.length).toBe(before);
  });

  it('開いたままの画面に、足したばかりのもののリンクを貼る：読み直してから開く', async () => {
    const full = sampleView();
    const { store, server } = openAt('#/home', {
      ...full,
      threads: full.threads.filter((t) => t.id !== S_QA),
    });
    server.view = full;
    act(() => {
      location.hash = `#/${S_QA}`;
    });
    await waitFor(() => expect(store.getState().thread).toBe(S_QA));
    expect(store.getState().error).toBeNull();
  });

  it('AI の文の中の ID：href は場所の URL。押すとその場で移る', async () => {
    const view = sampleView();
    const user = userEvent.setup();
    const { store } = openAt('#/home', {
      ...view,
      brief: { text: `${S_QA} を見てください`, at: '2026-12-01T00:00:00.000Z', round: 1, behind: 0 },
    });
    const link = within(screen.getByRole('region', { name: 'AI から' })).getByRole('link', { name: /予約の確保/u });
    expect(link).toHaveAttribute('href', `#/${S_QA}`);
    await user.click(link);
    expect(store.getState().thread).toBe(S_QA);
  });
});
