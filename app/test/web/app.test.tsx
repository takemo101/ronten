// @vitest-environment jsdom
// 画面の振る舞い（利用者に見えるもの）：いまのカード 1 枚と主ボタン 1 つ、送る 3 段（コピー → 送り済みにする → 元に戻す）と送る前の AI の注意、
// 論点のルーム（吹き出しの並びと向き・質問の札で絞る・吹き出しの中で決める・詳しく／直すのシート・入力欄の閉じた形と開いた形）、
// ダイアログは body の直下で × で閉じる、ベルから論点へ、色のメニュー、static は見るだけ、ポーリングで入力を壊さない。
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { View, ViewMessage } from '../../src/shared/model';
import { knowledgeMap } from '../../src/web/derive';
import { browserKnowledgeViewMemory, browserLayoutMemory, sideDefault } from '../../src/web/layout';
import { browserThemeMemory } from '../../src/web/theme';
import { letterIdOf } from '../support/ids';
import {
  fakeServer,
  installBrowserFakes,
  memoryFirstVisit,
  memoryResume,
  memorySeen,
  memoryTheme,
  renderApp,
  sampleView,
} from './support';

beforeEach(() => installBrowserFakes());

/** コピーした文（user-event の setup が用意したクリップボードから読む） */
const copied = () => navigator.clipboard.readText();

const nav = () => screen.getByRole('navigation', { name: '画面' });
const list = () => screen.getByRole('complementary', { name: '論点の一覧' });
const room = () => screen.getByRole('main', { name: '論点のルーム' });
const log = () => within(room()).getByRole('region', { name: 'やり取り' });
const composer = () => within(room()).getByRole('form', { name: 'やり取りに書く' });
const region = (name: string | RegExp) => screen.getByRole('region', { name });
const card = () => region('いまやること');
const bubbles = () =>
  within(log())
    .getAllByRole('listitem')
    .filter((li) => li.classList.contains('bubble'));
const rowIds = () =>
  within(list())
    .getAllByRole('button')
    .flatMap((b) => (b.dataset.row ? [b.dataset.row] : []));

async function openRoom(user: UserEvent, title: RegExp) {
  await user.click(within(nav()).getByRole('button', { name: '論点' }));
  await user.click(within(list()).getByRole('button', { name: title }));
}

/** 入力欄を開く（閉じた形は 1 行） */
async function openComposer(user: UserEvent) {
  await user.click(within(composer()).getByRole('button', { name: '相手の返事を書く・貼る…' }));
}

/** 生の server（op を記録する）と、その view で描いた画面 */
function live(view: View = sampleView('live')) {
  const server = fakeServer(view);
  const rendered = renderApp({ view: server.view, server });
  return { server, ...rendered };
}

type Question = Extract<ViewMessage, { kind: 'question' }>;

/** 見本の live の view で、ある論点のやり取りの質問を書き換える */
function editQuestions(issueId: string, edit: (m: Question) => Question): View {
  const view = sampleView('live');
  return {
    ...view,
    issues: view.issues.map((i) =>
      i.id === issueId ? { ...i, timeline: i.timeline.map((m) => (m.kind === 'question' ? edit(m) : m)) } : i,
    ),
  };
}

type LetterMessage = Extract<ViewMessage, { kind: 'letter' }>;

/** 見本の live の view で、ある論点の文（L-…）を書き換える */
function editLetter(issueId: string, edit: (m: LetterMessage) => LetterMessage): View {
  const view = sampleView('live');
  return {
    ...view,
    issues: view.issues.map((i) =>
      i.id === issueId ? { ...i, timeline: i.timeline.map((m) => (m.kind === 'letter' ? edit(m) : m)) } : i,
    ),
  };
}

/** 見本の live の view で、ある論点の質問を「送った（返事待ち）」にする（送った日は 11/26） */
function asked(issueId: string, items: readonly string[]): View {
  const view = sampleView('live');
  const at = '2026-11-26T01:00:00.000Z';
  return {
    ...view,
    issues: view.issues.map((i) =>
      i.id === issueId
        ? {
            ...i,
            items: i.items.map((it) => (items.includes(it.id) ? { ...it, status: 'asking', askedAt: at } : it)),
            timeline: i.timeline.map((m) =>
              m.kind === 'question' && items.includes(m.item)
                ? { ...m, state: 'sent', sentAt: at, itemStatus: 'asking' }
                : m,
            ),
          }
        : i,
    ),
  };
}

/** あなたの番の論点が無い view（いまのカードが「相手に出す質問」になる） */
function noTurn(): View {
  const view = sampleView('live');
  return { ...view, issues: view.issues.map((i) => (i.turn === 'you' ? { ...i, turn: 'ai' as const } : i)) };
}

/** 画面の主ボタン（ヘッダ・重ね表示を除く、開いている画面の中） */
const primaries = (scope: HTMLElement) => [...scope.querySelectorAll('.btn.primary')];

describe('いま', () => {
  it('カードは 1 枚・主ボタンは 1 つ。あなたの番の論点は「ルームで見る」でそのルームへ', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    expect(screen.getByText('あなたの番 2・返事待ち 2・AI の番 3')).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: 'いまやること' })).toHaveLength(1);
    expect(card()).toHaveTextContent('申請の承認経路');
    expect(card()).toHaveTextContent('結論の案を確かめる');
    const main = screen.getByRole('main');
    expect(primaries(main)).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: 'ルームで見る' }));
    expect(within(room()).getByRole('heading', { level: 2, name: '申請の承認経路' })).toBeInTheDocument();
  });

  it('あなたの番の論点に同じ確認先の案が何点かあれば、カードの中で選んで文を作ってもらう', async () => {
    const user = userEvent.setup();
    const view = editQuestions('I-002', (m) =>
      m.item === 'K-0004' ? { ...m, state: 'proposed', party: 'ベンダ', itemStatus: 'open' } : m,
    );
    const { server } = live({ ...view, issues: view.issues.map((i) => (i.id === 'I-001' ? { ...i, turn: 'ai' } : i)) });
    // 同じ確認先に、前に選んだ点で作った文（L-0001）がある：選ばなかった点は「残りの案」
    expect(card()).toHaveTextContent('ベンダへの残りの案（2 点）から、出すものを選ぶ');
    expect(primaries(card())).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: '選んだ 2 点で文を作ってもらう' }));
    expect(server.ops).toEqual([
      { op: 'choose_drafts', issue: 'I-002', party: 'ベンダ', chosen: ['K-0003', 'K-0004'] },
    ]);
  });

  it('あなたの番の論点に相手に出す文（案）があれば、カードの中で文を確かめる（ルームと同じ部品）', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const { server } = live({
      ...view,
      issues: view.issues.map((i) => (i.id === 'I-001' ? { ...i, turn: 'ai' } : i)),
    });
    expect(card()).toHaveTextContent('ベンダに出す文を確かめる');
    expect(card()).toHaveTextContent('経路検索の利用料は、どちらのご負担になりますか。');
    expect(primaries(card())).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: 'この文で OK' }));
    // カードで扱っている論点・相手は「ほかのやること」に重ねて出さない
    const others = screen.getByRole('region', { name: 'ほかのやること' });
    expect(others).not.toHaveTextContent('交通費の自動計算');
    expect(others).not.toHaveTextContent('ベンダ');
    expect(server.ops).toEqual([{ op: 'approve_letter', letter: 'L-0001' }]);
  });

  it('ほかのやることは 1 行ずつ：あなたの番のほかの論点・社内・ルール・カードに入らない相手に出す質問（副ボタン）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const others = region('ほかのやること');
    expect(within(others).getByRole('button', { name: /交通費の自動計算/ })).toHaveTextContent('質問の案を確かめる');
    expect(within(others).getByRole('button', { name: /社内で決めることがある/ })).toBeInTheDocument();
    expect(within(others).getByRole('button', { name: /ルールの案を確かめる/ })).toBeInTheDocument();
    const send = within(others).getByRole('listitem', { name: '発注元 への質問' });
    expect(primaries(send)).toHaveLength(0);
    await user.click(within(others).getByRole('button', { name: /交通費の自動計算/ }));
    expect(within(room()).getByRole('heading', { level: 2, name: '交通費の自動計算' })).toBeInTheDocument();
  });

  it('送る：はじめはコピーが主ボタン、写すと「送り済みにする」が主ボタン。送ると 5 秒「元に戻す」（質問ごとに戻す）', async () => {
    const user = userEvent.setup();
    const { server } = live(noTurn());
    expect(card()).toHaveTextContent('発注元に質問を 1 件送る');
    // 送る前の AI の注意が、カードの中に出る
    expect(within(card()).getByRole('complementary', { name: '送る前に（AI）' })).toHaveTextContent(
      '発注元では答えられないかもしれません',
    );
    const copy = within(card()).getByRole('button', { name: '発注元 への質問 をコピー' });
    const mark = within(card()).getByRole('button', { name: '発注元 への質問 を送り済みにする' });
    expect(copy).toHaveClass('primary');
    expect(mark).not.toHaveClass('primary');
    await user.click(copy);
    expect(await copied()).toBe(server.view.outbox[0]?.text);
    expect(mark).toHaveClass('primary');
    expect(within(card()).getByRole('button', { name: '発注元 への質問 をコピー' })).not.toHaveClass('primary');
    await user.click(mark);
    expect(server.ops).toEqual([{ op: 'mark_sent', party: '発注元' }]);
    const undo = screen.getByRole('status');
    expect(undo).toHaveTextContent('送り済みにしました');
    await user.click(within(undo).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'mark_sent', party: '発注元' },
      { op: 'unmark_sent_item', item: 'K-0008' },
    ]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('送る対象と「元に戻す」は view の outbox の ID だけ（保留の論点の OK 済みの質問は入れない。文も戻す）', async () => {
    const user = userEvent.setup();
    const view = noTurn();
    const out = view.outbox[0];
    if (!out) throw new Error('見本に outbox がありません');
    const { server } = live({
      ...view,
      // 保留の論点（I-007）にも、発注元への OK 済み・未決の質問がある（shared はこれを送らない）
      issues: view.issues.map((i) =>
        i.id === 'I-007'
          ? {
              ...i,
              timeline: i.timeline.map((m) =>
                m.kind === 'question' ? { ...m, state: 'approved', itemStatus: 'open' } : m,
              ),
            }
          : i,
      ),
      outbox: [{ ...out, letters: [letterIdOf('L-0009')] }],
    });
    expect(card()).not.toHaveTextContent('紙の原本');
    await user.click(within(card()).getByRole('button', { name: '発注元 への質問 を送り済みにする' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'mark_sent', party: '発注元' },
      { op: 'unmark_sent_item', item: 'K-0008' },
      { op: 'unmark_letter_sent', letter: 'L-0009' },
    ]);
  });

  it('返事待ちは相手ごとに 1 行（件数・遅れ）。押すと、いちばん古い質問のやり取りだけに絞ってルームを開く', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const entry = within(region('返事待ち')).getByRole('button', { name: 'サービサー の返事待ち 1 件' });
    expect(entry).toHaveTextContent('遅れ 1');
    await user.click(entry);
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の科目の対応表' })).toBeInTheDocument();
    expect(bubbles().map((b) => b.getAttribute('aria-label'))).toEqual(['こちらの質問 K-0007']);
    expect(log()).toHaveTextContent('のやり取りだけを表示中');
  });

  it('はじめには初めてのときだけ 1 行（使い方を開ける）。閉じると覚える', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const first = memoryFirstVisit(true);
    renderApp({ view, firstVisit: first, server: fakeServer(view) });
    const intro = region('はじめに');
    await user.click(within(intro).getByRole('button', { name: '使い方' }));
    expect(screen.getByRole('dialog', { name: '使い方' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '閉じる' }));
    await user.click(within(intro).getByRole('button', { name: 'はじめにを閉じる' }));
    expect(screen.queryByRole('region', { name: 'はじめに' })).toBeNull();
    expect(first.seen).toBe(true);
  });

  it('あらすじは「次：」の行を出さず、古いときは「（古い）」と付ける', () => {
    const view = sampleView('static');
    renderApp({
      view: { ...view, storyBehind: 3, story: view.story && { ...view.story, text: '前の流れ。\n次：あなたが送る' } },
    });
    const story = region('あらすじ');
    expect(story).toHaveTextContent('（古い）前の流れ。');
    expect(story).not.toHaveTextContent('次：あなたが送る');
    expect(story).toHaveTextContent('このあと 3 件の変化');
  });
});

