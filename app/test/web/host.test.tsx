// @vitest-environment jsdom
// ホスト型（mode host）：AI のもの（AI に聞く欄・AI に頼む・資料にする・AI の状態・AI に伝えること）が、どの画面にも 1 つも出ないこと、
// 人の op（結論にする・発言を記録・資料を直す）は出て送れ、送ったら「共有の写しに入りました」と知らせること、ヘッダの「共有」の印、
// ホストの POST に X-Requested-With が付くこと・ログインが切れたら分かる知らせ（api）。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messageId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { createHttpApi } from '../../src/web/api';
import type { Page } from '../../src/web/place';
import { A_FEE, A_FLOW, I_MIGRATION, I_NOTICE, M_DRAFT, ME, message, S_BACKLOG, sampleView, YAMADA } from './sample';
import { answerAsk, fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const HOST = { publishedAt: '2026-12-02T01:00:00.000Z', user: 'tanaka@example.com', pending: 3 } as const;

function hostView(): View {
  return { ...sampleView('host'), host: HOST };
}

function renderHost(view = hostView()) {
  const server = fakeServer(view);
  return { server, ...renderApp({ view, server }) };
}

/** AI に聞く・頼む・AI の状態の言葉（データの AI の解説・案の文は含めない） */
const AI_WORDS = [
  'AI に聞く',
  'AI に頼',
  'AI に結論の案',
  'AI に見直し',
  '資料にする',
  'AI 待機中',
  'AI 未接続',
  '伝える',
];

function expectNoAi(): void {
  expect(document.querySelector('.ai-panel')).toBeNull();
  expect(document.querySelector('.ai-state')).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'AI に聞く' })).toBeNull();
  const text = document.body.textContent ?? '';
  for (const word of AI_WORDS) expect(text).not.toContain(word);
  for (const b of screen.queryAllByRole('button')) {
    const name = `${b.getAttribute('aria-label') ?? ''}${b.textContent ?? ''}`;
    for (const word of AI_WORDS) expect(name).not.toContain(word);
  }
}

describe('ホスト型の画面：AI のものを出さない', () => {
  it('きょう・論点（スレッドを開く・結論の無い論点・ボード）・資料（読む）・まとめ・人のどれにも出ない', async () => {
    const { store } = renderHost();
    expectNoAi();
    act(() => store.getState().openThread(S_BACKLOG));
    expectNoAi();
    // 結論の無い論点（live なら「AI に結論の案を頼む」が出る）
    act(() => store.getState().openIssue(I_MIGRATION));
    expect(screen.getByRole('region', { name: '論点' })).toHaveTextContent('まだ結論はありません');
    expectNoAi();
    act(() => store.getState().setIssuesView('board'));
    expectNoAi();
    act(() => store.getState().openMaterial(A_FLOW));
    await screen.findByRole('table');
    expectNoAi();
    for (const page of ['report', 'people'] satisfies Page[]) {
      act(() => store.getState().go(page));
      expectNoAi();
    }
  });

  it('論点の画面は 一覧｜論点｜スレッド（AI の欄は置かない。AI を開く操作をしても出ない）', () => {
    const { store } = renderHost();
    act(() => store.getState().openIssue(I_NOTICE));
    expect(screen.getByRole('region', { name: 'スレッド' })).toBeInTheDocument();
    act(() => store.getState().openAi());
    expectNoAi();
    act(() => store.getState().go('home'));
    act(() => store.getState().openAi());
    expectNoAi();
  });

  it('ヘッダの「共有」：未取り込みの数の札。押すと publish した時刻・ログインしている人・未取り込みの数', async () => {
    const user = userEvent.setup();
    renderHost();
    const mark = screen.getByRole('button', { name: /^共有の写し/u });
    expect(mark).toHaveAccessibleName(/tanaka@example\.com・未取り込み 3 件$/u);
    expect(mark).toHaveTextContent('共有3');
    await user.click(mark);
    const pop = screen.getByRole('region', { name: '共有の写し' });
    expect(pop).toHaveTextContent('tanaka@example.com');
    expect(pop).toHaveTextContent('未取り込み3 件');
    expect(pop).toHaveTextContent('host pull');
    // 「見るだけ」の印は出さない（人の op ができる）
    expect(screen.queryByText(/見るだけ/u)).toBeNull();
  });

  it('使い方：AI に聞く欄・エージェントに言うことは無く、取り込みの説明', async () => {
    const user = userEvent.setup();
    renderHost();
    await user.click(screen.getByRole('button', { name: '使い方' }));
    const help = screen.getByRole('dialog', { name: '使い方' });
    expect(help).toHaveTextContent('手元で host pull すると');
    expect(help).not.toHaveTextContent('AI に聞く欄');
    expect(help).not.toHaveTextContent('資料にする');
    expect(within(help).queryByRole('heading', { name: 'エージェントに言うこと' })).toBeNull();
  });
});

