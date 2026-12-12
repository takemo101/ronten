// @vitest-environment jsdom
// 資料：タブの一覧（題・元・論点・人が直した印・隠したものは畳む）・絞り込み（論点・文字）・読む画面（本文は Markdown。live は
// GET /api/material/:id、static は起動データ）・直す（エディタとプレビュー → edit_material。詳しくは editor.test.tsx）・隠す（元に戻す）・論点の欄の「資料」の節（← 論点）・
// AI に聞く欄の「この資料」・きょうのカードの長い結論の畳み。
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { A_FEE, A_FLOW, I_LATE_FEE, I_NOTICE, ME, SAMPLE_MATERIAL_TEXTS, sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const main = () => screen.getByRole('main', { name: '資料' });
const list = () => screen.getByRole('complementary', { name: '資料の一覧' });
const reader = () => screen.getByRole('region', { name: '資料を読む' });
/** 一覧に見せている資料の題（隠したものの畳みの中は除く） */
const cardTitles = () =>
  within(list())
    .getAllByRole('button')
    .filter((b) => !b.closest('details'))
    .flatMap((b) => b.querySelector('.mat-title')?.textContent ?? []);

async function openTab(view = sampleView()) {
  const user = userEvent.setup();
  const server = fakeServer(view);
  const rendered = renderApp({ view, server });
  await user.click(within(screen.getByRole('navigation', { name: '画面' })).getByRole('button', { name: '資料' }));
  return { user, server, ...rendered };
}

describe('資料のタブ', () => {
  it('一覧：新しく直した順に題・元・論点・人が直した印。隠したものは畳んで下に', async () => {
    await openTab();
    expect(main()).toBeInTheDocument();
    expect(cardTitles()).toEqual(['延滞料の試算', '予約の知らせの流れ（打合せ資料）']);
    const fee = within(list()).getByRole('button', { name: /延滞料の試算/u });
    expect(fee).toHaveTextContent('山田さんからメールで受け取った表');
    expect(fee).toHaveTextContent('延滞の扱い・予約の連絡手段');
    expect(fee).toHaveTextContent('人が直した');
    const hidden = within(list()).getByText('隠した資料').closest('details');
    expect(hidden).not.toHaveAttribute('open');
    expect(hidden).toHaveTextContent('古い画面案');
    expect(within(reader()).getByText('一覧から資料を選んでください。')).toBeInTheDocument();
  });

  it('論点と文字で絞り込む', async () => {
    const { user } = await openTab();
    await user.selectOptions(within(list()).getByRole('combobox', { name: '論点で絞る' }), I_LATE_FEE);
    expect(cardTitles()).toEqual(['延滞料の試算']);
    await user.selectOptions(within(list()).getByRole('combobox', { name: '論点で絞る' }), '*');
    await user.type(within(list()).getByRole('searchbox', { name: '資料を探す' }), '打合せ');
    expect(cardTitles()).toEqual(['予約の知らせの流れ（打合せ資料）']);
    await user.clear(within(list()).getByRole('searchbox', { name: '資料を探す' }));
    await user.type(within(list()).getByRole('searchbox', { name: '資料を探す' }), 'docs/打合せ');
    expect(cardTitles()).toEqual(['予約の知らせの流れ（打合せ資料）']);
  });

  it('読む：頭に元・論点（押すと論点へ）・更新とだれが書いたか。本文はサーバーから読んで Markdown で描く（表・図・脚注・目次）', async () => {
    const { user, server, store } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /予約の知らせの流れ/u }));
    expect(server.api.material).toHaveBeenCalledWith(A_FLOW);
    const body = await within(reader()).findByRole('table');
    expect(body).toHaveTextContent('SMS');
    expect(within(reader()).getByRole('heading', { level: 2, name: '予約の知らせの流れ（打合せ資料）' })).toBeVisible();
    expect(reader()).toHaveTextContent('docs/打合せ資料.pdf');
    expect(reader()).toHaveTextContent('AI が書いた');
    // 図は、chunk を読まない画面ではコードのまま（「描けませんでした」は出さない）
    const figure = within(reader()).getByRole('figure', { name: '図' });
    expect(figure).toHaveTextContent('flowchart LR');
    expect(figure).not.toHaveTextContent('描けませんでした');
    expect(within(reader()).getByRole('region', { name: '脚注' })).toHaveTextContent('読めなかった手書きの欄');
    // 目次：見出しの多い資料。押すとその見出しへ
    await user.click(within(reader()).getByText('目次'));
    await user.click(within(reader()).getByRole('button', { name: '知らせの手段' }));
    const target = within(reader()).getByRole('heading', { name: '知らせの手段' });
    expect(target.id).not.toBe('');
    expect(target.scrollIntoView).toHaveBeenCalled();
    // 論点へ
    await user.click(within(reader()).getByRole('button', { name: '予約の連絡手段' }));
    expect(store.getState().page).toBe('issues');
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_NOTICE });
  });

  it('本文を読めなければ理由を出す', async () => {
    const view = sampleView();
    const server = fakeServer(view);
    server.materialTexts = {};
    const { store } = renderApp({ view, server });
    act(() => store.getState().openMaterial(A_FLOW));
    expect(await within(reader()).findByRole('alert')).toHaveTextContent(
      '本文を読めません：資料が見つかりません（404）',
    );
    expect(within(reader()).getByRole('button', { name: '直す' })).toBeDisabled();
  });

  it('直す：一覧を畳み、狭い幅は書く｜プレビューの切り替え。保存（主ボタン）で edit_material（本文の全体）', async () => {
    const { user, server } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /延滞料の試算/u }));
    await within(reader()).findByRole('table');
    await user.click(within(reader()).getByRole('button', { name: '直す' }));
    const editor = within(reader()).getByRole('region', { name: '資料を直す' });
    expect(document.querySelector('.mats')).toHaveAttribute('data-editing');
    const box = within(editor).getByRole('textbox', { name: '本文（Markdown）' });
    expect(box).toHaveValue(SAMPLE_MATERIAL_TEXTS[A_FEE]);
    expect(within(editor).getByRole('button', { name: '保存' })).toBeDisabled();
    expect(
      within(within(editor).getByRole('group', { name: '見せ方' }))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['書く', 'プレビュー']);
    await user.clear(box);
    await user.type(box, '# 延滞料{Enter}{Enter}- **8 日目**から');
    expect(within(editor).getByText('未保存')).toBeInTheDocument();
    await user.click(within(editor).getByRole('button', { name: 'プレビュー' }));
    const pv = within(editor).getByRole('region', { name: 'プレビュー' });
    expect(within(pv).getByRole('heading', { name: '延滞料' })).toBeInTheDocument();
    expect(pv.querySelector('strong')).toHaveTextContent('8 日目');
    expect(document.querySelectorAll('.btn.primary')).toHaveLength(1);
    await user.click(within(editor).getByRole('button', { name: '保存' }));
    expect(server.ops).toEqual([{ op: 'edit_material', material: A_FEE, text: '# 延滞料\n\n- **8 日目**から' }]);
    expect(within(reader()).queryByRole('region', { name: '資料を直す' })).toBeNull();
    expect(document.querySelector('.mats')).not.toHaveAttribute('data-editing');
  });

  it('隠す → 元に戻す（unhide_material）', async () => {
    const { user, server } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /延滞料の試算/u }));
    await user.click(within(reader()).getByRole('button', { name: '資料の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '隠す' }));
    expect(server.ops).toEqual([{ op: 'hide_material', material: A_FEE }]);
    const bar = screen.getByRole('status');
    expect(bar).toHaveTextContent('資料を隠しました');
    await user.click(within(bar).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'unhide_material', material: A_FEE });
  });

  it('見るだけの画面：本文は起動データ（materialTexts）から読み、直す・隠すは無い', async () => {
    const view = sampleView('static');
    const { store } = renderApp({ view, materialTexts: { [A_FEE]: '| 日数 | 金額 |\n|--|--|\n| 8 | 10 |' } });
    act(() => store.getState().openMaterial(A_FEE));
    expect(await within(reader()).findByRole('table')).toHaveTextContent('金額');
    expect(within(reader()).queryByRole('button', { name: '直す' })).toBeNull();
    expect(within(reader()).queryByRole('button', { name: '資料の操作' })).toBeNull();
  });
});