describe('論点の一覧', () => {
  it('「あなたの番」→ 最近動いた順。最後のやり取りの短い文と、だれの番を文字で', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    expect(rowIds()).toEqual(['I-001', 'I-002', 'I-008', 'I-006', 'I-003', 'I-005', 'I-004', 'I-007']);
    const row = within(list()).getByRole('button', { name: /申請の承認経路/ });
    expect(row).toHaveTextContent('あなたの番');
    expect(row).toHaveTextContent('AI：承認経路の結論の案を出しました');
    expect(within(list()).getByRole('button', { name: /領収書の電子保存/ })).toHaveTextContent('やることなし');
    await user.type(within(list()).getByRole('searchbox', { name: '文字で探す' }), '経路検索');
    expect(rowIds()).toEqual(['I-002']);
  });

  it('だれの番の切り替え（件数つき）で絞り、条件の × で外す。ルームを開いて戻っても条件は残る', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    const tab = within(list()).getByRole('button', { name: /^AI\s*3$/ });
    await user.click(tab);
    expect(tab).toHaveAttribute('aria-pressed', 'true');
    expect(rowIds()).toEqual(['I-008', 'I-006', 'I-003']);
    await user.click(within(list()).getByRole('button', { name: /^出張の日当/ }));
    expect(rowIds()).toEqual(['I-008', 'I-006', 'I-003']);
    await user.click(within(list()).getByRole('button', { name: '条件「AI」を外す' }));
    expect(rowIds()).toHaveLength(8);
  });

  it('絞り込みの欄：段階・保留・タグで絞る（条件の数を印に出す）。「条件を外す」で全部外す', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(within(list()).getByRole('button', { name: '絞り込み' }));
    const panel = within(list()).getByRole('group', { name: '絞り込み' });
    await user.click(within(panel).getByRole('button', { name: '結論待ち' }));
    expect(rowIds()).toEqual(['I-001', 'I-008', 'I-007']);
    await user.click(within(panel).getByRole('button', { name: '保留を除く' }));
    expect(rowIds()).toEqual(['I-001', 'I-008']);
    await user.click(within(panel).getByRole('button', { name: 'タグ 交通費' }));
    expect(rowIds()).toEqual(['I-008']);
    expect(within(list()).getByRole('button', { name: '絞り込み（条件 3）' })).toBeInTheDocument();
    await user.click(within(list()).getByRole('button', { name: '条件を外す' }));
    expect(rowIds()).toHaveLength(8);
  });

  it('保留は段階・タグと同じ札：「保留を除く」「保留だけ」はどちらか 1 つ、もう一度押すと外れる（含めるの札は無い）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(within(list()).getByRole('button', { name: '絞り込み' }));
    const panel = within(list()).getByRole('group', { name: '絞り込み' });
    expect(within(panel).queryByRole('button', { name: /含める/ })).toBeNull();
    const only = within(panel).getByRole('button', { name: '保留だけ' });
    const without = within(panel).getByRole('button', { name: '保留を除く' });
    await user.click(only);
    expect(rowIds()).toEqual(['I-007']);
    await user.click(without);
    expect(only).toHaveAttribute('aria-pressed', 'false');
    expect(without).toHaveAttribute('aria-pressed', 'true');
    expect(rowIds()).not.toContain('I-007');
    expect(within(list()).getByRole('button', { name: '絞り込み（条件 1）' })).toBeInTheDocument();
    await user.click(without);
    expect(rowIds()).toHaveLength(8);
    expect(within(list()).getByRole('button', { name: '絞り込み' })).toBeInTheDocument();
  });

  it('一覧の幅は、つまみの ← → で 16px ずつ、Home/End で最小・最大（画面の半分）、ダブルクリックで既定。ブラウザに覚える', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    renderApp({ view: sampleView('static'), layoutMemory: browserLayoutMemory() });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    const handle = screen.getByRole('separator', { name: '一覧の幅' });
    const start = sideDefault();
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    expect(handle).toHaveAttribute('aria-valuenow', String(start));
    handle.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}');
    expect(handle).toHaveAttribute('aria-valuenow', String(start + 16));
    expect(localStorage.getItem('ronten:side-width')).toBe(String(start + 16));
    await user.keyboard('{Home}');
    expect(handle).toHaveAttribute('aria-valuenow', '200');
    await user.keyboard('{End}');
    expect(handle).toHaveAttribute('aria-valuenow', String(window.innerWidth / 2));
    await user.dblClick(handle);
    expect(handle).toHaveAttribute('aria-valuenow', String(start));
    expect(localStorage.getItem('ronten:side-width')).toBeNull();
  });

  it('一覧を畳むとルームが全幅、もう一度押すと戻る。畳んだことを覚えて、次もそのまま開く', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    const first = renderApp({ view: sampleView('static'), layoutMemory: browserLayoutMemory() });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(screen.getByRole('button', { name: '一覧を畳む' }));
    expect(list().closest('.split')).toHaveAttribute('data-side', 'hidden');
    expect(screen.queryByRole('separator', { name: '一覧の幅' })).toBeNull();
    expect(localStorage.getItem('ronten:side-hidden')).toBe('1');
    first.unmount();

    renderApp({ view: sampleView('static'), layoutMemory: browserLayoutMemory() });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    const open = screen.getByRole('button', { name: '一覧を出す' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(list().closest('.split')).not.toHaveAttribute('data-side');
    expect(localStorage.getItem('ronten:side-hidden')).toBe('0');
  });
});

