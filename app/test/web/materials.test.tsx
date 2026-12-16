// @vitest-environment jsdom
// 資料：タブの一覧（題・元・論点・種類の印・人が直した印）・資料を書く・絞り込み（論点・文字）・読む画面（本文は Markdown。live は
// GET /api/material/:id、static は起動データ。種類の注記・もとにしたもの・添付されたメッセージ）・
// 直す（エディタとプレビュー → edit_material。詳しくは editor.test.tsx）・題と論点を直す・削除（元に戻す）・論点の欄の「資料」の節（← 論点）・
// AI に聞く欄の「この資料」・きょうのカードの長い結論の畳み・AI の文の中の ID（資料は読む画面、発言はスレッドのその発言、決定は根拠の発言へ）。
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { issueId, messageId, threadId } from '../../src/shared/ids';
import type { View } from '../../src/shared/model';
import { attachableMaterials } from '../../src/web/materials';
import {
  A_FEE,
  A_FLOW,
  A_SUMMARY,
  D_MAIL_OK,
  emptyView,
  I_LATE_FEE,
  I_NOTICE,
  issue,
  M_FEE_SAID,
  ME,
  material,
  message,
  S_QA,
  S_SLACK,
  SAMPLE_MATERIAL_TEXTS,
  sampleView,
  thread,
} from './sample';
import { answerAsk, fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const main = () => screen.getByRole('main', { name: '資料' });
const list = () => screen.getByRole('complementary', { name: '資料の一覧' });
const reader = () => screen.getByRole('region', { name: '資料を読む' });
/** 一覧に見せている資料の題 */
const cardTitles = () =>
  within(list())
    .getAllByRole('button')
    .flatMap((b) => b.querySelector('.mat-title')?.textContent ?? []);

async function openTab(view = sampleView()) {
  const user = userEvent.setup();
  const server = fakeServer(view);
  const rendered = renderApp({ view, server });
  await user.click(within(screen.getByRole('navigation', { name: '画面' })).getByRole('button', { name: '資料' }));
  return { user, server, ...rendered };
}

describe('資料のタブ', () => {
  it('一覧：新しく直した順に題・元・論点・人が直した印。削除したものは出さない', async () => {
    await openTab();
    expect(main()).toBeInTheDocument();
    expect(cardTitles()).toEqual(['予約の知らせの整理', '延滞料の試算', '予約の知らせの流れ（打合せ資料）']);
    const fee = within(list()).getByRole('button', { name: /延滞料の試算/u });
    expect(fee).toHaveTextContent('山田さんからメールで受け取った表');
    expect(fee).toHaveTextContent('延滞の扱い・予約の連絡手段');
    expect(fee).toHaveTextContent('人が直した');
    // 種類の印：写し・AI がまとめた
    expect(fee.querySelector('.kind-mark')).toHaveTextContent('写し');
    expect(
      within(list())
        .getByRole('button', { name: /予約の知らせの整理/u })
        .querySelector('.kind-mark'),
    ).toHaveTextContent('AI がまとめた');
    expect(list()).not.toHaveTextContent('古い画面案');
    expect(within(reader()).getByText('一覧から資料を選んでください。')).toBeInTheDocument();
  });

  it('点検の印：古いかもしれないまとめに「古いかも」（理由は title に。ID は題に読み替える）。読む画面の頭にも', async () => {
    const { user } = await openTab();
    const summary = within(list()).getByRole('button', { name: /予約の知らせの整理/u });
    const mark = within(summary).getByText('古いかも');
    expect(mark.getAttribute('title')).toBe(
      '論点 予約の連絡手段 で、この資料のあとに決定 「予約の確保の知らせはメールで送る。」 が確定した',
    );
    expect(within(list()).getByRole('button', { name: /延滞料の試算/u })).not.toHaveTextContent('古いかも');
    await user.click(summary);
    expect(within(reader()).getByText('古いかも')).toBeInTheDocument();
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
    // 論点と同じそろえ方：全角の英字・大文字でも合う（NFKC・小文字）
    await user.clear(within(list()).getByRole('searchbox', { name: '資料を探す' }));
    await user.type(within(list()).getByRole('searchbox', { name: '資料を探す' }), 'ＤＯＣＳ／打合せ');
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
    expect(reader()).toHaveTextContent('写しAI が元の資料を写したものです。決定の根拠にはしません');
    expect(within(reader()).queryByText('もとにしたもの')).toBeNull();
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

  it('削除 → 元に戻す（restore_material）', async () => {
    const { user, server } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /延滞料の試算/u }));
    await user.click(within(reader()).getByRole('button', { name: '資料の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await answerAsk(user, '資料を削除しますか？', '削除する');
    expect(server.ops).toEqual([{ op: 'delete_material', material: A_FEE, reason: null }]);
    const bar = screen.getByRole('status');
    expect(bar).toHaveTextContent('資料を削除しました');
    await user.click(within(bar).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'restore_material', material: A_FEE });
  });

  it('「…」の「題・論点を直す」：題と論点を選び直して update_material', async () => {
    const { user, server } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /延滞料の試算/u }));
    await user.click(within(reader()).getByRole('button', { name: '資料の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '題・論点を直す' }));
    const form = screen.getByRole('form', { name: '題・論点を直す' });
    const title = within(form).getByRole('textbox', { name: '題' });
    await user.clear(title);
    await user.type(title, '延滞料の試算（第 2 版）');
    await user.click(within(form).getByRole('checkbox', { name: '予約の連絡手段' }));
    await user.click(within(form).getByRole('button', { name: '直す' }));
    expect(server.ops).toEqual([
      { op: 'update_material', material: A_FEE, title: '延滞料の試算（第 2 版）', issues: [I_LATE_FEE] },
    ]);
  });

  it('「＋ 資料を書く」：題と論点を決め、エディタで本文を書いて保存すると add_material', async () => {
    const { user, server } = await openTab();
    await user.click(within(list()).getByRole('button', { name: '資料を書く' }));
    const form = screen.getByRole('form', { name: '資料を書く' });
    await user.type(within(form).getByRole('textbox', { name: '題' }), '打合せのメモ');
    await user.click(within(form).getByRole('checkbox', { name: '予約の連絡手段' }));
    await user.click(within(form).getByRole('button', { name: '本文を書く' }));
    const editor = within(reader()).getByRole('region', { name: '資料を書く' });
    expect(document.querySelector('.mats')).toHaveAttribute('data-editing');
    await user.type(within(editor).getByRole('textbox', { name: '本文（Markdown）' }), '# 打合せ');
    await user.click(within(editor).getByRole('button', { name: '保存' }));
    expect(server.ops).toEqual([{ op: 'add_material', title: '打合せのメモ', issues: [I_NOTICE], text: '# 打合せ' }]);
    expect(within(reader()).queryByRole('region', { name: '資料を書く' })).toBeNull();
  });

  it('見るだけの画面：本文は起動データ（materialTexts）から読み、直す・削除・書くは無い', async () => {
    const view = sampleView('static');
    const { store } = renderApp({ view, materialTexts: { [A_FEE]: '| 日数 | 金額 |\n|--|--|\n| 8 | 10 |' } });
    act(() => store.getState().openMaterial(A_FEE));
    expect(await within(reader()).findByRole('table')).toHaveTextContent('金額');
    expect(within(reader()).queryByRole('button', { name: '直す' })).toBeNull();
    expect(within(reader()).queryByRole('button', { name: '資料の操作' })).toBeNull();
    expect(within(list()).queryByRole('button', { name: '資料を書く' })).toBeNull();
  });
});

describe('AI がまとめた資料と添付', () => {
  it('ホストの写し：AI との会話だけをもとにしたまとめは「AI との会話 n 件（ホストには出さない）」と示す（押せない）', async () => {
    const base = sampleView();
    const view: View = {
      ...base,
      materials: base.materials.map((m) =>
        m.id === A_SUMMARY ? { ...m, basis: { messages: [], decisions: [], materials: [] }, conversationBasis: 2 } : m,
      ),
    };
    const { user } = await openTab(view);
    await user.click(within(list()).getByRole('button', { name: /予約の知らせの整理/u }));
    const fold = within(reader()).getByText('もとにしたもの');
    expect(fold.closest('summary')).toHaveTextContent('もとにしたもの 2');
    await user.click(fold);
    const basis = within(reader()).getByRole('list', { name: 'もとにしたもの' });
    expect(basis).toHaveTextContent('AI との会話2 件（ホストには出さない。手元の画面で見られます）');
    expect(within(basis).queryAllByRole('button')).toEqual([]);
  });

  it('まとめた資料：注記と「もとにしたもの」（発言は 論点 › スレッドと発言の頭 → その発言へ・決定は文と R 番号 → 論点へ・資料 → 読む画面）', async () => {
    const { user, store } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /予約の知らせの整理/u }));
    expect(reader()).toHaveTextContent(
      'AI がまとめたAI が案件の発言・決定・資料からまとめたものです。決定の根拠にはしません',
    );
    expect(reader()).toHaveTextContent('私に頼まれて AI がまとめた');
    // 本文の draw.io の図（chunk を読まない画面はソースのまま）
    expect(await within(reader()).findByRole('figure', { name: '図' })).toHaveAttribute('data-lang', 'drawio');
    await user.click(within(reader()).getByText('もとにしたもの'));
    const basis = within(reader()).getByRole('list', { name: 'もとにしたもの' });
    const rows = within(basis).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      '予約の連絡手段 › QA表 No.14佐藤：確保の知らせはメールで送ってください。',
      expect.stringContaining('予約の連絡手段 › Backlog LIB-12山田：SMS は今回は見送ります。'),
      '決定（R-001）・予約の連絡手段予約の確保の知らせはメールで送る。',
      '決定・予約の連絡手段SMS での知らせは次期に回す。',
      '資料予約の知らせの流れ（打合せ資料） 写し',
    ]);
    // 画面の文に ID を出さない（title にだけ）
    expect(basis.textContent).not.toMatch(/[MDASIP]-\d{3}/u);
    expect(rows[2]).toHaveAttribute('title', D_MAIL_OK);
    await user.click(rows[0] as HTMLElement);
    expect(store.getState().page).toBe('issues');
    expect(store.getState().thread).toBe(S_QA);
    expect(store.getState().focus).toBe(messageId(3));

    act(() => store.getState().openMaterial(A_SUMMARY));
    await user.click(within(reader()).getByText('もとにしたもの'));
    await user.click(
      within(within(reader()).getByRole('list', { name: 'もとにしたもの' })).getByRole('button', { name: /R-001/u }),
    );
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_NOTICE });

    act(() => store.getState().openMaterial(A_SUMMARY));
    await user.click(within(reader()).getByText('もとにしたもの'));
    await user.click(
      within(within(reader()).getByRole('list', { name: 'もとにしたもの' })).getByRole('button', { name: /^資料/u }),
    );
    expect(store.getState().material).toBe(A_FLOW);
  });

  it('添付されたメッセージ：押すとスレッドのその発言へ。「外す」で detach_material（元に戻せる）', async () => {
    const { user, server, store } = await openTab();
    await user.click(within(list()).getByRole('button', { name: /延滞料の試算/u }));
    const attached = within(reader()).getByRole('list', { name: '添付されたメッセージ' });
    expect(attached).toHaveTextContent('延滞の扱い › Slack #lib-dev鈴木：延滞料は今回は入れない方向で');
    await user.click(within(attached).getByRole('button', { name: 'このメッセージから外す' }));
    expect(server.ops).toEqual([{ op: 'detach_material', material: A_FEE, message: M_FEE_SAID }]);
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'attach_material', material: A_FEE, message: M_FEE_SAID });
    await user.click(within(attached).getByRole('button', { name: /延滞料は今回は入れない方向で/u }));
    expect(store.getState().thread).toBe(S_SLACK);
    expect(store.getState().focus).toBe(M_FEE_SAID);
    expect(document.querySelector(`[data-message="${M_FEE_SAID}"]`)).toHaveAttribute('data-focus');
  });
});

