// @vitest-environment jsdom
// 論点のボード：列の決め方（上から順に当てる）・「一覧｜ボード」を覚える・カードを押すと論点を開き、← でボードへ。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ViewIssue } from '../../src/shared/model';
import { columnOf } from '../../src/web/board';
import { emptyView, I_NOTICE, issue, sampleView } from './sample';
import { fakeServer, installBrowserFakes, memoryLayout, renderApp } from './support';

beforeEach(() => installBrowserFakes());

describe('ボードの列', () => {
  /** スレッドが 1 つある論点の数（足りないところは 0） */
  const counts = (extra: Partial<ViewIssue['counts']> = {}): ViewIssue['counts'] => ({
    ...issue(1, '').counts,
    threads: 1,
    ...extra,
  });
  const conclusion = (
    state: NonNullable<ViewIssue['conclusion']>['state'],
    review = false,
  ): ViewIssue['conclusion'] => ({
    text: '結論',
    agreed: [],
    decisions: [],
    state,
    by: 'ai',
    at: '2026-12-01T09:00:00.000Z',
    decidedAt: null,
    reason: null,
    review,
  });
  /** その論点だけの view での列 */
  const col = (patch: Partial<ViewIssue>): string => {
    const one = issue(1, '論点', patch);
    return columnOf(emptyView({ issues: [one] }), one);
  };

  it('結論の案 → あなたの確認 → AI の番 → 返事待ち → 確定 の順に当てる', () => {
    // 結論の案（決定の案もあるが、結論の案が先）
    expect(col({ conclusion: conclusion('proposed'), counts: counts({ pending: 1 }) })).toBe('proposed');
    // AI が読んでいない発言がある（返事待ちより先）
    expect(col({ counts: counts({ unread: 1, waiting: 1 }) })).toBe('ai');
    // 確定した結論があるが、返事待ちのスレッドがある
    expect(col({ conclusion: conclusion('approved'), counts: counts({ active: 1, waiting: 1, late: 1 }) })).toBe(
      'them',
    );
    expect(col({ conclusion: conclusion('approved'), counts: counts({ active: 1 }) })).toBe('settled');
    expect(col({ conclusion: conclusion('approved'), counts: counts({ active: 1, pending: 1, waiting: 1 }) })).toBe(
      'you',
    );
    // 有効な決定があるのに結論が無い・却下・見直し・スレッドが無い → AI の番
    expect(col({ conclusion: null, counts: counts({ active: 1, waiting: 1 }) })).toBe('ai');
    expect(col({ conclusion: conclusion('rejected'), counts: counts({ waiting: 1 }) })).toBe('ai');
    expect(col({ conclusion: conclusion('approved', true), counts: counts({ active: 1, waiting: 1 }) })).toBe('ai');
    expect(col({ conclusion: conclusion('approved'), counts: counts({ active: 1, threads: 0 }) })).toBe('ai');
  });
});

describe('ボードの画面', () => {
  it('「ボード」を覚え、5 つの列に並べる。カードを押すと論点を開き、← でボードへ戻る', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const layout = memoryLayout();
    const { store } = renderApp({ view, server: fakeServer(view), layoutMemory: layout });
    act(() => store.getState().go('issues'));
    await user.click(
      within(screen.getByRole('group', { name: '論点の見せ方' })).getByRole('button', { name: 'ボード' }),
    );
    expect(layout.saved.view).toBe('board');
    const board = screen.getByRole('region', { name: '論点のボード' });
    const lanes = within(board)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(lanes).toEqual(['あなたの確認0', 'AI の番1', '返事待ち1', '結論の案1', '確定0']);
    const proposed = within(board).getByRole('region', { name: /^結論の案/u });
    // 結論の案の列のカード：だれの番・章・結論の最初の数行（記号を外した平文）・スレッドの数・確認待ち
    expect(within(proposed).getByRole('button')).toHaveTextContent(
      '予約の連絡手段予約あなたの確認予約の知らせはメールで送る。SMS は次期に回す。スレッド 2確認待ち 2',
    );

    await user.click(within(proposed).getByRole('button'));
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_NOTICE });
    expect(screen.queryByRole('region', { name: '論点のボード' })).toBeNull();
    // ボードから開いた論点の画面には、左の一覧を出さない（論点｜スレッド｜AI）
    expect(screen.queryByRole('navigation', { name: '論点の一覧' })).toBeNull();
    expect(screen.queryByRole('button', { name: '一覧を出す' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ボードへ戻る' }));
    expect(screen.getByRole('region', { name: '論点のボード' })).toBeInTheDocument();
    // 開いていた論点のカードへ戻る
    expect(within(screen.getByRole('region', { name: /^結論の案/u })).getByRole('button')).toHaveFocus();
  });

  it('一覧から開いた論点の画面には、左に一覧がある（「← ボード」は無い）', () => {
    const view = sampleView();
    const { store } = renderApp({ view, layoutMemory: memoryLayout({ view: 'list' }) });
    act(() => store.getState().go('issues'));
    act(() => store.getState().openIssue(I_NOTICE));
    expect(screen.getByRole('navigation', { name: '論点の一覧' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ボードへ戻る' })).toBeNull();
  });

  it('狭い幅の ← も、ボードから開いた論点ではボードへ戻る', () => {
    const view = sampleView();
    const { store } = renderApp({ view, layoutMemory: memoryLayout({ view: 'board' }) });
    act(() => store.getState().go('issues'));
    act(() => store.getState().openIssue(I_NOTICE));
    act(() => store.getState().back());
    expect(screen.getByRole('region', { name: '論点のボード' })).toBeInTheDocument();
  });

  it('覚えていれば、論点の画面を開くとボードから', () => {
    const view = sampleView();
    const { store } = renderApp({ view, layoutMemory: memoryLayout({ view: 'board' }) });
    act(() => store.getState().go('issues'));
    expect(screen.getByRole('region', { name: '論点のボード' })).toBeInTheDocument();
  });
});