describe('論点のルーム', () => {
  it('やり取りを時間順に、吹き出しの向き（こちら＝右・相手＝左・AI とあなた＝列の幅）で出す。AI のメッセージも混ぜる', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    expect(bubbles().map((b) => [b.getAttribute('aria-label'), b.dataset.side])).toEqual([
      ['決まったこと', 'ai'],
      ['こちらの質問 K-0001', 'us'],
      ['返事 A-0001', 'them'],
      ['こちらの質問 K-0002', 'us'],
      ['返事 A-0002', 'them'],
      ['メモ M-0001', 'me'],
      ['メモ M-0002', 'me'],
      ['メモ M-0003', 'ai'],
      ['結論の案', 'ai'],
      ['AI のメッセージ', 'ai'],
    ]);
    const reply = within(log()).getByRole('listitem', { name: '返事 A-0001' });
    expect(reply).toHaveTextContent('発注元');
    expect(reply).toHaveTextContent('Backlog QA-12〜13');
    expect(room()).toHaveTextContent('次：結論の案を確かめる');
  });

  it('質問の札（題だけ。ID は出さない）を押すと、その質問のやり取りだけに絞り、「全部に戻す」で戻る', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    const reply = within(log()).getByRole('listitem', { name: '返事 A-0001' });
    const tag = within(reply).getByTitle(/^K-0001：/);
    expect(tag.textContent).not.toContain('K-0001');
    await user.click(tag);
    expect(bubbles().map((b) => b.getAttribute('aria-label'))).toEqual(['こちらの質問 K-0001', '返事 A-0001']);
    await user.click(within(log()).getByRole('button', { name: '全部に戻す' }));
    expect(bubbles()).toHaveLength(10);
  });

  it('データの文字は、文字のまま（タグにしない）・改行を保つ', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    const memo = within(log()).getByText(/タグも文字のまま/);
    expect(memo.textContent).toBe('部長承認の件は、次の定例で念のため口頭でも確かめる。\n<b>タグも文字のまま</b>');
    expect(memo.querySelector('b')).toBeNull();
  });

  it('吹き出しの中で決める：質問の案は「この質問で OK」、結論の案は「確定する」', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    const draft = within(log()).getByRole('listitem', { name: 'こちらの質問 K-0003' });
    await user.click(within(draft).getByRole('button', { name: 'この質問で OK' }));
    await openRoom(user, /申請の承認経路/);
    const conclusion = within(log()).getByRole('listitem', { name: '結論の案' });
    await user.click(within(conclusion).getByRole('button', { name: '確定する' }));
    expect(server.ops).toEqual([
      { op: 'approve_draft', item: 'K-0003' },
      { op: 'approve_conclusion', issue: 'I-001' },
    ]);
  });

  it('未送の質問：送る前の AI の注意をボタンの上に。コピー（主）→ 送り済みにする（主）→ 元に戻す', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の科目の対応表/);
    const q = within(log()).getByRole('listitem', { name: 'こちらの質問 K-0008' });
    expect(q).toHaveTextContent('まだ送っていない');
    expect(within(q).getByRole('complementary', { name: '送る前に（AI）' })).toHaveTextContent(
      '確認先を社内にするか、文を直すか確かめてください',
    );
    const mark = within(q).getByRole('button', { name: 'K-0008 を送り済みにする' });
    expect(mark).not.toHaveClass('primary');
    await user.click(within(q).getByRole('button', { name: 'K-0008 をコピー' }));
    expect(await copied()).toBe('来年度に科目を増やす予定はありますか。（K-0008）');
    expect(mark).toHaveClass('primary');
    await user.click(mark);
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'mark_sent_item', item: 'K-0008' },
      { op: 'unmark_sent_item', item: 'K-0008' },
    ]);
    // 送ったあとで返事が遅れている質問は、もう一度コピーできる
    const sent = within(log()).getByRole('listitem', { name: 'こちらの質問 K-0007' });
    expect(sent).toHaveTextContent('✓ 送った');
    expect(sent).toHaveTextContent('返事が遅れています');
    await user.click(within(sent).getByRole('button', { name: 'K-0007 をもう一度コピー' }));
    expect(await copied()).toBe('今の会計の科目と、新しい科目の対応表をお持ちですか。（K-0007）');
  });

  it('聞く相手が決まっていない質問は、送る代わりに「だれに聞くか」を選ぶ', async () => {
    const user = userEvent.setup();
    const { server } = live(editQuestions('I-005', (m) => (m.item === 'K-0008' ? { ...m, party: null } : m)));
    await openRoom(user, /経費の科目の対応表/);
    const q = within(log()).getByRole('listitem', { name: 'こちらの質問 K-0008' });
    expect(within(q).queryByRole('button', { name: 'K-0008 を送り済みにする' })).toBeNull();
    await user.selectOptions(within(q).getByRole('combobox', { name: 'K-0008 をだれに聞くか' }), 'ベンダ');
    await user.click(within(q).getByRole('button', { name: '決める' }));
    expect(server.ops).toEqual([{ op: 'set_item_party', item: 'K-0008', party: 'ベンダ' }]);
  });

  it('同じ確認先の案が 2 点以上なら「質問の案（n 点）」1 つの吹き出し。外した点を除いて choose_drafts。全部外すと押せない', async () => {
    const user = userEvent.setup();
    const { server } = live(
      editQuestions('I-005', (m) =>
        m.item === 'K-0009' ? { ...m, state: 'proposed' } : m.item === 'K-0008' ? { ...m, state: 'proposed' } : m,
      ),
    );
    await openRoom(user, /経費の科目の対応表/);
    expect(within(log()).queryByRole('listitem', { name: 'こちらの質問 K-0008' })).toBeNull();
    const group = within(log()).getByRole('listitem', { name: '質問の案 発注元 2 点' });
    expect(group).toHaveTextContent('質問の案（2 点）');
    await user.click(within(group).getByRole('checkbox', { name: 'K-0009 を入れる' }));
    expect(group).toHaveTextContent('選ばなかった 1 点は、案のまま残ります');
    expect(group).not.toHaveTextContent('取り下げ');
    await user.click(within(group).getByRole('button', { name: '選んだ 1 点で文を作ってもらう' }));
    expect(server.ops).toEqual([{ op: 'choose_drafts', issue: 'I-005', party: '発注元', chosen: ['K-0008'] }]);
    await user.click(within(group).getByRole('checkbox', { name: 'K-0008 を入れる' }));
    expect(within(group).getByRole('button', { name: '選んだ 0 点で文を作ってもらう' })).toBeDisabled();
    expect(group).toHaveTextContent('1 つ以上選んでください');
  });

  it('確認先が違う案・1 点だけの案はまとめない（1 点ずつ「この質問で OK」）', async () => {
    const user = userEvent.setup();
    live(
      editQuestions('I-005', (m) =>
        m.item === 'K-0008'
          ? { ...m, state: 'proposed' }
          : m.item === 'K-0009'
            ? { ...m, state: 'proposed', party: 'ベンダ' }
            : m,
      ),
    );
    await openRoom(user, /経費の科目の対応表/);
    expect(within(log()).queryByRole('listitem', { name: /^質問の案/ })).toBeNull();
    for (const item of ['K-0008', 'K-0009']) {
      const q = within(log()).getByRole('listitem', { name: `こちらの質問 ${item}` });
      expect(within(q).getByRole('button', { name: 'この質問で OK' })).toBeInTheDocument();
    }
  });

  it('案（n 点）の「別案を頼む」は、選んでいる点だけを、どうしてほしいかと一緒に ask_redraft で送る', async () => {
    const user = userEvent.setup();
    const { server } = live(
      editQuestions('I-005', (m) => (m.item === 'K-0009' || m.item === 'K-0008' ? { ...m, state: 'proposed' } : m)),
    );
    await openRoom(user, /経費の科目の対応表/);
    const group = within(log()).getByRole('listitem', { name: '質問の案 発注元 2 点' });
    await user.click(within(group).getByRole('checkbox', { name: 'K-0009 を入れる' }));
    await user.click(within(group).getByRole('button', { name: '別案を頼む' }));
    const form = within(group).getByRole('form', { name: '別案を頼む' });
    expect(within(form).getByRole('button', { name: '頼む' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: /どうしてほしいか/ }), 'もっと短く');
    await user.click(within(form).getByRole('button', { name: '頼む' }));
    expect(server.ops).toEqual([{ op: 'ask_redraft', issue: 'I-005', items: ['K-0008'], note: 'もっと短く' }]);
  });

  it('相手に出す文（案）：本文は段落のまま、点の札つき。この文で OK・直す（edit_letter）・別案を頼む（note が空では送れない）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    const letter = () => within(log()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    expect(letter()).toHaveTextContent('お世話になっております。');
    expect(letter()).not.toHaveTextContent('1. ');
    expect(within(letter()).getByTitle(/^K-0016：/)).toHaveTextContent('○');
    await user.click(within(letter()).getByRole('button', { name: 'この文で OK' }));
    await user.click(within(letter()).getByRole('button', { name: '直す' }));
    const edit = within(letter()).getByRole('form', { name: 'L-0001 の文を直す' });
    await user.clear(within(edit).getByRole('textbox'));
    await user.type(within(edit).getByRole('textbox'), '利用料と定期区間について教えてください。');
    await user.click(within(edit).getByRole('button', { name: '直して OK' }));
    await user.click(within(letter()).getByRole('button', { name: '別案を頼む' }));
    const form = within(letter()).getByRole('form', { name: '別案を頼む' });
    expect(within(form).getByRole('button', { name: '頼む' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: /どうしてほしいか/ }), 'もっと短く');
    await user.click(within(form).getByRole('button', { name: '頼む' }));
    expect(server.ops).toEqual([
      { op: 'approve_letter', letter: 'L-0001' },
      { op: 'edit_letter', letter: 'L-0001', text: '利用料と定期区間について教えてください。' },
      { op: 'redraft_letter', letter: 'L-0001', note: 'もっと短く' },
    ]);
  });

  it('OK した文：コピーは本文そのもの → 送り済みにする（mark_letter_sent）→ 元に戻す（unmark_letter_sent）', async () => {
    const user = userEvent.setup();
    const { server } = live(editLetter('I-002', (m) => ({ ...m, state: 'approved' })));
    await openRoom(user, /交通費の自動計算/);
    const letter = within(log()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    expect(letter).toHaveTextContent('まだ送っていない');
    await user.click(within(letter).getByRole('button', { name: 'ベンダへの文 をコピー' }));
    expect(await copied()).toBe(
      'お世話になっております。交通費の自動計算について、2 点お伺いさせてください。\n経路検索の利用料は、どちらのご負担になりますか。また、定期区間の情報は、どの画面（またはファイル）から取り込めばよいでしょうか。',
    );
    await user.click(within(letter).getByRole('button', { name: 'ベンダへの文 を送り済みにする' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'mark_letter_sent', letter: 'L-0001' },
      { op: 'unmark_letter_sent', letter: 'L-0001' },
    ]);
  });

  it('文を書いてもらっている間：AI が止まっていれば「AI の番」と『続けて』、動いていれば「AI が文を書いています」', async () => {
    const user = userEvent.setup();
    const view = editLetter('I-002', (m) => ({ ...m, state: 'requested' }));
    const { unmount } = renderApp({ view });
    await openRoom(user, /交通費の自動計算/);
    expect(within(log()).getByRole('listitem', { name: '相手に出す文 L-0001' })).toHaveTextContent(
      'AI の番：2 点で文を書く（エージェントに『続けて』と言うと進みます）',
    );
    unmount();
    renderApp({ view: { ...view, ai: { live: true } } });
    await openRoom(user, /交通費の自動計算/);
    expect(within(log()).getByRole('listitem', { name: '相手に出す文 L-0001' })).toHaveTextContent(
      'AI が文を書いています（2 点）',
    );
  });

  it('別案を頼んだ文は「別案を頼みました：理由」と、AI の番（止まっているとき）', async () => {
    const user = userEvent.setup();
    renderApp({ view: editLetter('I-002', (m) => ({ ...m, state: 'rejected', reason: 'もっと短く' })) });
    await openRoom(user, /交通費の自動計算/);
    const letter = within(log()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    expect(letter).toHaveTextContent('別案を頼みました：もっと短く。AI の番：書き直す');
    expect(letter).not.toHaveTextContent('書き直し中');
  });

  it('送った文：「この文への返事を書く」で reply_letter。文への返事には、解決した点（✓）とまだの点（○）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /出張の日当/);
    const letter = within(log()).getByRole('listitem', { name: '相手に出す文 L-0002' });
    expect(letter).toHaveTextContent('✓ 送った');
    const reply = within(log()).getByRole('listitem', { name: '文への返事 T-0005' });
    expect(reply).toHaveTextContent('解決：✓ 日帰りの出張にも日当は付くか。');
    expect(reply).toHaveTextContent('まだ：○ 海外出張の日当は別の額か。');
    await user.click(within(letter).getByRole('button', { name: 'この文への返事を書く' }));
    // 下の入力欄が、この文への返事に決まって開く
    expect(composer()).toHaveTextContent('返事先：ベンダへの文（2 点）・11/25 に送った');
    expect(within(composer()).queryByRole('combobox', { name: '返事先' })).toBeNull();
    await user.type(within(composer()).getByRole('textbox', { name: '相手の返事' }), '海外は 1 日 5,000 円です。');
    await user.click(within(composer()).getByRole('button', { name: '返事を残す' }));
    expect(server.ops).toEqual([{ op: 'reply_letter', letter: 'L-0002', text: '海外は 1 日 5,000 円です。' }]);
  });

  it('AI がまだ読んでいない文への返事：AI が止まっていれば「AI の番：どの点の答えかを振り分ける」', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        issues: view.issues.map((i) => ({
          ...i,
          timeline: i.timeline.map((m) => (m.kind === 'letter_reply' ? { ...m, read: false, resolved: [] } : m)),
        })),
      },
    });
    await openRoom(user, /出張の日当/);
    const reply = within(log()).getByRole('listitem', { name: '文への返事 T-0005' });
    expect(reply).toHaveTextContent('AI の番：どの点の答えかを振り分ける（エージェントに『続けて』と言うと進みます）');
    expect(reply).not.toHaveTextContent('振り分け中');
    expect(reply).not.toHaveTextContent('解決：');
  });

  it('1 点の案：「聞かない」は取り下げ。「別案を頼む」は、どうしてほしいかが空では送れない', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    const q = () => within(log()).getByRole('listitem', { name: 'こちらの質問 K-0003' });
    await user.click(within(q()).getByRole('button', { name: '別案を頼む' }));
    const form = within(q()).getByRole('form', { name: '別案を頼む' });
    expect(within(form).getByRole('button', { name: '頼む' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: /どうしてほしいか/ }), '選択肢をつけて');
    await user.click(within(form).getByRole('button', { name: '頼む' }));
    await user.click(within(q()).getByRole('button', { name: '聞かない' }));
    expect(server.ops).toEqual([
      { op: 'ask_redraft', issue: 'I-002', items: ['K-0003'], note: '選択肢をつけて' },
      { op: 'set_item_status', item: 'K-0003', status: 'dropped' },
    ]);
  });

  it('「聞かない」で取り下げた案には、もう OK・直す・聞かないを出さず、「やっぱり聞く」で未決に戻せる', async () => {
    const user = userEvent.setup();
    const view = editQuestions('I-002', (m) => (m.item === 'K-0003' ? { ...m, itemStatus: 'dropped' } : m));
    const { server } = live(view);
    await openRoom(user, /交通費の自動計算/);
    const q = within(log()).getByRole('listitem', { name: 'こちらの質問 K-0003' });
    expect(q).toHaveTextContent('聞かないことにしました');
    for (const name of ['この質問で OK', '直す', '別案を頼む', '聞かない'])
      expect(within(q).queryByRole('button', { name })).toBeNull();
    await user.click(within(q).getByRole('button', { name: 'やっぱり聞く' }));
    expect(server.ops).toEqual([{ op: 'set_item_status', item: 'K-0003', status: 'open' }]);
  });

  it('別案を頼んだ案は、前の文を薄く出し「別案を頼みました：理由」と、AI の番', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /経費の科目の対応表/);
    expect(within(log()).getByRole('listitem', { name: 'こちらの質問 K-0009' })).toHaveTextContent(
      '別案を頼みました：聞き方が広すぎる。AI の番：書き直す',
    );
  });

  it('「結論の案を頼む」は、ほかに決めることがあれば副ボタン。案が出ている・頼んだあとは出さない', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /立替金の振込日/);
    const ask = within(room()).getByRole('button', { name: '結論の案を頼む' });
    expect(ask).not.toHaveClass('primary');
    await user.click(ask);
    expect(server.ops).toEqual([{ op: 'request_conclusion', issue: 'I-003' }]);

    await openRoom(user, /申請の承認経路/);
    expect(within(room()).queryByRole('button', { name: '結論の案を頼む' })).toBeNull();
    await openRoom(user, /出張の日当/);
    expect(within(room()).queryByRole('button', { name: '結論の案を頼む' })).toBeNull();
    expect(room()).toHaveTextContent('結論の案を頼みました');
    expect(within(log()).getByRole('listitem', { name: '結論の依頼' })).toBeInTheDocument();
  });

  it('吹き出しに相手に出す文（案・OK 済み）があるときは、頭の「結論の案を頼む」は副ボタン（主ボタンは 1 画面に 1 つ）', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    // 決めることは文の案だけ（ほかの質問・深掘り・結論は無い）
    live({
      ...view,
      issues: view.issues.map((i) =>
        i.id === 'I-002'
          ? {
              ...i,
              timeline: i.timeline.filter((m) => m.kind === 'letter'),
              items: i.items.filter((it) => it.letter !== null),
              counts: { ...i.counts, unexplored: 0 },
              conclusion: null,
              wantConclusion: null,
            }
          : i,
      ),
    });
    await openRoom(user, /交通費の自動計算/);
    expect(within(room()).getByRole('button', { name: '結論の案を頼む' })).not.toHaveClass('primary');
    expect(primaries(room())).toHaveLength(1);
    expect(within(log()).getByRole('button', { name: 'この文で OK' })).toHaveClass('primary');
  });

  it('確定した結論は「あなたが確定」と出す（案だけ AI）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /領収書の電子保存/);
    expect(within(log()).getByRole('listitem', { name: '結論（確定）' })).toHaveTextContent('あなたが確定');
  });

  it('詳しく：右のシートに 概要・経緯・根拠・関係 のタブ（やり取りの欄には置かない）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    expect(within(log()).queryByText(/^経緯/)).toBeNull();
    await user.click(within(room()).getByRole('button', { name: '詳しく' }));
    const sheet = screen.getByRole('dialog', { name: '申請の承認経路' });
    expect(within(sheet).getByRole('tab', { name: '概要' })).toHaveAttribute('aria-selected', 'true');
    expect(within(sheet).getByRole('tabpanel')).toHaveTextContent('結論の案が出ています');
    expect(within(sheet).queryByRole('tab', { name: '直す' })).toBeNull();
    await user.click(within(sheet).getByRole('tab', { name: /^経緯/ }));
    expect(within(sheet).getByRole('tab', { name: /^経緯/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(sheet).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('直す：シートの「直す」で、題・期限を 1 つの保存で送る。質問は 1 行ずつ、開いて状態を直す。保留', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    expect(within(room()).queryByRole('combobox', { name: 'K-0003 の状態' })).toBeNull();
    // 題の横の「直す」（吹き出しの中の質問の「直す」より先に並ぶ）
    await user.click(within(room()).getAllByRole('button', { name: '直す' })[0] as HTMLElement);
    const sheet = screen.getByRole('dialog', { name: '交通費の自動計算' });
    expect(within(sheet).getByRole('tab', { name: '直す' })).toHaveAttribute('aria-selected', 'true');
    const form = within(sheet).getByRole('form', { name: '題・タグ・期限' });
    const save = within(form).getByRole('button', { name: '保存' });
    expect(save).toBeDisabled();
    await user.clear(within(form).getByRole('textbox', { name: '題' }));
    await user.type(within(form).getByRole('textbox', { name: '題' }), '交通費の計算');
    await user.type(within(form).getByRole('textbox', { name: /^期限/ }), '12月上旬');
    await user.click(save);
    await user.click(within(sheet).getByText(/^経路検索の結果/));
    await user.selectOptions(within(sheet).getByRole('combobox', { name: 'K-0003 の状態' }), 'dropped');
    await user.click(within(sheet).getByRole('button', { name: '保留にする' }));
    expect(server.ops).toEqual([
      { op: 'rename_issue', issue: 'I-002', title: '交通費の計算' },
      { op: 'set_due', issue: 'I-002', due: '12月上旬' },
      { op: 'set_item_status', item: 'K-0003', status: 'dropped' },
      { op: 'park', issue: 'I-002', parked: true },
    ]);
  });
});

describe('ルームの入力欄', () => {
  it('返事先が 1 つ（返事待ちの送った文）なら、それに決める：題・確認先・送った日。文への返事は reply_letter', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /出張の日当/);
    await openComposer(user);
    expect(composer()).toHaveTextContent('返事先：ベンダへの文（2 点）・11/25 に送った');
    await user.type(within(composer()).getByRole('textbox', { name: '相手の返事' }), '海外は別の額です。');
    await user.click(within(composer()).getByRole('button', { name: '返事を残す' }));
    expect(server.ops).toEqual([{ op: 'reply_letter', letter: 'L-0002', text: '海外は別の額です。' }]);
  });

  it('閉じた形は 1 行。押すと開いて書く欄へ。返す質問が 1 つなら選ばせずに、その質問の返事を残す', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の科目の対応表/);
    expect(within(composer()).queryByRole('textbox')).toBeNull();
    await openComposer(user);
    const text = within(composer()).getByRole('textbox', { name: '相手の返事' });
    expect(text).toHaveFocus();
    expect(within(composer()).queryByRole('combobox', { name: '返事先' })).toBeNull();
    expect(composer()).toHaveTextContent('返事先：科目の対応表はありますか。（サービサー）・11/20 に送った');
    const submit = within(composer()).getByRole('button', { name: '返事を残す' });
    expect(submit).toBeDisabled();
    expect(composer()).toHaveTextContent('書くと押せます');
    await user.type(text, '対応表はあります。');
    await user.click(submit);
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0007', text: '対応表はあります。' }]);
    expect(within(composer()).getByRole('textbox', { name: '相手の返事' })).toHaveValue('');
  });

  it('相手の返事：返事先が 2 つ以上なら自動で選ばない。「どれへの返事？」を選ぶまで送れない（返事済みは出さない）', async () => {
    const user = userEvent.setup();
    const { server } = live(asked('I-002', ['K-0003', 'K-0005']));
    await openRoom(user, /交通費の自動計算/);
    await openComposer(user);
    const pick = within(composer()).getByRole('combobox', { name: '返事先' });
    expect(pick).toHaveValue('');
    expect(
      within(pick)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'どれへの返事？',
      '経路検索の結果は、どの画面から取り込みますか。（ベンダ）・11/26 に送った',
      '定期券の区間は差し引きますか。（相手）・11/26 に送った',
    ]);
    await user.type(within(composer()).getByRole('textbox', { name: '相手の返事' }), '定期区間は引きます。');
    expect(within(composer()).getByRole('button', { name: '返事を残す' })).toBeDisabled();
    expect(composer()).toHaveTextContent('どれへの返事かを選ぶと押せます');
    await user.selectOptions(pick, 'K-0005');
    await user.click(within(composer()).getByRole('button', { name: '返事を残す' }));
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0005', text: '定期区間は引きます。' }]);
  });

  it('相手の返事：質問の札で絞っているときは、その質問を返事先に選んでおく', async () => {
    const user = userEvent.setup();
    const { store } = live(asked('I-002', ['K-0003', 'K-0005']));
    act(() => store.getState().openIssue('I-002', 'K-0005'));
    await openComposer(user);
    expect(within(composer()).getByRole('combobox', { name: '返事先' })).toHaveValue('K-0005');
  });

  it('吹き出しの「返事を書く」から開くと、その質問に決まる（「変える」で選び直せる）', async () => {
    const user = userEvent.setup();
    const { server } = live(asked('I-002', ['K-0003', 'K-0005']));
    await openRoom(user, /交通費の自動計算/);
    const q = within(log()).getByRole('listitem', { name: 'こちらの質問 K-0003' });
    await user.click(within(q).getByRole('button', { name: 'K-0003 への返事を書く' }));
    expect(within(composer()).queryByRole('combobox', { name: '返事先' })).toBeNull();
    expect(composer()).toHaveTextContent(
      '返事先：経路検索の結果は、どの画面から取り込みますか。（ベンダ）・11/26 に送った',
    );
    await user.type(within(composer()).getByRole('textbox', { name: '相手の返事' }), '一覧の画面からです。');
    await user.click(within(composer()).getByRole('button', { name: '返事を残す' }));
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0003', text: '一覧の画面からです。' }]);
    await user.click(within(q).getByRole('button', { name: 'K-0003 への返事を書く' }));
    await user.click(within(composer()).getByRole('button', { name: '変える' }));
    expect(within(composer()).getByRole('combobox', { name: '返事先' })).toHaveValue('K-0003');
  });

  it('書きかけは論点ごとに残る（別の論点へ移っても、開き直しても）。送ったら消える', async () => {
    const user = userEvent.setup();
    const memory = memoryResume();
    const server = fakeServer(sampleView('live'));
    const first = renderApp({ view: server.view, server, resume: memory });
    await openRoom(user, /経費の科目の対応表/);
    await openComposer(user);
    await user.type(within(composer()).getByRole('textbox', { name: '相手の返事' }), '対応表は来週');
    await user.click(within(list()).getByRole('button', { name: /出張の日当/ }));
    expect(within(composer()).getByRole('button', { name: '相手の返事を書く・貼る…' })).toBeInTheDocument();
    await user.click(within(list()).getByRole('button', { name: /経費の科目の対応表/ }));
    expect(within(composer()).getByRole('button', { name: '書きかけ：対応表は来週' })).toBeInTheDocument();
    // 開き直す（同じブラウザ）：開いていたルームと書きかけが戻る
    first.unmount();
    renderApp({ view: server.view, server, resume: memory });
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の科目の対応表' })).toBeInTheDocument();
    await user.click(within(composer()).getByRole('button', { name: '書きかけ：対応表は来週' }));
    await user.click(within(composer()).getByRole('button', { name: '返事を残す' }));
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0007', text: '対応表は来週' }]);
    expect(memory.drafts.has('I-005')).toBe(false);
  });

  it('追加で聞く：追加先を選べば、その質問への追加。新しい質問なら確認先（複数なら、あとで決めるが既定）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    await openComposer(user);
    await user.click(within(composer()).getByRole('button', { name: '追加で聞く' }));
    const text = () => within(composer()).getByRole('textbox', { name: '追加で聞くこと' });
    expect(within(composer()).getByRole('combobox', { name: '確認先' })).toHaveValue('');
    await user.selectOptions(within(composer()).getByRole('combobox', { name: '追加先' }), 'K-0003');
    expect(within(composer()).queryByRole('combobox', { name: '確認先' })).toBeNull();
    await user.type(text(), '取り込みは自動ですか。');
    await user.click(within(composer()).getByRole('button', { name: '質問をためる' }));
    await user.selectOptions(within(composer()).getByRole('combobox', { name: '確認先' }), 'ベンダ');
    await user.type(text(), '料金はかかりますか。');
    await user.click(within(composer()).getByRole('button', { name: '質問をためる' }));
    expect(server.ops).toEqual([
      { op: 'ask_followup', issue: 'I-002', text: '取り込みは自動ですか。', item: 'K-0003' },
      { op: 'ask_followup', issue: 'I-002', text: '料金はかかりますか。', party: 'ベンダ' },
    ]);
  });

  it('追加で聞く：社内を除いた確認先が 1 つなら、それが既定', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    // 確認先を 発注元 と 社内 だけにする（使われている確認先も候補になるので、質問の相手もそろえる）
    const one = (party: string | null) => (party === null || party === view.internalParty ? party : '発注元');
    live({
      ...view,
      parties: ['発注元'],
      issues: view.issues.map((i) => ({ ...i, items: i.items.map((it) => ({ ...it, party: one(it.party) })) })),
      unassigned: view.unassigned.map((it) => ({ ...it, party: one(it.party) })),
    });
    await openRoom(user, /経費の上限額/);
    await openComposer(user);
    await user.click(within(composer()).getByRole('button', { name: '追加で聞く' }));
    expect(within(composer()).getByRole('combobox', { name: '確認先' })).toHaveValue('発注元');
  });

  it('「…」から AI に聞く・メモ。送るボタンは書き方ごとの文字。Cmd/Ctrl+Enter で送り、Enter だけは改行', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の上限額/);
    await user.click(within(composer()).getByRole('button', { name: 'ほかの書き方' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'AI に聞く' }));
    const ask = within(composer()).getByRole('textbox', { name: 'AI に聞くこと' });
    expect(within(composer()).getByRole('button', { name: 'AI に聞く' })).toHaveAttribute('type', 'submit');
    await user.type(ask, '規程の改定日は？{Enter}いつ？');
    expect(ask).toHaveValue('規程の改定日は？\nいつ？');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(within(composer()).getByRole('button', { name: 'ほかの書き方' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'メモ' }));
    expect(within(composer()).getByRole('button', { name: 'メモする' })).toBeInTheDocument();
    await user.type(within(composer()).getByRole('textbox', { name: 'メモ' }), '次の定例で聞く');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(server.ops).toEqual([
      { op: 'memo', issue: 'I-006', text: '規程の改定日は？\nいつ？', ask: true },
      { op: 'memo', issue: 'I-006', text: '次の定例で聞く', ask: false },
    ]);
    expect(within(log()).getByRole('listitem', { name: 'メモ M-0004' })).toHaveTextContent('答え待ち');
  });

  it('社内で決める質問は「社内で決めた答え」として書く（未分類の質問の画面でも）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await user.click(within(region('ほかのやること')).getByRole('button', { name: /社内で決めることがある/ }));
    const item = within(room()).getByRole('listitem', { name: '質問 K-0015' });
    await user.type(within(item).getByRole('textbox', { name: '社内で決めた答え' }), '要らない。PC だけ。');
    await user.click(within(item).getByRole('button', { name: '答えを残す' }));
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0015', text: '要らない。PC だけ。' }]);
  });
});