describe('論点の欄の「資料」', () => {
  it('その論点の資料。押すと資料のタブで読み、「← 論点」で戻る', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const { store } = renderApp({ view, server: fakeServer(view) });
    act(() => store.getState().openIssue(I_NOTICE));
    const part = screen.getByRole('region', { name: '資料' });
    const cards = within(part).getAllByRole('button');
    expect(cards.map((c) => c.querySelector('.mat-title')?.textContent)).toEqual([
      '予約の知らせの流れ（打合せ資料）',
      '延滞料の試算',
      '予約の知らせの整理',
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
      { op: 'ask_ai', thread: null, issue: I_LATE_FEE, material: A_FEE, message: null, text: '8 日目の扱いは？' },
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

describe('文の中の発言・決定の ID', () => {
  it('AI の文の M-… はスレッドを開いてその発言に、D-… は根拠の発言に送り、枠で示す', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const answer = view.asks[1];
    if (!answer) throw new Error('見本に答えが無い');
    const changed: View = {
      ...view,
      asks: [view.asks[0] ?? answer, { ...answer, text: `${M_FEE_SAID} と ${D_MAIL_OK} で話しています。` }],
    };
    const { store } = renderApp({ view: changed, server: fakeServer(changed) });
    act(() => store.getState().openAi('all'));
    const panel = () => screen.getByRole('complementary', { name: 'AI に聞く' });
    await user.click(within(panel()).getByRole('link', { name: /延滞料は今回は入れない方向で/u }));
    expect(store.getState().thread).toBe(S_SLACK);
    expect(store.getState().focus).toBe(M_FEE_SAID);
    expect(document.querySelector(`[data-message="${M_FEE_SAID}"]`)).toHaveAttribute('data-focus');

    act(() => store.getState().openAi('all'));
    await user.click(within(panel()).getByRole('link', { name: /予約の確保の知らせはメールで送る/u }));
    expect(store.getState().thread).toBe(S_QA);
    expect(store.getState().focus).toBe(messageId(3));
    expect(document.querySelector(`[data-message="${messageId(3)}"]`)).toHaveAttribute('data-focus');
  });
});

describe('添付できる資料（attachableMaterials）', () => {
  // 論点 1 のスレッドの発言 1 つと、資料 4 つ（論点 1 の資料 2 つ。1 つはもう添付済み）
  const I = issueId(1);
  const T = threadId(1);
  const said = message(1, T, I, 'said', '料金表を送ります');
  const v = emptyView({
    issues: [issue(1, '延滞の扱い', { threads: [T] })],
    threads: [thread(1, I, 'mail', 'メール', '延滞', [said])],
    materials: [
      material(1, '延滞料金表', [], { updated: '2026-12-01T00:00:00.000Z' }),
      material(2, '予約の流れ', [I], { updated: '2026-11-01T00:00:00.000Z' }),
      material(3, '旧システムの画面', [I], { updated: '2026-12-02T00:00:00.000Z', attached: [said.id] }),
      material(4, 'ＡＢＣ帳票', [], {
        updated: '2026-11-15T00:00:00.000Z',
        from: { path: 'docs/forms.xlsx', note: null },
      }),
    ],
  });
  const titles = (query: string) => attachableMaterials(v, said, query).map((m) => m.title);

  it('添付済みの資料は出さず、発言の論点の資料を先に、その中は新しく直した順', () => {
    expect(titles('')).toEqual(['予約の流れ', '延滞料金表', 'ＡＢＣ帳票']);
  });

  it('題と元で探し、全角・半角と大文字・小文字をそろえる（論点の題では探さない）', () => {
    expect(titles('abc')).toEqual(['ＡＢＣ帳票']);
    expect(titles('ｆｏｒｍｓ')).toEqual(['ＡＢＣ帳票']);
    expect(titles('延滞の扱い')).toEqual([]);
  });
});
