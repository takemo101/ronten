// @vitest-environment jsdom
// AI に聞く欄：論点の画面では列に常設（対象の切り替え・定型の頼み・送る op・問いと答えの会話・答え待ち・幅を覚える）、
// ほかの画面ではヘッダの「AI に聞く」で開くシート（対象は全体だけ）。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { AI_PRESETS } from '../../src/web/features/AiPanel';
import { A_FLOW, I_NOTICE, ME, S_BACKLOG, sampleView } from './sample';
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
    const presets = within(within(panel()).getByRole('group', { name: '定型の頼み' })).getAllByRole('button');
    expect(presets.map((b) => b.textContent)).toEqual([...AI_PRESETS.thread]);
    await user.click(within(panel()).getByRole('button', { name: AI_PRESETS.thread[0] }));
    expect(box()).toHaveValue(AI_PRESETS.thread[0]);
    expect(box()).toHaveFocus();
    await user.click(within(panel()).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: S_BACKLOG, issue: I_NOTICE, material: null, text: AI_PRESETS.thread[0] },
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
      { op: 'ask_ai', thread: null, issue: I_NOTICE, material: null, text: 'この論点の資料を作って' },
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
      text: '図にして',
    });
  });

  it('この論点・全体に切り替えると、定型の頼みと送る先が替わる。Cmd/Ctrl+Enter で送る', async () => {
    const { user, server } = await openNotice();
    await user.click(scope('この論点'));
    expect(within(panel()).getByRole('button', { name: AI_PRESETS.issue[0] })).toBeInTheDocument();
    await user.type(box(), 'SMS の費用は？');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: null, issue: I_NOTICE, material: null, text: 'SMS の費用は？' },
    ]);

    await user.click(scope('全体'));
    expect(within(panel()).getByText('案件の全体について')).toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: AI_PRESETS.all[1] })).toBeInTheDocument();
    // 全体の問いと答え（答えの Markdown は描く）
    expect(within(panel()).getByRole('article', { name: 'あなたの問い' })).toHaveTextContent(
      'まだ決まっていない大きなことは？',
    );
    expect(within(panel()).getByRole('article', { name: 'AI の答え' })).toHaveTextContent(
      'データ移行の範囲がまだ決まっていません。',
    );
    await user.type(box(), '次にすることは？{Meta>}{Enter}{/Meta}');
    expect(server.ops.at(-1)).toEqual({
      op: 'ask_ai',
      thread: null,
      issue: null,
      material: null,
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

  it('見るだけの画面：問いと答えは読めるが、入力は無い', () => {
    const view = sampleView('static');
    const { store } = renderApp({ view });
    act(() => store.getState().openIssue(I_NOTICE));
    act(() => store.getState().setAiScope('all'));
    expect(within(panel()).getByRole('article', { name: 'AI の答え' })).toBeInTheDocument();
    expect(within(panel()).queryByRole('textbox')).toBeNull();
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
      { op: 'ask_ai', thread: null, issue: null, material: null, text: 'まだ決まっていないことは？' },
    ]);
    await user.click(within(panel()).getByRole('button', { name: 'AI に聞く欄を閉じる' }));
    expect(screen.queryByRole('complementary', { name: 'AI に聞く' })).toBeNull();
  });
});
