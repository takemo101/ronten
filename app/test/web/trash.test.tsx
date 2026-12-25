// @vitest-environment jsdom
// 削除（ゴミ箱）と人の CRUD：論点・スレッド・発言の削除（元に戻す）・論点の一覧の下端の「削除したもの（n）」から戻す・きょうの「AI が削除したもの」・
// スレッドを足す（論点・未分類）・直す・発言を直す（人が入れたものだけ）・ホストの画面でも出る。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueId, messageId, threadId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import {
  A_OLD,
  D_MAIL_OK,
  I_LATE_FEE,
  I_NOTICE,
  S_BACKLOG,
  S_QA,
  S_UNSORTED,
  SUZUKI,
  sampleView,
  YAMADA,
} from './sample';
import { answerAsk, fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());
afterEach(() => vi.restoreAllMocks());

const chat = () => screen.getByRole('region', { name: 'スレッド' });
const mid = () => screen.getByRole('region', { name: '論点' });

/** 見本に、人が削除した論点とスレッドを足す（削除したものは view.trash だけに入る） */
function withTrash(view: View): View {
  return {
    ...view,
    trash: [
      {
        kind: 'issue',
        id: issueId(9),
        title: '古い論点',
        deleted: { at: '2026-12-01T09:00:00.000Z', by: 'human', reason: null },
        issue: null,
        thread: null,
        threads: 2,
      },
      {
        kind: 'thread',
        id: threadId(9),
        title: '古いスレッド',
        deleted: { at: '2026-12-01T08:00:00.000Z', by: 'human', reason: null },
        issue: I_NOTICE,
        thread: null,
        threads: 0,
      },
      ...view.trash,
    ],
  };
}

function open(view: View = sampleView()) {
  const user = userEvent.setup();
  const server = fakeServer(view);
  const rendered = renderApp({ view, server });
  return { user, server, ...rendered };
}

describe('削除と元に戻す', () => {
  it('論点の「…」の「削除」：中のスレッドが未分類に戻ると確かめてから delete_issue。元に戻すは restore_issue', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openIssue(I_NOTICE));
    await user.click(within(mid()).getByRole('button', { name: '論点の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    expect(server.ops).toEqual([]);
    const ask = await answerAsk(user, '論点を削除しますか？', '削除する');
    expect(ask).toHaveTextContent('未分類に戻ります');
    expect(server.ops).toEqual([{ op: 'delete_issue', issue: I_NOTICE, reason: null }]);
    const bar = screen.getByRole('status');
    expect(bar).toHaveTextContent('論点を削除しました');
    await user.click(within(bar).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'restore_issue', issue: I_NOTICE });
  });

  it('論点の削除をやめると何も送らない', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openIssue(I_NOTICE));
    await user.click(within(mid()).getByRole('button', { name: '論点の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await answerAsk(user, '論点を削除しますか？', 'やめる');
    expect(screen.queryByRole('dialog', { name: '論点を削除しますか？' })).toBeNull();
    expect(server.ops).toEqual([]);
  });

  it('確定の取り消し・違う：確かめのダイアログ（理由は省ける。やめれば何も送らない）', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openThread(S_QA));
    const retire = async () => {
      await user.click(within(chat()).getAllByRole('button', { name: '決定の操作' })[0] as HTMLElement);
      await user.click(screen.getByRole('menuitem', { name: '確定を取り消す…' }));
    };
    await retire();
    await answerAsk(user, '決定の確定を取り消しますか？', 'やめる');
    expect(server.ops).toEqual([]);
    await retire();
    await answerAsk(user, '決定の確定を取り消しますか？', '確定を取り消す', '課長の判断で見直し');
    expect(server.ops).toEqual([{ op: 'retire_decision', decision: D_MAIL_OK, reason: '課長の判断で見直し' }]);

    act(() => store.getState().openIssue(I_LATE_FEE));
    await user.click(within(mid()).getByRole('button', { name: '結論の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '確定を取り消す（案に戻す）…' }));
    await answerAsk(user, '結論の確定を取り消しますか？', '確定を取り消す');
    expect(server.ops.at(-1)).toEqual({ op: 'unconfirm_conclusion', issue: I_LATE_FEE });

    act(() => store.getState().openIssue(I_NOTICE));
    await user.click(within(mid()).getByRole('button', { name: '違う' }));
    await answerAsk(user, '結論の案を違うとしますか？', '違うとする');
    expect(server.ops.at(-1)).toEqual({ op: 'reject_conclusion', issue: I_NOTICE, reason: null });
  });

  it('スレッドの頭の「…」の「削除」：delete_thread → 元に戻す（restore_thread）', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openThread(S_BACKLOG));
    await user.click(within(chat()).getByRole('button', { name: 'スレッドの操作' }));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await answerAsk(user, 'スレッドを削除しますか？', '削除する');
    expect(server.ops).toEqual([{ op: 'delete_thread', thread: S_BACKLOG, reason: null }]);
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'restore_thread', thread: S_BACKLOG });
  });

  it('発言の「…」の「削除」：delete_message → 元に戻す（restore_message）', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openThread(S_BACKLOG));
    const item = chat().querySelector(`[data-message="${messageId(2)}"]`) as HTMLElement;
    await user.click(within(item).getByRole('button', { name: '発言の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await answerAsk(user, '発言を削除しますか？', '削除する');
    expect(server.ops).toEqual([{ op: 'delete_message', message: messageId(2), reason: null }]);
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'restore_message', message: messageId(2) });
  });
});

