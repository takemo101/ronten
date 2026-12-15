// @vitest-environment jsdom
// AI に聞く欄：論点の画面では列に常設（対象の切り替え・定型の頼み・送る op・問いと答えの会話・答え待ち・幅を覚える）、
// ほかの画面ではヘッダの「AI に聞く」で開くシート（対象は全体だけ）。
import { act, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { A_FLOW, I_NOTICE, M_ANSWER, M_ASK, ME, message, S_BACKLOG, sampleView } from './sample';
import { fakeServer, installBrowserFakes, memoryLayout, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const panel = () => screen.getByRole('complementary', { name: 'AI に聞く' });
const scope = (name: string) => within(panel()).getByRole('button', { name });
const box = () => within(panel()).getByRole('textbox', { name: 'AI に聞くこと' });

/** 論点「予約の連絡手段」に、答え待ちの問いを 1 つ足した view */
function withIssueAsk(view: View): View {
  const ask = view.asks[0];
  if (!ask) throw new Error('見本に問いが無い');
  return {
    ...view,
    asks: [
      ...view.asks,
      { ...ask, id: messageId(30), issue: I_NOTICE, text: '足りない合意は？', answered: false, by: ME },
    ],
  };
}

/** 山田さんの発言（S_BACKLOG の 2 つ目） */
const M_YAMADA = messageId(2);

/** スレッドの発言の「…」の「この発言について AI に聞く」 */
async function askAbout(user: UserEvent, id = M_YAMADA) {
  const item = screen.getByRole('region', { name: 'スレッド' }).querySelector(`[data-message="${id}"]`) as HTMLElement;
  await user.click(within(item).getByRole('button', { name: '発言の操作' }));
  await user.click(screen.getByRole('menuitem', { name: 'この発言について AI に聞く' }));
}

const quote = () => within(panel()).queryByRole('group', { name: '聞く発言' });

async function openNotice(view = sampleView()) {
  const user = userEvent.setup();
  const server = fakeServer(view);
  const layout = memoryLayout();
  const rendered = renderApp({ view, server, layoutMemory: layout });
  act(() => rendered.store.getState().openIssue(I_NOTICE));
  return { user, server, layout, ...rendered };
}

describe('AI に聞く（論点の画面）', () => {
  it('対象は開いているスレッド。定型の頼みを押すと入力に入り、送るとそのスレッドへの ask_ai', async () => {
    const { user, server } = await openNotice();
    expect(scope('このスレッド')).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel()).getByText('「予約の連絡手段」について')).toBeInTheDocument();
    await user.click(within(panel()).getByRole('button', { name: '相手に何を聞けばいい？' }));
    expect(box()).toHaveValue('相手に何を聞けばいい？');
    expect(box()).toHaveFocus();
    // 書きかけがあれば、定型の頼みは引っ込む
    expect(within(panel()).queryByRole('group', { name: '定型の頼み' })).toBeNull();
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      {
        op: 'ask_ai',
        thread: S_BACKLOG,
        issue: I_NOTICE,
        material: null,
        message: null,
        text: '相手に何を聞けばいい？',
      },
    ]);
    expect(box()).toHaveValue('');
  });

  it('資料を作る頼み：論点は「この論点の資料を作って」「図にして」、資料は「要点をまとめて」「図にして」', async () => {
    const { user, server, store } = await openNotice();
    await user.click(scope('この論点'));
    const presets = () =>
      within(within(panel()).getByRole('group', { name: '定型の頼み' }))
        .getAllByRole('button')
        .map((b) => b.textContent);
    expect(presets()).toEqual(expect.arrayContaining(['この論点の資料を作って', '図にして']));
    await user.click(within(panel()).getByRole('button', { name: 'この論点の資料を作って' }));
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: null, issue: I_NOTICE, material: null, message: null, text: 'この論点の資料を作って' },
    ]);

    act(() => store.getState().openMaterial(A_FLOW));
    act(() => store.getState().openAi('material'));
    expect(scope('この資料')).toHaveAttribute('aria-pressed', 'true');
    expect(presets()).toEqual(expect.arrayContaining(['要点をまとめて', '図にして']));
    await user.click(within(panel()).getByRole('button', { name: '図にして' }));
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops.at(-1)).toEqual({
      op: 'ask_ai',
      thread: null,
      issue: I_NOTICE,
      material: A_FLOW,
      message: null,
      text: '図にして',
    });
  });

  it('この論点・全体に切り替えると、定型の頼みと送る先が替わる。Cmd/Ctrl+Enter で送る', async () => {
    const { user, server } = await openNotice();
    await user.click(scope('この論点'));
    expect(within(panel()).queryByRole('button', { name: '相手に何を聞けばいい？' })).toBeNull();
    await user.type(box(), 'SMS の費用は？');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: null, issue: I_NOTICE, material: null, message: null, text: 'SMS の費用は？' },
    ]);

    await user.click(scope('全体'));
    expect(within(panel()).getByText('案件の全体について')).toBeInTheDocument();
    // 全体の問いと答え（答えの Markdown は描く）
    expect(within(panel()).getByRole('article', { name: 'あなたの問い' })).toHaveTextContent(
      'まだ決まっていない大きなことは？',
    );
    expect(within(panel()).getByRole('article', { name: 'AI の答え' })).toHaveTextContent(
      'データ移行の範囲がまだ決まっていません。',
    );
    // 全体の定型の頼みを押すと入力に入り、⌘Enter で全体への問いとして送る
    await user.click(within(panel()).getByRole('button', { name: '次にすることは？' }));
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(server.ops.at(-1)).toEqual({
      op: 'ask_ai',
      thread: null,
      issue: null,
      material: null,
      message: null,
      text: '次にすることは？',
    });
  });

  it('答え待ちは「AI の番」。答えが届くと問いの下に出る', async () => {
    const view = withIssueAsk(sampleView());
    const { user, server, store } = await openNotice(view);
    await user.click(scope('この論点'));
    expect(within(panel()).getByRole('article', { name: 'あなたの問い' })).toHaveTextContent('足りない合意は？');
    expect(panel()).toHaveTextContent('AI の番');

    const answer = view.asks[1];
    if (!answer) throw new Error('見本に答えが無い');
    server.view = {
      ...view,
      asks: [
        ...view.asks,
        { ...answer, id: messageId(31), issue: I_NOTICE, replyTo: messageId(30), text: '佐藤さんの合意がまだです。' },
      ],
    };
    await act(() => store.getState().refresh());
    expect(within(panel()).getByRole('article', { name: 'AI の答え' })).toHaveTextContent('佐藤さんの合意がまだです。');
    expect(panel()).not.toHaveTextContent('AI の番');
  });

  it('幅のつまみ（← で広がる）はこのブラウザに覚える。畳むと覚え、ヘッダの「AI に聞く」で出す', async () => {
    const { user, layout } = await openNotice();
    within(panel()).getByRole('separator', { name: 'AI に聞く欄の幅' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(layout.saved.ai).toBe(376);
    await user.click(within(panel()).getByRole('button', { name: 'AI の欄を畳む' }));
    expect(layout.saved.aiHidden).toBe(true);
    expect(document.querySelector('.three')).toHaveAttribute('data-ai-hidden');
    await user.click(screen.getByRole('button', { name: 'AI に聞く' }));
    expect(layout.saved.aiHidden).toBe(false);
    expect(box()).toHaveFocus();
  });

  it('答えの「資料にする」：同じ対象への ask_ai（文に答えの ID）。頼んだ問いがあれば「資料にするよう頼みました」で、問いの ID は文の頭に読み替える（答えの中の ID も）', async () => {
    const base = sampleView();
    const view: View = {
      ...base,
      asks: base.asks.map((m) =>
        m.id === M_ANSWER ? { ...m, text: `**${I_NOTICE}** の SMS（${M_ASK}）がまだです。` } : m,
      ),
    };
    const { user, server, store } = await openNotice(view);
    await user.click(scope('全体'));
    const answer = within(panel()).getByRole('article', { name: 'AI の答え' });
    const keep = within(answer).getByRole('button', { name: '資料にする' });
    expect(keep).not.toHaveClass('primary');
    await user.click(keep);
    const text = `この答えを資料にしてください（${M_ANSWER}）。`;
    expect(server.ops).toEqual([{ op: 'ask_ai', thread: null, issue: null, material: null, message: null, text }]);

    const ask = server.view.asks[0];
    if (!ask) throw new Error('見本に問いが無い');
    server.view = { ...server.view, asks: [...server.view.asks, { ...ask, id: messageId(40), text, answered: false }] };
    await act(() => store.getState().refresh());
    expect(within(panel()).getAllByRole('article', { name: 'AI の答え' })[0]).toHaveTextContent(
      '資料にするよう頼みました',
    );
    expect(within(panel()).queryByRole('button', { name: '資料にする' })).toBeNull();
    const asks = within(panel()).getAllByRole('article', { name: 'あなたの問い' });
    expect(asks.at(-1)).toHaveTextContent(
      'この答えを資料にしてください（「予約の連絡手段 の SMS（発言）がまだです。」）。',
    );
    expect(panel().textContent).not.toMatch(/\b[ISDMPA]-\d+/u);
  });

  it('全体の定型の頼みに「点検して」', async () => {
    const { user, server } = await openNotice();
    await user.click(scope('全体'));
    await user.click(within(panel()).getByRole('button', { name: '点検して' }));
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: null, issue: null, material: null, message: null, text: '点検して' },
    ]);
  });

  it('見るだけの画面：問いと答えは読めるが、入力は無い', () => {
    const view = sampleView('static');
    const { store } = renderApp({ view });
    act(() => store.getState().openIssue(I_NOTICE));
    act(() => store.getState().setAiScope('all'));
    expect(within(panel()).getByRole('article', { name: 'AI の答え' })).toBeInTheDocument();
    expect(within(panel()).queryByRole('textbox')).toBeNull();
  });
});