describe('ベル・ダイアログ', () => {
  it('ダイアログは body の直下（ヘッダの中ではない）に出し、× で閉じる', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(screen.getByRole('button', { name: '使い方' }));
    const dialog = screen.getByRole('dialog', { name: '使い方' });
    expect(dialog.closest('.hd')).toBeNull();
    expect(dialog.parentElement).toBe(document.body);
    await user.click(within(dialog).getByRole('button', { name: '『続けて』をコピー' }));
    expect(await copied()).toBe('続けて');
    await user.click(within(dialog).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('対象の論点があれば「ルームで見る」でそのルームへ。開くとダイアログを閉じ、未読を既読にする', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await user.click(screen.getByRole('button', { name: 'AI のメッセージ（未読 2 件）' }));
    expect(server.ops).toEqual([{ op: 'read_messages' }]);
    await user.click(
      within(screen.getByRole('dialog')).getAllByRole('button', { name: 'ルームで見る' })[0] as HTMLElement,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(room()).getByRole('heading', { level: 2, name: '申請の承認経路' })).toBeInTheDocument();
  });

  it('本文の質問の ID（K-…）は、題に読み替えて、その質問のある論点を、その質問に絞って開く', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(screen.getByRole('button', { name: 'AI のメッセージ（未読 2 件）' }));
    const link = within(screen.getByRole('dialog')).getByRole('button', { name: 'K-0006 を開く' });
    expect(link).toHaveTextContent('「');
    await user.click(link);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(room()).getByRole('heading', { level: 2, name: '立替金の振込日' })).toBeInTheDocument();
    expect(log()).toHaveTextContent('のやり取りだけを表示中');
  });

  it('最近の変化は、いまではなくベルの中に（新しいものに印）', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    renderApp({ view, seen: memorySeen(view.project, 5), server: fakeServer(view) });
    expect(screen.queryByRole('region', { name: '最近の変化' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'AI のメッセージ（未読 2 件）' }));
    const recent = within(screen.getByRole('dialog')).getByRole('region', { name: '最近の変化' });
    expect(within(within(recent).getByRole('listitem', { name: '往復 7' })).getByText('新しい')).toBeInTheDocument();
  });
});