describe('ホスト型の画面：人の op', () => {
  it('結論にする → 元に戻すの帯に「共有の写しに入りました」', async () => {
    const user = userEvent.setup();
    const { server, store } = renderHost();
    act(() => store.getState().openIssue(I_NOTICE));
    await user.click(within(screen.getByRole('region', { name: '論点' })).getByRole('button', { name: '結論にする' }));
    expect(server.ops).toEqual([{ op: 'confirm_conclusion', issue: I_NOTICE }]);
    const bar = screen.getByRole('button', { name: '元に戻す' }).closest('output');
    expect(bar).toHaveTextContent('共有の写しに入りました。手元で host pull すると反映されます');
  });

  it('発言を記録 → say。送ったら「共有の写しに入りました」', async () => {
    const user = userEvent.setup();
    const { server, store } = renderHost();
    act(() => store.getState().openThread(S_BACKLOG));
    const chat = screen.getByRole('region', { name: 'スレッド' });
    await user.click(within(chat).getByRole('button', { name: '発言を記録' }));
    const form = within(chat).getByRole('form', { name: '発言を記録' });
    await user.selectOptions(within(form).getByRole('combobox', { name: 'だれの発言' }), YAMADA);
    await user.clear(within(form).getByLabelText('日付'));
    await user.type(within(form).getByRole('textbox', { name: '本文' }), '打合せで、SMS は不要と言われました。');
    await user.click(within(form).getByRole('button', { name: '記録する' }));
    expect(server.ops).toEqual([
      { op: 'say', thread: S_BACKLOG, by: YAMADA, text: '打合せで、SMS は不要と言われました。', draft: null },
    ]);
    expect(screen.getByText('共有の写しに入りました。手元で host pull すると反映されます')).toBeInTheDocument();
  });

  it('発言の「…」に「この発言について AI に聞く」は出ない。下書きの「送った」は出て、say（draft つき）', async () => {
    const user = userEvent.setup();
    const { server, store } = renderHost();
    act(() => store.getState().openThread(S_BACKLOG));
    const chat = screen.getByRole('region', { name: 'スレッド' });
    const item = chat.querySelector(`[data-message="${messageId(2)}"]`) as HTMLElement;
    await user.click(within(item).getByRole('button', { name: '発言の操作' }));
    expect(screen.getByRole('menuitem', { name: '削除' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'この発言について AI に聞く' })).toBeNull();
    await user.keyboard('{Escape}');

    const draft = within(chat).getByRole('article', { name: '送る文の下書き' });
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
    expect(screen.getByText('共有の写しに入りました。手元で host pull すると反映されます')).toBeInTheDocument();
  });

  it('資料を直す → edit_material（保存の説明は取り込みの言い方）', async () => {
    const user = userEvent.setup();
    const { server, store } = renderHost();
    act(() => store.getState().openMaterial(A_FEE));
    const reader = screen.getByRole('region', { name: '資料を読む' });
    await within(reader).findByRole('table');
    await user.click(within(reader).getByRole('button', { name: '直す' }));
    const editor = within(reader).getByRole('region', { name: '資料を直す' });
    const save = within(editor).getByRole('button', { name: '保存' });
    expect(save).toHaveAttribute('title', '保存（⌘S・Ctrl+S）。手元で取り込むと AI が受け取ります');
    const box = within(editor).getByRole('textbox', { name: '本文（Markdown）' });
    await user.clear(box);
    await user.type(box, '# 延滞料');
    await user.click(save);
    expect(server.ops).toEqual([{ op: 'edit_material', material: A_FEE, text: '# 延滞料' }]);
  });

  it('削除・スレッドを足す・資料を書く・削除したものも、ホストの画面に出る', async () => {
    const user = userEvent.setup();
    const { server, store } = renderHost();
    act(() => store.getState().openThread(S_BACKLOG));
    const chat = screen.getByRole('region', { name: 'スレッド' });
    await user.click(within(chat).getByRole('button', { name: 'スレッドの操作' }));
    expect(screen.getByRole('menuitem', { name: 'スレッドを直す' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await answerAsk(user, 'スレッドを削除しますか？', '削除する');
    expect(server.ops).toEqual([{ op: 'delete_thread', thread: S_BACKLOG, reason: null }]);
    expect(screen.getByText('共有の写しに入りました。手元で host pull すると反映されます')).toBeInTheDocument();
    const mid = screen.getByRole('region', { name: '論点' });
    expect(within(mid).getByRole('button', { name: 'スレッドを足す' })).toBeInTheDocument();
    expect(within(mid).getByRole('button', { name: '論点の操作' })).toBeInTheDocument();
    const list = screen.getByRole('navigation', { name: '論点の一覧' });
    expect(within(list).getByRole('button', { name: /^削除したもの（\d+）$/u })).toBeInTheDocument();
    act(() => store.getState().go('materials'));
    expect(
      within(screen.getByRole('complementary', { name: '資料の一覧' })).getByRole('button', { name: '資料を書く' }),
    ).toBeInTheDocument();
  });
});

describe('ホスト型の画面：メモの欄（AI に聞く欄の代わり）', () => {
  /** 論点「予約の連絡手段」に、メモ 2 つ（古い順に並ぶか）と AI への問いと答え（メモの欄には出ない）を足した view */
  function withNotes(): View {
    const view = hostView();
    const human = { author: 'human', by: ME } as const;
    return {
      ...view,
      asks: [
        ...view.asks,
        message(41, null, I_NOTICE, 'memo', '後のメモ', { ...human, at: '2026-12-01T10:00:00.000Z' }),
        message(40, null, I_NOTICE, 'memo', '先のメモ', { ...human, at: '2026-11-30T10:00:00.000Z' }),
        message(42, null, I_NOTICE, 'ask', '足りない合意は？', { ...human, answered: true }),
        message(43, null, I_NOTICE, 'note', '山田さんの合意が要ります。', { replyTo: messageId(42) }),
      ].sort((a, b) => a.id.localeCompare(b.id)),
    };
  }

  it('対象（このスレッド｜この論点）のメモだけを古い順に。AI の問いと答えは出さない。書いて Cmd/Ctrl+Enter で memo', async () => {
    const user = userEvent.setup();
    const { server, store } = renderHost(withNotes());
    act(() => store.getState().openIssue(I_NOTICE));
    const panel = screen.getByRole('complementary', { name: 'メモ' });
    expect(within(panel).getByRole('heading', { name: 'メモ' })).toBeInTheDocument();
    // 開いた論点では、対象はスレッド（最初のスレッド）。論点に替えると、論点のメモ
    expect(within(panel).getByRole('button', { name: 'このスレッド' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).queryAllByRole('article', { name: 'メモ' })).toHaveLength(0);
    await user.click(within(panel).getByRole('button', { name: 'この論点' }));
    expect(
      within(panel)
        .getAllByRole('article', { name: 'メモ' })
        .map((a) => a.querySelector('.pre')?.textContent),
    ).toEqual(['先のメモ', '後のメモ']);
    expect(panel).not.toHaveTextContent('足りない合意は？');
    expect(panel).not.toHaveTextContent('山田さんの合意が要ります。');
    expectNoAi();

    await user.type(within(panel).getByRole('textbox', { name: 'メモに書くこと' }), '次の打合せで確かめる');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(server.ops).toEqual([{ op: 'memo', thread: null, issue: I_NOTICE, text: '次の打合せで確かめる' }]);
    expect(within(panel).getByRole('textbox', { name: 'メモに書くこと' })).toHaveValue('');
    expect(screen.getByText('共有の写しに入りました。手元で host pull すると反映されます')).toBeInTheDocument();

    // スレッドのメモ：ボタンで送る（thread と、そのスレッドの論点）
    await user.click(within(panel).getByRole('button', { name: 'このスレッド' }));
    await user.type(within(panel).getByRole('textbox', { name: 'メモに書くこと' }), '電話で確かめた');
    await user.click(within(panel).getByRole('button', { name: 'メモを残す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'memo', thread: S_BACKLOG, issue: I_NOTICE, text: '電話で確かめた' });
  });

  it('論点の列の頭の「メモ」で、畳んだ欄を出す（狭い幅ではシートを開く）。live には無い', async () => {
    const user = userEvent.setup();
    const { store } = renderHost();
    act(() => store.getState().openIssue(I_NOTICE));
    const panel = screen.getByRole('complementary', { name: 'メモ' });
    await user.click(within(panel).getByRole('button', { name: 'メモの欄を畳む' }));
    expect(store.getState().side.aiHidden).toBe(true);
    await user.click(
      within(screen.getByRole('region', { name: '論点' })).getByRole('button', { name: 'メモの欄を開く' }),
    );
    expect(store.getState().side.aiHidden).toBe(false);
    expect(panel).toHaveAttribute('data-open');
    expect(within(panel).getByRole('textbox', { name: 'メモに書くこと' })).toHaveFocus();
  });

  it('live の論点の画面は今までどおり AI に聞く欄（メモの欄・「メモ」のボタンは無い）', () => {
    const view = sampleView('live');
    const { store } = renderApp({ view, server: fakeServer(view) });
    act(() => store.getState().openIssue(I_NOTICE));
    expect(screen.getByRole('complementary', { name: 'AI に聞く' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'メモ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'メモの欄を開く' })).toBeNull();
  });
});

describe('ホストとの通信（api）', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(status: number, body: string) {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('host の POST に X-Requested-With: ronten を付ける（GET と live の POST には付けない）', async () => {
    const view = hostView();
    const fetch = stubFetch(200, JSON.stringify({ ok: true, view }));
    const host = createHttpApi('host');
    expect(await host.op({ op: 'confirm_conclusion', issue: I_NOTICE })).toEqual({ ok: true, view });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/op');
    expect(fetch.mock.calls[0]?.[1]?.headers).toEqual({
      'content-type': 'application/json',
      'x-requested-with': 'ronten',
    });
    await host.state();
    expect(fetch.mock.calls[1]?.[1]?.headers).toBeUndefined();
    await createHttpApi('live').op({ op: 'confirm_conclusion', issue: I_NOTICE });
    expect(fetch.mock.calls[2]?.[1]?.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('host で 401・403（本文が JSON でなくても）は、ログインし直す知らせ', async () => {
    for (const status of [401, 403]) {
      stubFetch(status, 'Unauthorized');
      const reply = await createHttpApi('host').state();
      expect(reply).toEqual({
        ok: false,
        error: `ログインが切れたか、この画面に入る権限がありません（${status}）。画面を開き直して、ログインしてください。`,
      });
    }
    stubFetch(403, JSON.stringify({ ok: false }));
    expect(await createHttpApi('live').state()).toEqual({
      ok: false,
      error: '合言葉が合いません。画面を開き直してください',
    });
  });
});

describe('ホスト型の画面：リンクをコピー', () => {
  it('論点・スレッド・発言・資料の「…」から、場所の URL を写す。まだ取り込まれていないものは番号が変わりうると書く', async () => {
    const view = hostView();
    const user = userEvent.setup();
    const { store } = renderHost({
      ...view,
      threads: view.threads.map((t) => (t.id === S_BACKLOG ? { ...t, created: '2026-12-02T03:00:00.000Z' } : t)),
    });
    const copyFrom = async (menu: string) => {
      const [button] = screen.getAllByRole('button', { name: menu });
      if (!button) throw new Error(`${menu} がない`);
      await user.click(button);
      await user.click(screen.getByRole('menuitem', { name: 'リンクをコピー' }));
      return navigator.clipboard.readText();
    };
    act(() => store.getState().openIssue(I_NOTICE, S_BACKLOG));
    expect(await copyFrom('論点の操作')).toBe(`${location.origin}/#/${I_NOTICE}`);
    expect(screen.getByRole('status')).toHaveTextContent('リンクをコピーしました');
    expect(screen.getByRole('status')).not.toHaveTextContent('番号が変わる');
    expect(await copyFrom('スレッドの操作')).toBe(`${location.origin}/#/${S_BACKLOG}`);
    expect(screen.getByRole('status')).toHaveTextContent('番号が変わることがあります');
    expect(await copyFrom('発言の操作')).toBe(`${location.origin}/#/M-0001`);
    act(() => store.getState().openMaterial(A_FLOW));
    expect(await copyFrom('資料の操作')).toBe(`${location.origin}/#/${A_FLOW}`);
  });

  it('写せないときは、選んでコピーできる URL を出す。手元の画面には出さない', async () => {
    const user = userEvent.setup();
    const { store, unmount } = renderHost();
    act(() => store.getState().openIssue(I_NOTICE));
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new DOMException('denied'));
    await user.click(screen.getByRole('button', { name: '論点の操作' }));
    await user.click(screen.getByRole('menuitem', { name: 'リンクをコピー' }));
    expect(screen.getByRole('textbox', { name: 'リンク' })).toHaveValue(`${location.origin}/#/${I_NOTICE}`);
    unmount();

    const live = renderApp({ view: sampleView(), server: fakeServer(sampleView()) });
    act(() => live.store.getState().openIssue(I_NOTICE));
    await user.click(screen.getByRole('button', { name: '論点の操作' }));
    expect(screen.queryByRole('menuitem', { name: 'リンクをコピー' })).toBeNull();
  });
});