describe('発言について AI に聞く', () => {
  it('発言の「…」から：対象はこのスレッド、入力の上に引用（だれ・日付・文の頭）・入力へ。送ると ask_ai の message、引用は外れる', async () => {
    const { user, server, store } = await openNotice();
    act(() => store.getState().setAiScope('issue'));
    await askAbout(user);
    expect(scope('このスレッド')).toHaveAttribute('aria-pressed', 'true');
    expect(quote()).toHaveTextContent('山田');
    expect(quote()).toHaveTextContent('11/30');
    expect(quote()).toHaveTextContent('SMS は今回は見送ります。');
    expect(box()).toHaveFocus();
    await user.type(box(), '来年度に入れる約束ですか？');
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      {
        op: 'ask_ai',
        thread: S_BACKLOG,
        issue: I_NOTICE,
        material: null,
        message: M_YAMADA,
        text: '来年度に入れる約束ですか？',
      },
    ]);
    expect(quote()).toBeNull();
  });

  it('× で引用を外すと message は付かない。対象を替えても外れる', async () => {
    const { user, server } = await openNotice();
    await askAbout(user);
    await user.click(within(panel()).getByRole('button', { name: '引用を外す' }));
    expect(quote()).toBeNull();
    await user.type(box(), 'このスレッドの要点は？');
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      {
        op: 'ask_ai',
        thread: S_BACKLOG,
        issue: I_NOTICE,
        material: null,
        message: null,
        text: 'このスレッドの要点は？',
      },
    ]);

    await askAbout(user);
    expect(quote()).not.toBeNull();
    await user.click(scope('この論点'));
    await user.click(scope('このスレッド'));
    expect(quote()).toBeNull();
  });

  it('発言について聞いた問いの吹き出しとベルの答えに、その発言の引用。押すとその発言へ', async () => {
    const view = sampleView();
    const ask = message(31, S_BACKLOG, I_NOTICE, 'ask', '来年度に入れる約束ですか？', {
      author: 'human',
      by: ME,
      about: M_YAMADA,
      answered: true,
    });
    const answer = message(32, S_BACKLOG, I_NOTICE, 'note', '約束ではなく、予算しだいです。', {
      replyTo: ask.id,
      created: '2026-12-02T00:00:00.000Z',
    });
    const asked: View = {
      ...view,
      threads: view.threads.map((t) => (t.id === S_BACKLOG ? { ...t, messages: [...t.messages, ask, answer] } : t)),
    };
    const { user, store } = await openNotice(asked);
    const pair = within(panel()).getByRole('article', { name: 'あなたの問い' });
    await user.click(within(pair).getByRole('button', { name: /SMS は今回は見送ります/u }));
    expect(store.getState().focus).toBe(M_YAMADA);

    await user.click(screen.getByRole('button', { name: /お知らせ/u }));
    const bell = screen.getByRole('dialog', { name: 'お知らせ' });
    const entry = within(bell).getByText('約束ではなく、予算しだいです。').closest('li') as HTMLElement;
    expect(entry).toHaveTextContent('この発言について：');
    act(() => store.getState().openIssue(I_NOTICE));
    expect(store.getState().focus).toBeNull();
    await user.click(within(entry).getByRole('button', { name: /SMS は今回は見送ります/u }));
    expect(store.getState().focus).toBe(M_YAMADA);
    expect(screen.queryByRole('dialog', { name: 'お知らせ' })).toBeNull();
  });
});