describe('色のモード', () => {
  it('半月のボタンで 3 つの選択肢（今のものに ✓）。選ぶとブラウザに覚える（OS に合わせるは OS の設定に従う）', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    renderApp({ view: sampleView('static'), themeMemory: browserThemeMemory() });
    const header = screen.getAllByRole('banner')[0] as HTMLElement;
    const pick = async (name: string) => {
      await user.click(within(header).getByRole('button', { name: '色のモード' }));
      await user.click(within(header).getByRole('menuitemradio', { name }));
    };
    expect(document.documentElement.dataset.theme).toBe('light');
    await user.click(within(header).getByRole('button', { name: '色のモード' }));
    expect(within(header).getByRole('menuitemradio', { name: 'OS に合わせる' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.keyboard('{Escape}');
    await pick('ダーク');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('ronten:theme')).toBe('dark');
    await pick('ライト');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('ronten:theme')).toBe('light');
    await pick('OS に合わせる');
    expect(localStorage.getItem('ronten:theme')).toBe('system');
  });

  it('覚えたモードで開く', () => {
    renderApp({ view: sampleView('static'), themeMemory: memoryTheme('dark') });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('長いやり取り', () => {
  it('何百文字の質問・返事も、切らずに全文を出す', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /立替金の振込日/);
    const item = sampleView().issues.find((i) => i.id === 'I-003')?.items[0];
    const question = item?.draft?.text ?? '';
    const reply = item?.answers[0]?.text ?? '';
    expect(question.length).toBeGreaterThan(200);
    expect(reply.length).toBeGreaterThan(200);
    expect(within(log()).getByRole('listitem', { name: 'こちらの質問 K-0006' })).toHaveTextContent(question);
    expect(within(log()).getByRole('listitem', { name: '返事 A-0004' })).toHaveTextContent(reply);
  });
});

describe('AI の状態（ヘッダの印 1 か所）', () => {
  // ベル（AI のメッセージ）と見分ける：状態の全文で始まるボタン
  const aiMark = () =>
    within(screen.getAllByRole('banner')[0] as HTMLElement).getByRole('button', { name: /^(AI (は|が)|決めたこと)/ });

  it('AI が待っていなければ「AI 未接続」と件数。押すと重ね表示に、伝えることの件数・中身・『続けて』のコピー', async () => {
    const user = userEvent.setup();
    live({ ...sampleView('live'), ai: { live: false } });
    expect(aiMark()).toHaveTextContent('AI 未接続');
    expect(aiMark()).toHaveAccessibleName('AI は画面を待っていません（AI に伝えること 2 件）');
    expect(screen.queryByRole('region', { name: 'AI の状態' })).toBeNull();
    await user.click(aiMark());
    const pop = region('AI の状態');
    expect(pop).toHaveTextContent('AI に伝えることが 2 件あります。エージェントに『続けて』と言ってください。');
    expect(within(pop).getByText('K-0005 の確認先を「ベンダ」にした')).toBeInTheDocument();
    expect(pop).toHaveTextContent('画面で続けよう');
    await user.click(within(pop).getByRole('button', { name: '『続けて』をコピー' }));
    expect(await copied()).toBe('続けて');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'AI の状態' })).toBeNull();
  });

  it('届けている・考え中・待機中を、同じ印の中で切り替える（ページの要素は増えない）。変化は読み上げる', async () => {
    const { server, store } = live({ ...sampleView('live'), ai: { live: true } });
    const shell = document.querySelector('.shell') as HTMLElement;
    const parts = shell.children.length;
    expect(aiMark()).toHaveTextContent('考え中');
    expect(aiMark()).toHaveAccessibleName('決めたことを AI に届けています');

    server.view = { ...server.view, ai: { live: false }, inbox: { count: 0, changes: [] } };
    await act(() => store.getState().refresh());
    expect(aiMark()).toHaveTextContent('考え中');
    expect(aiMark()).toHaveAccessibleName('AI が考えています');
    expect(shell.children.length).toBe(parts);

    const answered = { n: 8, by: 'ai' as const, at: '2026-12-01T10:00:00.000Z', message: null, changes: ['案'] };
    server.view = { ...server.view, ai: { live: true }, recent: [answered, ...server.view.recent] };
    await act(() => store.getState().refresh());
    expect(aiMark()).toHaveTextContent('AI 待機中');
    expect(shell.children.length).toBe(parts);
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('AI は画面を待っています');
  });

  it('失敗した op は、画面の下に短く出す', async () => {
    const user = userEvent.setup();
    const { server } = live();
    server.failNext = 'I-001 は見つかりません';
    await openRoom(user, /申請の承認経路/);
    await user.click(within(log()).getByRole('button', { name: '確定する' }));
    expect(screen.getByRole('alert')).toHaveTextContent('I-001 は見つかりません');
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('決まったこと', () => {
  it('結論の文を一覧に出し、確定した結論のあるタグ（件数つき）で絞る。題を押すと論点を開く', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
    const entries = () => within(screen.getByRole('list', { name: '決まったことの一覧' })).getAllByRole('listitem');
    expect(entries()).toHaveLength(2);
    expect(screen.getByText('領収書は電子で保存し、紙の原本は 1 か月で破棄する。')).toBeInTheDocument();
    const tag = screen.getByRole('button', { name: 'タグ 法令:電子帳簿保存法' });
    expect(tag).toHaveTextContent('1');
    // 確定した結論の無いタグは出さない（押しても行き止まりになるので）
    for (const t of screen.getAllByRole('button', { name: /^タグ / })) expect(t.textContent).toMatch(/\d$/u);
    await user.click(tag);
    expect(entries()).toHaveLength(1);
    await user.click(within(entries()[0] as HTMLElement).getByRole('button', { name: /領収書の電子保存/ }));
    expect(within(room()).getByRole('heading', { level: 2, name: '領収書の電子保存' })).toBeInTheDocument();
  });

  const mapView = async (user: UserEvent) => {
    await user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
    await user.click(within(screen.getByRole('group', { name: '見せ方' })).getByRole('button', { name: '図' }));
    return screen.getByRole('group', { name: /^つながりの図/ });
  };

  it('「一覧｜図」で切り替える（線が少なくても図を出す）。選んだ方をブラウザに覚える', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
    const views = screen.getByRole('group', { name: '見せ方' });
    expect(within(views).getByRole('button', { name: '一覧' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(views).getByRole('button', { name: '図' }));
    expect(screen.queryByRole('list', { name: '決まったことの一覧' })).toBeNull();
    expect(screen.getByRole('group', { name: /^つながりの図：論点 8・タグ 7/ })).toBeInTheDocument();
    expect(store.getState().knowledgeView).toBe('map');
    await user.click(within(views).getByRole('button', { name: '一覧' }));
    expect(screen.getByRole('list', { name: '決まったことの一覧' })).toBeInTheDocument();

    window.localStorage.clear();
    const memory = browserKnowledgeViewMemory();
    memory.remember('map');
    expect(browserKnowledgeViewMemory().recall()).toBe('map');
    window.localStorage.clear();
    expect(memory.recall()).toBe('list');
  });

  it('図の点は ID の順に、段階つきの名前で並ぶ。「確定だけ」で確定していない論点（とそのタグ）が消える', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const map = await mapView(user);
    const names = () =>
      within(map)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'));
    expect(names().slice(0, 3)).toEqual([
      'I-001 申請の承認経路（結論待ち）',
      'I-002 交通費の自動計算（深掘り中）',
      'I-003 立替金の振込日（深掘り中）',
    ]);
    expect(names()).toContain('I-007 紙の領収書の原本保管（結論待ち・保留）');
    expect(names()).toContain('タグ 交通費 の論点を見る（2）');
    await user.click(screen.getByRole('button', { name: '確定だけ' }));
    expect(names()).toEqual([
      'I-004 領収書の電子保存（確定）',
      'I-006 経費の上限額（見直し）',
      'タグ 業務:保存 の論点を見る（1）',
      'タグ 金額 の論点を見る（1）',
      'タグ 法令:電子帳簿保存法 の論点を見る（1）',
    ]);
  });

  it('論点の点を押す（Enter でも）と、ダイアログに中身（後ろの点は明るいまま）。閉じるとフォーカスは点へ。「ルームを開く」でルーム、戻るで図へ', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const map = await mapView(user);
    expect(screen.queryByRole('dialog')).toBeNull();
    const upper = within(map).getByRole('button', { name: 'I-006 経費の上限額（見直し）' });
    upper.focus();
    await user.keyboard('{Enter}');
    const detail = () => screen.getByRole('dialog', { name: '経費の上限額' });
    expect(detail()).toHaveTextContent('1 回の申請の上限は 3 万円とする。');
    expect(upper).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(detail()).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(upper).toHaveFocus();

    await user.click(within(map).getByRole('button', { name: 'I-004 領収書の電子保存（確定）' }));
    const saved = screen.getByRole('dialog', { name: '領収書の電子保存' });
    expect(saved).toHaveTextContent('領収書は電子で保存し、紙の原本は 1 か月で破棄する。');
    expect(within(saved).getByText('法令:電子帳簿保存法')).toBeInTheDocument();
    await user.click(within(saved).getByRole('button', { name: 'ルームを開く' }));
    expect(within(room()).getByRole('heading', { level: 2, name: '領収書の電子保存' })).toBeInTheDocument();
    act(() => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(screen.getByRole('group', { name: /^つながりの図/ })).toBeInTheDocument();
  });

  it('タグの点を押すと、その札で絞った論点の一覧へ', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const map = await mapView(user);
    await user.click(within(map).getByRole('button', { name: 'タグ 交通費 の論点を見る（2）' }));
    expect(rowIds()).toEqual(['I-002', 'I-008']);
    expect(within(list()).getByRole('button', { name: '条件「交通費」を外す' })).toBeInTheDocument();
  });

  it('knowledgeMap：view の関連（派生も）を向きつきの線に、タグを論点への線にする。同じ線は 1 本', () => {
    const { nodes, edges } = knowledgeMap(sampleView('static'), false);
    const all = edges.map((e) => `${nodes[e.from]?.id}>${nodes[e.to]?.id}:${e.type}`);
    expect(all.filter((e) => !e.startsWith('tag:'))).toEqual([
      'I-001>I-006:relates',
      'I-001>I-004:premise',
      'I-002>I-008:derived',
      'I-006>I-002:conflicts',
      'I-004>I-007:supersedes',
    ]);
    expect(all).toEqual(expect.arrayContaining(['tag:交通費>I-002:tag', 'tag:交通費>I-008:tag']));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('static（見るだけ）と、なくした入口', () => {
  it('static は、決める・直す・書く部品を出さない', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    expect(screen.getByText(/見るだけ（2026\/12\/0\d \d\d:\d\d）/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /送り済みにする/ })).toBeNull();
    await openRoom(user, /交通費の自動計算/);
    for (const name of ['この質問で OK', '直す', '結論の案を頼む', '返事を残す']) {
      expect(within(room()).queryByRole('button', { name })).toBeNull();
    }
    expect(within(room()).queryByRole('form', { name: 'やり取りに書く' })).toBeNull();
    expect(within(room()).queryByRole('textbox')).toBeNull();
  });

  it('画面は 3 つ（いま・論点・決まったこと）。取り込みのフォーム・「AI に送る」は無い', async () => {
    const user = userEvent.setup();
    live();
    expect(
      within(nav())
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['いま', '論点', '決まったこと']);
    const gone = /AI に送る|取り込む|回答を貼る/;
    expect(screen.queryByRole('button', { name: gone })).toBeNull();
    await openRoom(user, /申請の承認経路/);
    expect(screen.queryByRole('button', { name: gone })).toBeNull();
  });
});

describe('ポーリングで描き直すとき', () => {
  it('入力中の文字・開いたルームを壊さず、新しい値を出す', async () => {
    const user = userEvent.setup();
    const { server, store } = live();
    await openRoom(user, /立替金の振込日/);
    await openComposer(user);
    await user.type(within(composer()).getByRole('textbox', { name: '相手の返事' }), '書きかけ');
    const issues = server.view.issues.map((i) => (i.id === 'I-003' ? { ...i, title: '立替金の振込日（月2回）' } : i));
    server.view = { ...server.view, issues };
    await act(() => store.getState().refresh());
    expect(within(room()).getByRole('heading', { level: 2, name: '立替金の振込日（月2回）' })).toBeInTheDocument();
    expect(within(composer()).getByRole('textbox', { name: '相手の返事' })).toHaveValue('書きかけ');
  });
});

describe('AI の番の言い方（AI が動いているときだけ「作業中」）', () => {
  it('AI が止まっていれば「AI の番」。画面を待っていれば「AI が作業中」', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    const { unmount } = renderApp({ view });
    expect(screen.getByText('あなたの番 2・返事待ち 2・AI の番 3')).toBeInTheDocument();
    await openRoom(user, /出張の日当/);
    expect(within(room()).getByText('AI の番')).toBeInTheDocument();
    expect(within(room()).queryByText('AI が作業中')).toBeNull();
    unmount();
    renderApp({ view: { ...view, ai: { live: true } } });
    expect(screen.getByText('あなたの番 2・返事待ち 2・AI が作業中 3')).toBeInTheDocument();
  });

  it('ほかにすることが無く AI の番の論点があれば、カードは何を頼んでいるかと『続けて』のコピー', () => {
    const view = noTurn();
    live({
      ...view,
      outbox: [],
      todo: view.todo.filter((t) => t.kind !== 'nudge'),
      inbox: { count: 0, changes: [] },
    });
    expect(card()).toHaveTextContent(
      /^AI の番：「申請の承認経路」の結論の案を確かめる（ほか \d+ 件）。エージェントに『続けて』と言うと進みます。/,
    );
    expect(within(card()).getByRole('button', { name: '『続けて』をコピー' })).toBeInTheDocument();
  });

  it('質問の文を AI が書くのは、相手に聞く未決の質問だけ（社内で決める質問には出さない）', async () => {
    const user = userEvent.setup();
    renderApp({
      view: editQuestions('I-005', (m) =>
        m.item === 'K-0008'
          ? { ...m, state: 'todo', party: '社内' }
          : m.item === 'K-0009'
            ? { ...m, state: 'todo', party: '発注元' }
            : m,
      ),
    });
    await openRoom(user, /経費の科目の対応表/);
    expect(within(log()).getByRole('listitem', { name: 'こちらの質問 K-0008' })).not.toHaveTextContent('文を書');
    expect(within(log()).getByRole('listitem', { name: 'こちらの質問 K-0009' })).toHaveTextContent(
      'AI の番：質問の文を書く（エージェントに『続けて』と言うと進みます）',
    );
  });
});

describe('遅れている返事（いまのカード）', () => {
  it('返事が遅れている確認先をカードに：題と ID、もう一度コピー（その質問の文）・ルームで見る（その質問のやり取り）', async () => {
    const user = userEvent.setup();
    const { server } = live({ ...noTurn(), outbox: [] });
    expect(card()).toHaveTextContent('サービサーからの返事が遅れています（1 件）');
    expect(card()).toHaveTextContent('経費の科目の対応表');
    expect(within(card()).getByText('K-0007')).toHaveClass('id');
    expect(primaries(screen.getByRole('main'))).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: 'サービサーへの質問をもう一度コピー' }));
    expect(await copied()).toMatch(/（K-0007）$/u);
    await user.click(within(card()).getByRole('button', { name: 'ルームで見る' }));
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の科目の対応表' })).toBeInTheDocument();
    expect(within(log()).getByText(/のやり取りだけを表示中/)).toBeInTheDocument();
    // 催促するかは人が決める：何も送っていない
    expect(server.ops).toEqual([]);
  });
});