describe('削除したもの', () => {
  it('論点の一覧の下端の「削除したもの（n）」：種類ごとに題・だれが・理由。「戻す」で種類ごとの restore', async () => {
    const { user, server, store } = open(withTrash(sampleView()));
    act(() => store.getState().openIssue(I_NOTICE));
    // 「表示」のメニューには無い（色と密度だけ）
    await user.click(screen.getByRole('button', { name: '表示' }));
    expect(screen.queryByRole('menuitem', { name: /削除したもの/ })).toBeNull();
    await user.keyboard('{Escape}');
    const list = screen.getByRole('navigation', { name: '論点の一覧' });
    await user.click(within(list).getByRole('button', { name: '削除したもの（3）' }));
    const dialog = screen.getByRole('dialog', { name: '削除したもの' });
    const issues = within(dialog).getByRole('region', { name: '削除した論点' });
    expect(issues).toHaveTextContent('古い論点');
    expect(issues).toHaveTextContent('人が削除');
    expect(issues).toHaveTextContent('スレッド 2 件を未分類に戻した');
    const mats = within(dialog).getByRole('region', { name: '削除した資料' });
    expect(mats).toHaveTextContent('AI が削除');
    expect(mats).toHaveTextContent('理由：新しい版に置き換えた');
    await user.click(within(dialog).getByRole('button', { name: '「古い論点」を戻す' }));
    await user.click(within(dialog).getByRole('button', { name: '「古いスレッド」を戻す' }));
    await user.click(within(dialog).getByRole('button', { name: '「古い画面案」を戻す' }));
    expect(server.ops).toEqual([
      { op: 'restore_issue', issue: issueId(9) },
      { op: 'restore_thread', thread: threadId(9) },
      { op: 'restore_material', material: A_OLD },
    ]);
  });

  it('きょうに「AI が削除したもの」（AI のものだけ）。そこからも戻せる', async () => {
    const { user, server } = open(withTrash(sampleView()));
    const part = screen.getByRole('region', { name: 'AI が削除したもの' });
    expect(part).toHaveTextContent('古い画面案');
    expect(part).not.toHaveTextContent('古い論点');
    await user.click(within(part).getByRole('button', { name: '「古い画面案」を戻す' }));
    expect(server.ops).toEqual([{ op: 'restore_material', material: A_OLD }]);
  });

  it('見るだけの画面では「戻す」は出ない', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: withTrash(sampleView('static')) });
    act(() => store.getState().openIssue(I_NOTICE));
    const list = screen.getByRole('navigation', { name: '論点の一覧' });
    await user.click(within(list).getByRole('button', { name: '削除したもの（3）' }));
    expect(
      within(screen.getByRole('dialog', { name: '削除したもの' })).queryByRole('button', { name: /を戻す/u }),
    ).toBeNull();
  });
});

