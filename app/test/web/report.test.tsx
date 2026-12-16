// @vitest-environment jsdom
// まとめ：社内向けと客先に出す版の切り替え・コピーの中身（shared の renderReport(requirementsDoc(...)) と同じ）・保存・表から論点へ。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requirementsDoc } from '../../src/shared/report';
import { renderReport } from '../../src/shared/reportMarkdown';
import { S_QA, SAMPLE_PROJECT, sampleView } from './sample';
import { installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

function openReport(mode: 'live' | 'static' = 'live') {
  const view = sampleView(mode);
  const rendered = renderApp({ view });
  act(() => rendered.store.getState().go('report'));
  return { ...rendered, view, main: screen.getByRole('main', { name: 'まとめ' }) };
}

describe('まとめ', () => {
  it('社内向け：要件定義書を描き、コピーは renderReport の Markdown', async () => {
    const user = userEvent.setup();
    const { view, main } = openReport();
    const doc = within(main).getByRole('article', { name: '要件定義書' });
    expect(doc).toHaveTextContent(`${SAMPLE_PROJECT} 要件定義書（社内向け）`);
    expect(doc).toHaveTextContent('予約の確保の知らせはメールで送る。');
    expect(doc).toHaveTextContent('R-001');
    await user.click(within(main).getByRole('button', { name: 'まとめをコピー' }));
    const copied = await navigator.clipboard.readText();
    expect(copied).toBe(renderReport(requirementsDoc(view, 'team')));
    expect(copied).toContain(SAMPLE_PROJECT);
  });

  it('客先に出す版に切り替えると、描く中身とコピーが客先の版になる', async () => {
    const user = userEvent.setup();
    const { view, main } = openReport();
    const client = within(main).getByRole('button', { name: '客先に出す版' });
    await user.click(client);
    expect(client).toHaveAttribute('aria-pressed', 'true');
    expect(within(main).getByRole('article', { name: '要件定義書' })).toHaveTextContent('（客先提出版）');
    // 客先の版には社内の人を入れない
    const people = within(main).getAllByRole('table')[0];
    expect(people).not.toHaveTextContent('鈴木');
    await user.click(within(main).getByRole('button', { name: 'まとめをコピー' }));
    expect(await navigator.clipboard.readText()).toBe(renderReport(requirementsDoc(view, 'client')));
  });

  it('保存は .md のファイル（案件名と版の名前）', async () => {
    const user = userEvent.setup();
    const created = vi.fn(() => 'blob:sample');
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe(`${SAMPLE_PROJECT}-要件定義書.md`);
    });
    const { main } = openReport();
    await user.click(within(main).getByRole('button', { name: '保存' }));
    expect(created).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    clicked.mockRestore();
  });

  it('要件を押すと、その決定のスレッドを開く（見るだけの画面でも読める）', async () => {
    const user = userEvent.setup();
    const { store, main } = openReport('static');
    await user.click(within(main).getByRole('button', { name: '予約の確保の知らせはメールで送る。' }));
    expect(store.getState()).toMatchObject({ page: 'issues', thread: S_QA, pane: 'thread' });
    expect(screen.getByRole('region', { name: 'スレッド' })).toHaveAttribute('title', S_QA);
  });
});