describe('決める操作を戻せる', () => {
  it('「確定する」のあと 5 秒の「元に戻す」で、案に戻す（undo_conclusion）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    await user.click(within(log()).getByRole('button', { name: '確定する' }));
    const undo = screen.getByRole('status');
    expect(undo).toHaveTextContent('結論を確定しました');
    await user.click(within(undo).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'approve_conclusion', issue: 'I-001' },
      { op: 'undo_conclusion', issue: 'I-001' },
    ]);
  });

  it('「直して確定」のあとも「元に戻す」が出る', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    await user.click(within(log()).getByRole('button', { name: '直して確定' }));
    await user.click(within(log()).getByRole('button', { name: '直して確定' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.map((o) => o.op)).toEqual(['edit_conclusion', 'undo_conclusion']);
  });

  it('確定した結論には、いつでも控えめな「確定を取り消す」（理由は任意）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /領収書の電子保存/);
    const settled = within(log()).getByRole('listitem', { name: '結論（確定）' });
    await user.click(within(settled).getByRole('button', { name: '確定を取り消す' }));
    const form = within(settled).getByRole('form', { name: '確定を取り消す' });
    await user.click(within(form).getByRole('button', { name: '確定を取り消す' }));
    expect(server.ops).toEqual([{ op: 'reject_conclusion', issue: 'I-004' }]);
  });

  it('前に何点かを選んで文にした確認先の案は「残りの案」として残る', async () => {
    const user = userEvent.setup();
    const view = editQuestions('I-005', (m) =>
      m.item === 'K-0009' || m.item === 'K-0008' ? { ...m, state: 'proposed' } : m,
    );
    const letter = view.issues
      .flatMap((i) => i.timeline)
      .find((m): m is LetterMessage => m.kind === 'letter' && m.letter === 'L-0001');
    if (!letter) throw new Error('見本に L-0001 がありません');
    renderApp({
      view: {
        ...view,
        issues: view.issues.map((i) =>
          i.id === 'I-005'
            ? {
                ...i,
                timeline: [
                  ...i.timeline,
                  {
                    ...letter,
                    letter: letterIdOf('L-0009'),
                    party: '発注元',
                    state: 'requested',
                    at: '2026-12-01T00:00:00.000Z',
                  },
                ],
              }
            : i,
        ),
      },
    });
    await openRoom(user, /経費の科目の対応表/);
    expect(within(log()).getByRole('listitem', { name: '質問の案 発注元 2 点' })).toHaveTextContent('残りの案（2 点）');
  });
});