describe('スレッドを足す・直す', () => {
  it('論点の「＋ スレッドを足す」：何について・経路・題・相手・URL で add_thread（その論点へ）', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openIssue(I_NOTICE));
    await user.click(within(mid()).getByRole('button', { name: 'スレッドを足す' }));
    const form = screen.getByRole('form', { name: 'スレッドを足す' });
    await user.type(within(form).getByRole('textbox', { name: '何について' }), '電話での確認');
    await user.selectOptions(within(form).getByRole('combobox', { name: '経路' }), 'meeting');
    await user.type(within(form).getByRole('textbox', { name: /題/u }), '12/5 定例');
    await user.click(within(form).getByRole('checkbox', { name: /山田/u }));
    await user.click(within(form).getByRole('button', { name: '足す' }));
    expect(server.ops).toEqual([
      {
        op: 'add_thread',
        issue: I_NOTICE,
        channel: 'meeting',
        label: '12/5 定例',
        about: '電話での確認',
        with: [YAMADA],
        url: null,
      },
    ]);
  });

  it('未分類にも足せる（issue は null）', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openThread(S_UNSORTED));
    act(() => store.getState().openUnsorted());
    await user.click(within(mid()).getByRole('button', { name: 'スレッドを足す' }));
    const form = screen.getByRole('form', { name: 'スレッドを足す' });
    await user.type(within(form).getByRole('textbox', { name: '何について' }), 'まだ分からない話');
    // 題が空：足すを押すと、題の欄の下にエラー（送らない）
    await user.click(within(form).getByRole('button', { name: '足す' }));
    expect(server.ops).toEqual([]);
    const label = within(form).getByRole('textbox', { name: '題' });
    expect(label).toHaveAccessibleDescription(expect.stringContaining('題を書いてください'));
    expect(label).toHaveFocus();
    await user.type(label, '立ち話');
    await user.click(within(form).getByRole('button', { name: '足す' }));
    expect(server.ops).toEqual([expect.objectContaining({ op: 'add_thread', issue: null, about: 'まだ分からない話' })]);
  });

  it('スレッドの頭の「…」の「スレッドを直す」：今の値が入っていて、直すと update_thread', async () => {
    const { user, server, store } = open();
    act(() => store.getState().openThread(S_BACKLOG));
    const before = store.getState().view?.threads.find((t) => t.id === S_BACKLOG);
    await user.click(within(chat()).getByRole('button', { name: 'スレッドの操作' }));
    await user.click(screen.getByRole('menuitem', { name: 'スレッドを直す' }));
    const form = screen.getByRole('form', { name: 'スレッドを直す' });
    const about = within(form).getByRole('textbox', { name: '何について' });
    expect(about).toHaveValue(before?.about);
    await user.clear(about);
    await user.type(about, '知らせの手段（直した）');
    await user.click(within(form).getByRole('checkbox', { name: /鈴木/u }));
    await user.click(within(form).getByRole('button', { name: '直す' }));
    const withAfter = before?.with.includes(SUZUKI)
      ? before.with.filter((p) => p !== SUZUKI)
      : [...(before?.with ?? []), SUZUKI];
    expect(server.ops).toEqual([
      expect.objectContaining({
        op: 'update_thread',
        thread: S_BACKLOG,
        about: '知らせの手段（直した）',
        with: withAfter,
      }),
    ]);
  });
});

describe('発言を直す', () => {
  it('人が入れた発言だけ「直す」が出て、本文と日付を edit_message で直す', async () => {
    const base = sampleView();
    const view: View = {
      ...base,
      threads: base.threads.map((t) =>
        t.id === S_BACKLOG
          ? {
              ...t,
              messages: t.messages.map((m) =>
                m.id === messageId(2) ? { ...m, author: 'human', at: '2026-11-20' } : m,
              ),
            }
          : t,
      ),
    };
    const { user, server, store } = open(view);
    act(() => store.getState().openThread(S_BACKLOG));
    const human = chat().querySelector(`[data-message="${messageId(2)}"]`) as HTMLElement;
    await user.click(within(human).getByRole('button', { name: '発言の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '直す' }));
    const form = screen.getByRole('form', { name: '発言を直す' });
    const text = within(form).getByRole('textbox', { name: '本文' });
    await user.clear(text);
    await user.type(text, '直した発言');
    const day = within(form).getByLabelText('日付');
    await user.clear(day);
    await user.type(day, '2026-11-21');
    await user.click(within(form).getByRole('button', { name: '直す' }));
    expect(server.ops).toEqual([{ op: 'edit_message', message: messageId(2), text: '直した発言', at: '2026-11-21' }]);
  });

  it('時刻つきの発言の日付は、利用者の暦の日で出る。本文だけ直せば、日時は送らない', async () => {
    // 利用者の時刻で 11/20 の 0:30（UTC では別の日のことがある）
    const at = new Date(2026, 10, 20, 0, 30).toISOString();
    const base = sampleView();
    const { user, server, store } = open({
      ...base,
      threads: base.threads.map((t) => ({
        ...t,
        messages: t.messages.map((m) => (m.id === messageId(2) ? { ...m, author: 'human', at } : m)),
      })),
    });
    act(() => store.getState().openThread(S_BACKLOG));
    const human = chat().querySelector(`[data-message="${messageId(2)}"]`) as HTMLElement;
    await user.click(within(human).getByRole('button', { name: '発言の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '直す' }));
    const form = screen.getByRole('form', { name: '発言を直す' });
    expect(within(form).getByLabelText('日付')).toHaveValue('2026-11-20');
    const text = within(form).getByRole('textbox', { name: '本文' });
    await user.clear(text);
    await user.type(text, '直した発言');
    await user.click(within(form).getByRole('button', { name: '直す' }));
    expect(server.ops).toEqual([{ op: 'edit_message', message: messageId(2), text: '直した発言' }]);
  });

  it('取り込んだ発言（AI が入れたもの）には「直す」は出ない', async () => {
    const { user, store } = open();
    act(() => store.getState().openThread(S_BACKLOG));
    const item = chat().querySelector(`[data-message="${messageId(2)}"]`) as HTMLElement;
    await user.click(within(item).getByRole('button', { name: '発言の操作' }));
    expect(screen.queryByRole('menuitem', { name: '直す' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '削除' })).toBeInTheDocument();
  });
});