describe('AI に聞く（ほかの画面）', () => {
  it('ヘッダの「AI に聞く」で右のシートを開く。対象は全体だけで、閉じられる', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const server = fakeServer(view);
    renderApp({ view, server });
    expect(screen.queryByRole('complementary', { name: 'AI に聞く' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'AI に聞く' }));
    expect(within(panel()).queryByRole('button', { name: 'この論点' })).toBeNull();
    expect(within(panel()).getByText('案件の全体について')).toBeInTheDocument();
    expect(box()).toHaveFocus();
    await user.type(box(), 'まだ決まっていないことは？');
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: null, issue: null, material: null, message: null, text: 'まだ決まっていないことは？' },
    ]);
    await user.click(within(panel()).getByRole('button', { name: 'AI に聞く欄を閉じる' }));
    expect(screen.queryByRole('complementary', { name: 'AI に聞く' })).toBeNull();
  });
});

describe('AI との会話のクリア', () => {
  /** 全体の会話（答えた問い）を、全体でクリアした view：区切りは問いの番号 */
  const clearedView = (): View => {
    const view = sampleView();
    return {
      ...view,
      asks: view.asks.map((m) => ({ ...m, cleared: true })),
      aiCleared: { all: 11 },
    };
  };

  it('頭の「クリア」：その対象の clear_ai。押したあとの「元に戻す」は前の区切りへの unclear_ai', async () => {
    const user = userEvent.setup();
    const view = { ...sampleView(), aiCleared: { all: 3 } };
    const server = fakeServer(view);
    renderApp({ view, server });
    await user.click(screen.getByRole('button', { name: 'AI に聞く' }));
    await user.click(within(panel()).getByRole('button', { name: 'クリア' }));
    expect(server.ops).toEqual([{ op: 'clear_ai', thread: null, issue: null, material: null }]);
    const bar = screen.getByRole('status');
    expect(bar).toHaveTextContent('AI との会話をクリアしました');
    await user.click(within(bar).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'unclear_ai', thread: null, issue: null, material: null, through: 3 });
  });

  it('クリアした会話：前の問いと答えは畳んだ「前の会話（n）」に。今の会話は空で、クリアは出さない', async () => {
    const user = userEvent.setup();
    const view = clearedView();
    renderApp({ view, server: fakeServer(view) });
    await user.click(screen.getByRole('button', { name: 'AI に聞く' }));
    expect(within(panel()).queryByRole('button', { name: 'クリア' })).toBeNull();
    const past = within(panel()).getByText('前の会話（1）');
    expect(within(panel()).getByText('案件の全体について AI に聞く')).toBeInTheDocument();
    await user.click(past);
    const log = within(panel()).getByRole('list', { name: '前の会話' });
    expect(log).toHaveTextContent('まだ決まっていない大きなことは？');
    expect(log).toHaveTextContent('データ移行');
    // 前の答えは資料にしない
    expect(within(log).queryByRole('button', { name: '資料にする' })).toBeNull();
  });

  it('答える前にクリアした問いは、AI の番にしない', async () => {
    const user = userEvent.setup();
    const base = sampleView();
    const view: View = {
      ...base,
      asks: [
        message(12, null, null, 'ask', '答えを待たずにクリアした問い', {
          by: ME,
          author: 'human',
          cleared: true,
        }),
      ],
      aiCleared: { all: 12 },
    };
    renderApp({ view, server: fakeServer(view) });
    await user.click(screen.getByRole('button', { name: 'AI に聞く' }));
    await user.click(within(panel()).getByText('前の会話（1）'));
    const log = within(panel()).getByRole('list', { name: '前の会話' });
    expect(log).toHaveTextContent('答える前にクリアしました');
    expect(log).not.toHaveTextContent('AI の番');
  });
});