describe('論点の欄の「資料」', () => {
  it('その論点の資料（隠したものは除く）。押すと資料のタブで読み、「← 論点」で戻る', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const { store } = renderApp({ view, server: fakeServer(view) });
    act(() => store.getState().openIssue(I_NOTICE));
    const part = screen.getByRole('region', { name: '資料' });
    const cards = within(part).getAllByRole('button');
    expect(cards.map((c) => c.querySelector('.mat-title')?.textContent)).toEqual([
      '予約の知らせの流れ（打合せ資料）',
      '延滞料の試算',
    ]);
    await user.click(within(part).getByRole('button', { name: /予約の知らせの流れ/u }));
    expect(store.getState().page).toBe('materials');
    await within(reader()).findByRole('table');
    await user.click(within(reader()).getByRole('button', { name: '論点' }));
    expect(store.getState().page).toBe('issues');
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_NOTICE });
  });
});

describe('AI に聞く（この資料）', () => {
  /** 資料についての問いを 1 つ足した view（論点の問いとは別の会話） */
  function withMaterialAsk(view: View): View {
    const ask = view.asks[0];
    if (!ask) throw new Error('見本に問いが無い');
    return {
      ...view,
      asks: [
        ...view.asks,
        { ...ask, id: messageId(40), issue: I_LATE_FEE, material: A_FEE, text: 'この表の出どころは？', by: ME },
      ],
    };
  }

  it('資料を読んでいるときは「この資料」。会話はその資料の問いだけ。送ると material と資料の最初の論点つきの ask_ai。メモは無い', async () => {
    const { user, server } = await openTab(withMaterialAsk(sampleView()));
    await user.click(within(list()).getByRole('button', { name: /延滞料の試算/u }));
    await user.click(within(reader()).getByRole('button', { name: 'この資料について AI に聞く' }));
    const panel = screen.getByRole('complementary', { name: 'AI に聞く' });
    expect(within(panel).getByRole('button', { name: 'この資料' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).getByText('資料「延滞料の試算」について')).toBeInTheDocument();
    expect(
      within(panel)
        .getAllByRole('article', { name: 'あなたの問い' })
        .map((a) => a.textContent),
    ).toEqual([expect.stringContaining('この表の出どころは？')]);
    expect(within(panel).queryByRole('button', { name: 'メモとして残す' })).toBeNull();
    const box = within(panel).getByRole('textbox', { name: 'AI に聞くこと' });
    await user.type(box, '8 日目の扱いは？');
    await user.click(within(panel).getByRole('button', { name: '聞く' }));
    expect(server.ops).toEqual([
      { op: 'ask_ai', thread: null, issue: I_LATE_FEE, material: A_FEE, text: '8 日目の扱いは？' },
    ]);
    // 全体の会話には、資料の問いを入れない
    await user.click(within(panel).getByRole('button', { name: '全体' }));
    expect(panel).not.toHaveTextContent('この表の出どころは？');
  });
});

describe('長い結論の畳み', () => {
  const LONG = [
    '予約の知らせは**メール**で送る。',
    '',
    '- 確保したとき',
    '- 取り置きの期限の前日',
    '- 期限が切れたとき',
    '',
    '| 場合 | 手段 |',
    '|--|--|',
    '| ふつう | メール |',
    '| 届かない | 窓口で伝える |',
    '',
    'まだ確かめること：迷惑メールに入らないか。',
  ].join('\n');

  function withLong(view: View): View {
    return {
      ...view,
      issues: view.issues.map((i) =>
        i.id === I_NOTICE && i.conclusion ? { ...i, conclusion: { ...i.conclusion, text: LONG } } : i,
      ),
    };
  }

  it('きょうのカードは最初の数行で畳み「続きを読む」で全部。論点の欄では畳まない', async () => {
    const user = userEvent.setup();
    const view = withLong(sampleView());
    const { store } = renderApp({ view, server: fakeServer(view) });
    const today = screen.getByRole('main', { name: 'きょう' });
    const card = within(today).getByRole('region', { name: '論点の結論' });
    expect(card.querySelector('.foldable')).toHaveAttribute('data-folded');
    await user.click(within(card).getByRole('button', { name: '続きを読む' }));
    expect(card.querySelector('.foldable')).not.toHaveAttribute('data-folded');
    expect(within(card).getByRole('button', { name: '畳む' })).toHaveAttribute('aria-expanded', 'true');

    act(() => store.getState().openIssue(I_NOTICE));
    const mid = screen.getByRole('region', { name: '論点' });
    const full = within(mid).getByRole('region', { name: '論点の結論' });
    expect(full.querySelector('.foldable')).toBeNull();
    expect(within(full).getByRole('table')).toHaveTextContent('窓口で伝える');
  });
});

describe('文の中の資料の ID', () => {
  it('AI の文の A-001 は資料の題に読み替え、押すと資料を開く', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const answer = view.asks[1];
    if (!answer) throw new Error('見本に答えが無い');
    const changed: View = {
      ...view,
      asks: [view.asks[0] ?? answer, { ...answer, text: `${A_FLOW} を見てください。` }],
    };
    const { store } = renderApp({ view: changed, server: fakeServer(changed) });
    act(() => store.getState().openAi('all'));
    const panel = screen.getByRole('complementary', { name: 'AI に聞く' });
    const link = within(panel).getByRole('link', { name: '資料「予約の知らせの流れ（打合せ資料）」' });
    await user.click(link);
    await waitFor(() => expect(store.getState().material).toBe(A_FLOW));
    expect(store.getState().page).toBe('materials');
  });
});