describe('中断と再開', () => {
  it('最後に開いていたページ・ルームへ戻る（無くなった論点なら一覧）。開く所が変わると覚える', async () => {
    const user = userEvent.setup();
    const memory = memoryResume();
    memory.place = { page: 'issues', opened: 'I-004' };
    const first = renderApp({ view: sampleView('static'), resume: memory });
    expect(within(room()).getByRole('heading', { level: 2, name: '領収書の電子保存' })).toBeInTheDocument();
    await user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
    expect(memory.place).toEqual({ page: 'knowledge', opened: null });
    first.unmount();
    memory.place = { page: 'issues', opened: 'I-999' };
    renderApp({ view: sampleView('static'), resume: memory });
    expect(list()).toBeInTheDocument();
    expect(within(room()).queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('読み返している間に新しいやり取りが来ても動かさず「新しいやり取り（n）」。押すと末尾へ。読んでいた位置は論点ごとに覚える', async () => {
    const user = userEvent.setup();
    const memory = memoryResume();
    const server = fakeServer(sampleView('live'));
    const { store } = renderApp({ view: server.view, server, resume: memory });
    await openRoom(user, /経費の科目の対応表/);
    const el = log();
    let top = 0;
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    el.scrollTop = 200;
    fireEvent.scroll(el);

    const note = server.view.issues.find((i) => i.id === 'I-005')?.timeline.find((m) => m.kind === 'message');
    if (!note) throw new Error('見本の I-005 に AI のメッセージがありません');
    server.view = {
      ...server.view,
      issues: server.view.issues.map((i) =>
        i.id === 'I-005'
          ? { ...i, timeline: [...i.timeline, { ...note, at: '2026-12-02T00:00:00.000Z', text: '新しい知らせ' }] }
          : i,
      ),
    };
    await act(() => store.getState().refresh());
    expect(el.scrollTop).toBe(200);
    await user.click(within(log()).getByRole('button', { name: /新しいやり取り（1）/ }));
    expect(el.scrollTop).toBe(1000);
    expect(within(log()).queryByRole('button', { name: /新しいやり取り/ })).toBeNull();

    el.scrollTop = 200;
    fireEvent.scroll(el);
    await user.click(within(list()).getByRole('button', { name: /出張の日当/ }));
    expect(memory.scrolls.get('I-005')).toBe(200);
    await user.click(within(list()).getByRole('button', { name: /経費の科目の対応表/ }));
    expect(log().scrollTop).toBe(200);
  });
});
