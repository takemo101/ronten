// @vitest-environment jsdom
// 論点：一覧の絞り込み（確認待ち・文字・章）・論点を選ぶ・スレッドを選ぶ・結論にする・AI に聞く・発言を足す（発言者を選ぶ）・決着・移す・
// 未分類のスレッド・狭い幅の列の切り替え（← で戻る）。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ASK_CONCLUSION } from '../../src/web/features/Conclusion';
import { I_LATE_FEE, I_MIGRATION, I_NOTICE, S_BACKLOG, S_QA, S_UNSORTED, SATO, sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const list = () => screen.getByRole('navigation', { name: '論点の一覧' });
const mid = () => screen.getByRole('region', { name: '論点' });
const chat = () => screen.getByRole('region', { name: 'スレッド' });
const rowTitles = () =>
  within(list())
    .getAllByRole('button')
    .filter((b) => b.classList.contains('row-btn'))
    .map((b) => b.querySelector('.row-title')?.textContent);

function openIssues(server = fakeServer(sampleView())) {
  const rendered = renderApp({ view: server.view, server });
  act(() => rendered.store.getState().go('issues'));
  return { ...rendered, server };
}

describe('論点の一覧', () => {
  it('未分類のスレッドが先頭、絞り込み（確認待ち・結論あり）・文字・章で絞る', async () => {
    const user = userEvent.setup();
    openIssues();
    expect(rowTitles()).toEqual(['未分類のスレッド（1）', '予約の連絡手段', '延滞の扱い', 'データ移行']);
    await user.click(within(list()).getByRole('button', { name: /^確認待ち/u }));
    expect(rowTitles()).toEqual(['未分類のスレッド（1）', '予約の連絡手段']);
    await user.click(within(list()).getByRole('button', { name: /^結論あり/u }));
    expect(rowTitles()).toEqual(['未分類のスレッド（1）', '延滞の扱い']);
    await user.click(within(list()).getByRole('button', { name: /^すべて/u }));
    // 相手の名前でも探せる（全角・半角をそろえる）
    await user.type(within(list()).getByRole('searchbox', { name: '論点を探す' }), '佐藤');
    expect(rowTitles()).toEqual(['未分類のスレッド（1）', '予約の連絡手段']);
    await user.clear(within(list()).getByRole('searchbox', { name: '論点を探す' }));
    await user.selectOptions(within(list()).getByRole('combobox', { name: '章' }), 'その他');
    expect(rowTitles()).toEqual(['未分類のスレッド（1）', 'データ移行']);
  });

  it('行は題・結論の状態・返事待ち・確認待ちの数（ID は title だけ）', () => {
    openIssues();
    const row = within(list()).getByRole('button', { name: /延滞の扱い/u });
    expect(row).toHaveTextContent('結論あり');
    expect(row).toHaveTextContent('返事待ち 1（遅れ 1）');
    expect(row).toHaveAttribute('title', I_LATE_FEE);
    expect(within(list()).getByRole('button', { name: /予約の連絡手段/u })).toHaveTextContent('2');
  });
});

describe('論点とスレッド', () => {
  it('論点を選ぶと、結論のカードとスレッドが並び、最初のスレッドを開く。ほかのスレッドを選べる', async () => {
    const user = userEvent.setup();
    const { store } = openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    expect(within(mid()).getByRole('heading', { level: 2 })).toHaveTextContent('予約の連絡手段');
    expect(within(mid()).getByRole('region', { name: '論点の結論' })).toHaveTextContent('SMS は次期に回す');
    const threads = within(mid()).getByRole('region', { name: 'この論点のスレッド' });
    expect(within(threads).getAllByRole('button')).toHaveLength(2);
    expect(chat()).toHaveAttribute('title', S_BACKLOG);
    expect(within(chat()).getByRole('heading', { level: 3 })).toHaveTextContent('予約の連絡手段');
    // だれとのやり取り：名前・所属・役割・決裁者
    expect(chat()).toHaveTextContent('山田発注元・生涯学習課・課長・決裁者');
    expect(within(chat()).getByRole('link', { name: /原文を開く/u })).toHaveAttribute(
      'href',
      'https://example.com/LIB-12',
    );
    // 発言の下に決定のカード（案は決定にするのボタン）
    expect(within(chat()).getByRole('article', { name: 'AI が読み取った決定の案' })).toBeInTheDocument();

    await user.click(within(threads).getByRole('button', { name: /予約の確保の知らせ/u }));
    expect(store.getState().thread).toBe(S_QA);
    expect(chat()).toHaveAttribute('title', S_QA);
    expect(within(chat()).getByRole('article', { name: '決定' })).toHaveTextContent('R-001');
    expect(chat()).toHaveTextContent('出どころ：docs/要件QA.xlsx');
  });

  it('結論にする（主ボタン）→ 元に戻す。AI に結論の案を頼む', async () => {
    const user = userEvent.setup();
    const { server } = openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    const done = within(mid()).getByRole('button', { name: '結論にする' });
    expect(done).toHaveClass('primary');
    expect(document.querySelectorAll('main .btn.primary')).toHaveLength(1);
    await user.click(done);
    expect(server.ops).toEqual([{ op: 'confirm_conclusion', issue: I_NOTICE }]);
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'unconfirm_conclusion', issue: I_NOTICE });

    await user.click(within(list()).getByRole('button', { name: /データ移行/u }));
    await user.click(within(mid()).getByRole('button', { name: 'AI に結論の案を頼む' }));
    expect(server.ops.at(-1)).toEqual({ op: 'ask_ai', thread: null, issue: I_MIGRATION, text: ASK_CONCLUSION });
  });

  it('スレッドで AI に聞く・発言を足す（だれの発言かを選ぶ）', async () => {
    const user = userEvent.setup();
    const { server } = openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    const composer = within(chat()).getByRole('form', { name: '書く' });
    await user.type(within(composer).getByRole('textbox', { name: 'AI に聞くこと' }), 'この返事で決まったことは？');
    await user.click(within(composer).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: S_BACKLOG, issue: I_NOTICE, text: 'この返事で決まったことは？' },
    ]);
    expect(within(composer).getByRole('textbox')).toHaveValue('');

    await user.click(within(composer).getByRole('button', { name: '発言を足す' }));
    const send = within(composer).getByRole('button', { name: '足す' });
    await user.selectOptions(within(composer).getByRole('combobox', { name: 'だれの発言' }), SATO);
    await user.type(
      within(composer).getByRole('textbox', { name: '発言の本文' }),
      '電話で、メールだけでよいと聞きました。',
    );
    await user.click(send);
    expect(server.ops.at(-1)).toEqual({
      op: 'say',
      thread: S_BACKLOG,
      by: SATO,
      text: '電話で、メールだけでよいと聞きました。',
    });
  });

  it('決着にする → 元に戻す。論点を移す → 元に戻す', async () => {
    const user = userEvent.setup();
    const { server, store } = openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    await user.click(within(chat()).getByRole('button', { name: '決着にする' }));
    expect(server.ops).toEqual([{ op: 'settle_thread', thread: S_BACKLOG, settled: true }]);
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'settle_thread', thread: S_BACKLOG, settled: false });

    await user.selectOptions(within(chat()).getByRole('combobox', { name: '論点を移す' }), I_MIGRATION);
    expect(server.ops.at(-1)).toEqual({ op: 'move_thread', thread: S_BACKLOG, issue: I_MIGRATION });
    expect(screen.getByRole('status')).toHaveTextContent('「データ移行」へ移しました');
    expect(store.getState().thread).toBe(S_BACKLOG);
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'move_thread', thread: S_BACKLOG, issue: I_NOTICE });
  });

  it('未分類のスレッド：一覧の先頭から開き、論点へ移せる', async () => {
    const user = userEvent.setup();
    const { server } = openIssues();
    await user.click(within(list()).getByRole('button', { name: '未分類のスレッド（1）' }));
    expect(within(mid()).getByRole('heading', { level: 2 })).toHaveTextContent('未分類のスレッド');
    expect(chat()).toHaveAttribute('title', S_UNSORTED);
    // だれか分からない発言者は名前のまま、名簿に無い印
    expect(chat()).toHaveTextContent('lib-support名簿に無い');
    await user.selectOptions(within(chat()).getByRole('combobox', { name: '論点を移す' }), I_NOTICE);
    expect(server.ops).toEqual([{ op: 'move_thread', thread: S_UNSORTED, issue: I_NOTICE }]);
  });
});

describe('狭い幅の切り替え', () => {
  it('一覧 → 論点 → スレッドへ進み、← で戻る（見せる列は data-pane）', async () => {
    const user = userEvent.setup();
    const { store } = openIssues();
    const three = () => document.querySelector('.three');
    expect(three()).toHaveAttribute('data-pane', 'list');
    await user.click(within(list()).getByRole('button', { name: /延滞の扱い/u }));
    expect(three()).toHaveAttribute('data-pane', 'issue');
    await user.click(within(mid()).getByRole('button', { name: /延滞の扱い.*#lib-dev|#lib-dev/u }));
    expect(three()).toHaveAttribute('data-pane', 'thread');
    await user.click(within(chat()).getByRole('button', { name: '論点へ戻る' }));
    expect(three()).toHaveAttribute('data-pane', 'issue');
    await user.click(within(mid()).getByRole('button', { name: '一覧へ戻る' }));
    expect(three()).toHaveAttribute('data-pane', 'list');
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_LATE_FEE });
  });
});
