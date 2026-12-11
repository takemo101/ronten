// @vitest-environment jsdom
// まとめの「図」：点（論点と章）と線（関連と章の所属）の数・結論の進み具合の形・点を押すと小窓 →「論点を見る」・章を押すと章で絞った一覧。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { issueMap } from '../../src/web/issueMap';
import { I_LATE_FEE, I_MIGRATION, I_NOTICE, sampleView } from './sample';
import { installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

describe('図の点と線', () => {
  it('論点と章が点、関連は両側に入っていても 1 本（保存した向き）、章の所属も線', () => {
    const { nodes, edges } = issueMap(sampleView());
    // 章は名前の順（日本語の並び）
    expect(nodes.map((n) => n.label)).toEqual(['予約の連絡手段', '延滞の扱い', 'データ移行', '貸出', '予約']);
    const id = (i: number) => nodes[i]?.id;
    expect(edges.map((e) => `${id(e.from)}>${id(e.to)}:${e.type}`)).toEqual([
      `${I_LATE_FEE}>${I_NOTICE}:relates`,
      `${I_NOTICE}>${I_MIGRATION}:premise`,
      `chapter:予約>${I_NOTICE}:chapter`,
      `chapter:貸出>${I_LATE_FEE}:chapter`,
    ]);
  });
});

describe('まとめの図', () => {
  it('「図」に切り替えると、結論の進み具合の形で点を描き、点を押すと小窓から論点へ', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: sampleView('static') });
    act(() => store.getState().go('report'));
    await user.click(within(screen.getByRole('group', { name: 'まとめの見せ方' })).getByRole('button', { name: '図' }));
    const map = screen.getByRole('group', { name: '論点のつながりの図：論点 3・章 2・関連 2' });
    expect(map.querySelectorAll('.map-edge')).toHaveLength(4);
    const points = within(map).getAllByRole('button');
    expect(points.map((p) => p.getAttribute('aria-label'))).toEqual([
      '予約の連絡手段（結論：案）',
      '延滞の扱い（結論：確定）',
      'データ移行（結論：まだ）',
      '章「貸出」の論点を一覧で見る',
      '章「予約」の論点を一覧で見る',
    ]);
    await user.click(within(map).getByRole('button', { name: 'データ移行（結論：まだ）' }));
    const detail = screen.getByRole('dialog', { name: 'データ移行' });
    expect(detail).toHaveTextContent('結論：まだ');
    expect(detail).toHaveTextContent('関係する論点 1');
    await user.click(within(detail).getByRole('button', { name: '論点を見る' }));
    expect(store.getState().page).toBe('issues');
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_MIGRATION });
  });

  it('章を押すと、その章で絞った論点の一覧', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: sampleView('static') });
    act(() => {
      store.getState().go('report');
      store.getState().setReportView('map');
    });
    await user.click(screen.getByRole('button', { name: '章「貸出」の論点を一覧で見る' }));
    expect(store.getState().page).toBe('issues');
    expect(store.getState().filter.chapter).toBe('貸出');
    expect(store.getState().board).toBe(false);
  });
});
