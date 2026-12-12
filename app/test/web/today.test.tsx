// @vitest-environment jsdom
// きょう：あなたの確認のカード（決定にする・元に戻す・主ボタンは先頭の 1 つ）・送る文の下書きのコピー・何も無いときの案内。
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { View } from '../../src/shared/model';
import { dateKey } from '../../src/web/when';
import { A_SUMMARY, D_SMS, I_NOTICE, M_DRAFT, ME, S_BACKLOG, SATO, sampleView, YAMADA } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const main = () => screen.getByRole('main', { name: 'きょう' });

describe('きょう', () => {
  it('あなたの確認：結論の案・決定の案・だれか分からない発言者が並び、塗った主ボタンは先頭のカードの 1 つだけ', () => {
    renderApp({ view: sampleView() });
    const todo = within(main()).getByRole('region', { name: 'あなたの確認' });
    expect(within(todo).getByRole('region', { name: '論点の結論' })).toHaveTextContent('予約の知らせはメールで送る');
    const card = within(todo).getByRole('article', { name: 'AI が読み取った決定の案' });
    expect(card).toHaveTextContent('SMS での知らせは次期に回す。');
    // 根拠の発言：発言者の名前・所属・役割と本文
    expect(within(card).getByRole('blockquote')).toHaveTextContent('山田発注元・生涯学習課・課長・決裁者');
    expect(within(card).getByRole('blockquote')).toHaveTextContent('SMS は今回は見送ります。');
    expect(within(todo).getByRole('article', { name: 'だれか分からない発言者' })).toHaveTextContent('lib-support');
    expect(main().querySelectorAll('.btn.primary')).toHaveLength(1);
    expect(within(todo).getByRole('button', { name: '結論にする' })).toHaveClass('primary');
    // ID は画面の文に出さない
    expect(main().textContent).not.toMatch(/\b(I|S|D|M|P)-\d+/u);
  });

  it('決定にする → 元に戻す（案に戻す op を送る）', async () => {
    const user = userEvent.setup();
    const server = fakeServer(sampleView());
    renderApp({ view: server.view, server });
    const card = within(main()).getByRole('article', { name: 'AI が読み取った決定の案' });
    await user.click(within(card).getByRole('button', { name: '決定にする' }));
    expect(server.ops).toEqual([{ op: 'confirm_decision', decision: D_SMS }]);
    const bar = screen.getByRole('status');
    expect(bar).toHaveTextContent('決定にしました');
    await user.click(within(bar).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'unconfirm_decision', decision: D_SMS });
    expect(screen.queryByRole('button', { name: '元に戻す' })).toBeNull();
  });

  it('直して決定にする：文・区分・合意した人を変えて送る', async () => {
    const user = userEvent.setup();
    const server = fakeServer(sampleView());
    renderApp({ view: server.view, server });
    const card = within(main()).getByRole('article', { name: 'AI が読み取った決定の案' });
    await user.click(within(card).getByRole('button', { name: '直す' }));
    const form = within(card).getByRole('form', { name: '決定を直す' });
    const text = within(form).getByRole('textbox', { name: '決定の文' });
    await user.clear(text);
    await user.type(text, 'SMS は来年度に検討する。');
    await user.selectOptions(within(form).getByRole('combobox', { name: '区分' }), '対象外');
    await user.click(within(form).getByRole('checkbox', { name: /佐藤/u }));
    await user.click(within(form).getByRole('button', { name: '直して決定にする' }));
    expect(server.ops).toEqual([
      {
        op: 'confirm_decision',
        decision: D_SMS,
        text: 'SMS は来年度に検討する。',
        kind: '対象外',
        agreed: [YAMADA, SATO],
      },
    ]);
  });

  it('決定ではない：理由を添えて送る', async () => {
    const user = userEvent.setup();
    const server = fakeServer(sampleView());
    renderApp({ view: server.view, server });
    const card = within(main()).getByRole('article', { name: 'AI が読み取った決定の案' });
    await user.click(within(card).getByRole('button', { name: '決定ではない' }));
    await user.type(within(card).getByRole('textbox'), 'まだ課長の確認前');
    await user.click(within(card).getByRole('button', { name: '決定ではないとする' }));
    expect(server.ops).toEqual([{ op: 'reject_decision', decision: D_SMS, reason: 'まだ課長の確認前' }]);
  });

  it('結論にする → 元に戻す', async () => {
    const user = userEvent.setup();
    const server = fakeServer(sampleView());
    renderApp({ view: server.view, server });
    await user.click(within(main()).getByRole('button', { name: '結論にする' }));
    expect(server.ops).toEqual([{ op: 'confirm_conclusion', issue: I_NOTICE }]);
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'unconfirm_conclusion', issue: I_NOTICE });
  });

  it('送る文の下書き：宛先と本文が出て、コピーで本文がクリップボードに入る', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView() });
    const drafts = within(main()).getByRole('region', { name: '送る文の下書き' });
    const draft = within(drafts).getByRole('article', { name: '送る文の下書き' });
    expect(draft).toHaveTextContent('宛先：山田');
    expect(draft).toHaveAttribute('title', M_DRAFT);
    await user.click(within(draft).getByRole('button', { name: '下書きをコピー' }));
    expect(await navigator.clipboard.readText()).toBe('承知しました。SMS は次期の検討として記録しておきます。');
    expect(within(draft).getByRole('button', { name: '下書きをコピー' })).toHaveTextContent('コピーしました');
  });

  it('送る文の下書きの「送った」：そのスレッドへの say（draft つき・あなた）。日付が今日のままなら今の時刻つき（下書きの下に並ぶ）', async () => {
    const user = userEvent.setup();
    const server = fakeServer(sampleView());
    renderApp({ view: server.view, server });
    const draft = within(within(main()).getByRole('region', { name: '送る文の下書き' })).getByRole('article', {
      name: '送る文の下書き',
    });
    await user.click(within(draft).getByRole('button', { name: '送った' }));
    await user.click(within(draft).getByRole('button', { name: '送ったとして記録' }));
    expect(server.ops).toEqual([
      {
        op: 'say',
        thread: S_BACKLOG,
        by: ME,
        text: '承知しました。SMS は次期の検討として記録しておきます。',
        at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u),
        draft: M_DRAFT,
      },
    ]);
    const op = server.ops[0];
    if (op?.op !== 'say' || op.at === undefined || op.at === null) throw new Error('say に日時が無い');
    // 今日の今の時刻（下書きを書いた時刻より後）
    expect(dateKey(new Date(op.at))).toBe(dateKey(new Date()));
    expect(Date.now() - Date.parse(op.at)).toBeLessThan(60_000);
  });

  it('返事が遅れているスレッド・最近動いたスレッド：押すとそのスレッドを開く', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: sampleView() });
    const late = within(main()).getByRole('region', { name: '返事が遅れているスレッド' });
    expect(late).toHaveTextContent('延滞の扱い');
    await user.click(within(late).getByRole('button', { name: /延滞の扱い/u }));
    expect(store.getState()).toMatchObject({ page: 'issues', pane: 'thread', thread: sampleView().threads[2]?.id });
    expect(screen.getByRole('region', { name: 'スレッド' })).toHaveTextContent('発注元に延滞料の扱いを確かめました');
  });

  it('何も取り込んでいない：エージェントに言うことをコピーできる', async () => {
    const user = userEvent.setup();
    const empty: View = {
      ...sampleView(),
      issues: [],
      threads: [],
      decisions: [],
      asks: [],
      todo: [],
      unknownSpeakers: [],
      brief: null,
    };
    renderApp({ view: empty });
    const start = within(main()).getByRole('region', { name: 'はじめる' });
    await user.click(within(start).getByRole('button', { name: '『QA表と Slack から取り込んで』をコピー' }));
    expect(await navigator.clipboard.readText()).toBe('QA表と Slack から取り込んで');
    expect(within(main()).queryByText('確かめることはありません。')).toBeNull();
  });

  it('点検：あなたの確認の下に、種類と理由（指す先は題に読み替えたリンク）。押すとその資料を開く。人のボタンは無い。無ければ出さない', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: sampleView() });
    const lint = within(main()).getByRole('region', { name: '点検' });
    expect(lint.previousElementSibling).toHaveAttribute('aria-label', 'あなたの確認');
    const card = within(lint).getByRole('article', { name: '古いかもしれないまとめた資料' });
    expect(card).toHaveTextContent('資料「予約の知らせの整理」：論点 予約の連絡手段 で、この資料のあとに決定');
    expect(within(lint).queryAllByRole('button')).toEqual([]);
    expect(lint.textContent).not.toMatch(/\b(I|S|D|M|P|A)-\d+/u);
    await user.click(within(card).getByRole('link', { name: '資料「予約の知らせの整理」' }));
    expect(store.getState().material).toBe(A_SUMMARY);
    expect(store.getState().page).toBe('materials');
  });

  it('点検の項目が無ければ、点検の節は出さない', () => {
    renderApp({ view: { ...sampleView(), lint: [] } });
    expect(within(main()).queryByRole('region', { name: '点検' })).toBeNull();
  });

  it('見るだけの画面：決めるボタンは出さない', () => {
    renderApp({ view: sampleView('static') });
    expect(within(main()).queryByRole('button', { name: '決定にする' })).toBeNull();
    expect(within(main()).queryByRole('button', { name: '結論にする' })).toBeNull();
  });
});
