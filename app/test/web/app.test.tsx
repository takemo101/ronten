// @vitest-environment jsdom
// 画面の振る舞い（利用者に見えるもの）：いまのカード 1 枚と主ボタン 1 つ、送る 3 段（コピー → 送り済みにする → 元に戻す）と送る前の AI の注意、
// 論点のルーム（質問 1 つ＝カード 1 枚のスレッド・状態ごとの主ボタン・削除と戻す・結論のカード・畳んだ履歴・詳しく／直すのシート）、
// AI に頼む欄（対象・頼み・メモ・狭い幅ではシート）、ダイアログは body の直下で × で閉じる、ベルから論点へ、色のメニュー、
// static は見るだけ、ポーリングで入力を壊さない。
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { View, ViewFact, ViewFlag, ViewMessage } from '../../src/shared/model';
import {
  browserIssuesViewMemory,
  browserKnowledgeViewMemory,
  browserLayoutMemory,
  sideDefault,
} from '../../src/web/layout';
import { createNotifier, LOST_BODY, LOST_MS, NOTIFY_OFF, type Notifier } from '../../src/web/notify';
import { lastLine } from '../../src/web/rooms';
import type { RontenStore } from '../../src/web/store';
import { browserThemeMemory } from '../../src/web/theme';
import { answerIdOf, factIdOf, issueIdOf, itemIdOf, letterIdOf } from '../support/ids';
import {
  type FakeServer,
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
/** 聞くこと（質問 1 つ＝カード 1 枚） */
const threads = () => within(room()).getByRole('region', { name: /^聞くこと/ });
const tcard = (item: string) => within(threads()).getByRole('listitem', { name: `質問 ${item}` });
/** 右の AI に頼む欄（ルームの中） */
const aiPanel = () => within(room()).getByRole('complementary', { name: 'AI に頼む' });
/** 畳んだ「やり取りの履歴」（見るだけ）の吹き出しの並び */
const log = () => within(room()).getByRole('list', { name: 'やり取り' });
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

/** 質問のカードの「…」から選ぶ */
async function cardMenu(user: UserEvent, item: string, name: string) {
  await user.click(within(tcard(item)).getByRole('button', { name: `${item} の操作` }));
  await user.click(screen.getByRole('menuitem', { name }));
}

/** 見本の live の view で、ある質問（項目とやり取りの質問の両方）の確認先を変える */
function withParty(item: string, party: string | null): View {
  const view = sampleView('live');
  return {
    ...view,
    issues: view.issues.map((i) => ({
      ...i,
      items: i.items.map((it) => (it.id === item ? { ...it, party } : it)),
      timeline: i.timeline.map((m) => (m.kind === 'question' && m.item === item ? { ...m, party } : m)),
    })),
  };
}

/** 生の server（op を記録する）と、その view で描いた画面 */
function live(view: View = sampleView('live')) {
  const server = fakeServer(view);
  const rendered = renderApp({ view: server.view, server });
  return { server, ...rendered };
}

type Question = Extract<ViewMessage, { kind: 'question' }>;

/**
 * 見本の live の view で、ある論点のやり取りの質問を書き換える。
 * 確認事項（確認先・質問の案の状態）も同じに合わせる（カードの状態は確認事項から作る）
 */
function editQuestions(issueId: string, edit: (m: Question) => Question): View {
  const view = sampleView('live');
  return {
    ...view,
    issues: view.issues.map((i) => {
      if (i.id !== issueId) return i;
      const edited = new Map(i.timeline.flatMap((m) => (m.kind === 'question' ? [[m.item, edit(m)] as const] : [])));
      return {
        ...i,
        timeline: i.timeline.map((m) => (m.kind === 'question' ? (edited.get(m.item) ?? m) : m)),
        items: i.items.map((it) => {
          const q = edited.get(it.id);
          if (!q || q.state === 'sent') return it;
          const draft = q.state === 'todo' ? null : { text: q.text, by: 'ai' as const, ...it.draft, state: q.state };
          return { ...it, party: q.party, draft };
        }),
      };
    }),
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

/** ある論点を AI の番にする（その論点のやることも消える。shared の todo はあなたの番の論点からだけ作る） */
function toAi(view: View, ids: readonly string[]): View {
  return {
    ...view,
    issues: view.issues.map((i) => (ids.includes(i.id) ? { ...i, turn: 'ai' as const } : i)),
    todo: view.todo.filter((t) => t.issue === null || !ids.includes(t.issue)),
  };
}

/** 論点なしの決まりの候補（todo の facts）が無い view（いまのカードが論点の番のことになる） */
function noLooseFacts(view: View): View {
  return { ...view, todo: view.todo.filter((t) => !(t.kind === 'facts' && t.issue === null)) };
}

/** あなたの番の論点も、論点なしの決まりの候補も無い view（いまのカードが「相手に出す質問」になる） */
function noTurn(): View {
  const view = noLooseFacts(sampleView('live'));
  return toAi(
    view,
    view.issues.filter((i) => i.turn === 'you').map((i) => i.id),
  );
}

/** 札（items は質問の ID） */
const flag = (type: ViewFlag['type'], note: string, items: readonly string[] = []): ViewFlag => ({
  type,
  note,
  items: items.map(itemIdOf),
});

/** 見本の view の、ある論点の札（AI の札・機械の札）と、その質問の機械の札を書き換える */
function withFlags(
  view: View,
  issueId: string,
  set: {
    readonly flags?: readonly ViewFlag[];
    readonly autoFlags?: readonly ViewFlag[];
    readonly items?: Readonly<Record<string, readonly ViewFlag[]>>;
  },
): View {
  return {
    ...view,
    issues: view.issues.map((i) =>
      i.id === issueId
        ? {
            ...i,
            flags: set.flags ?? i.flags,
            autoFlags: set.autoFlags ?? i.autoFlags,
            items: i.items.map((it) => ({ ...it, autoFlags: set.items?.[it.id] ?? it.autoFlags })),
          }
        : i,
    ),
  };
}

/** ある所の札（小さな札）の名前 */
const flagNames = (scope: HTMLElement) => [...scope.querySelectorAll('.flag')].map((f) => f.textContent);

/** 画面の主ボタン（ヘッダ・重ね表示を除く、開いている画面の中） */
const primaries = (scope: HTMLElement) => [...scope.querySelectorAll('.btn.primary')];

describe('いま', () => {
  it('カードは 1 枚・主ボタンは 1 つ。あなたの番の論点は「ルームで見る」でそのルームへ', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    // だれの番は論点の数（ルールの案・論点なしの決まりの候補は「ほかのやること」に）、返事待ちは質問の数
    expect(screen.getByText('論点：あなたの番 2・AI の番 3／返事待ちの質問 2 件')).toBeInTheDocument();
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
    const { server } = live(toAi(noLooseFacts(view), ['I-001']));
    // 同じ確認先に、前に選んだ点で作った文（L-0001）がある：選ばなかった点は「残りの案」
    expect(card()).toHaveTextContent('ベンダへの残りの案（2 件）から、出すものを選ぶ');
    expect(primaries(card())).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: '選んだ 2 件で文を作ってもらう' }));
    expect(server.ops).toEqual([
      { op: 'choose_drafts', issue: 'I-002', party: 'ベンダ', chosen: ['K-0003', 'K-0004'] },
    ]);
  });

  it('あなたの番の論点に相手に出す文（案）があれば、カードの中で文を確かめる（ルームと同じ部品）', async () => {
    const user = userEvent.setup();
    const { server } = live(toAi(noLooseFacts(sampleView('live')), ['I-001']));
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

  it('ほかのやることは 1 行ずつ：ほかの論点・社内・ルール・相手に出す質問。押すとそこへ（送る行は、その送るカードをここに）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const others = region('ほかのやること');
    expect(within(others).getByRole('button', { name: /交通費の自動計算/ })).toHaveTextContent('質問の案を確かめる');
    expect(within(others).getByRole('button', { name: /社内で決めることがある/ })).toBeInTheDocument();
    expect(within(others).getByRole('button', { name: 'ルールの案（1 件）' })).toBeInTheDocument();
    expect(primaries(others)).toHaveLength(0);
    await user.click(within(others).getByRole('button', { name: '発注元に質問を 1 件送る' }));
    expect(card()).toHaveTextContent('発注元に質問を 1 件送る');
    await user.click(within(region('ほかのやること')).getByRole('button', { name: /交通費の自動計算/ }));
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

  it('返事待ちは相手ごとに 1 行（件数・遅れ）。押すと、いちばん古い質問のカードを開いてルームを開く', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const entry = within(region('返事待ち')).getByRole('button', { name: 'サービサー の返事待ち 1 件' });
    expect(entry).toHaveTextContent('遅れ 1');
    await user.click(entry);
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の科目の対応表' })).toBeInTheDocument();
    expect(within(tcard('K-0007')).getByRole('button', { expanded: true })).toBeInTheDocument();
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

  it('あらすじは「次：」の行を出さない。古いときは畳んで「AI が書き直すまで、上のカードを見てください」の 1 行（開けば古い文）', () => {
    const view = sampleView('static');
    renderApp({
      view: { ...view, storyBehind: 3, story: view.story && { ...view.story, text: '前の流れ。\n次：あなたが送る' } },
    });
    const story = region('あらすじ');
    const fold = story.querySelector('details');
    expect(fold).not.toHaveAttribute('open');
    expect(fold?.querySelector('summary')).toHaveTextContent('AI が書き直すまで、上のカードを見てください');
    expect(fold).toHaveTextContent('前の流れ。');
    expect(fold).toHaveTextContent('このあと 3 件の変化');
    expect(story).not.toHaveTextContent('次：あなたが送る');
    expect(story).not.toHaveTextContent('（古い）');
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
    const tab = within(list()).getByRole('button', { name: 'AI の番 3' });
    expect(tab).toHaveTextContent(/^AI\s*3$/);
    await user.click(tab);
    expect(tab).toHaveAttribute('aria-pressed', 'true');
    expect(rowIds()).toEqual(['I-008', 'I-006', 'I-003']);
    await user.click(within(list()).getByRole('button', { name: /^出張の日当/ }));
    expect(rowIds()).toEqual(['I-008', 'I-006', 'I-003']);
    await user.click(within(list()).getByRole('button', { name: '条件「AI の番」を外す' }));
    expect(rowIds()).toHaveLength(8);
  });

  it('絞り込みの欄：結論の進み具合・保留・タグで絞る（条件の数を印に出す）。「条件を外す」で全部外す', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(within(list()).getByRole('button', { name: '絞り込み' }));
    const panel = within(list()).getByRole('group', { name: '絞り込み' });
    await user.click(within(panel).getByRole('button', { name: 'まだ' }));
    expect(rowIds()).toEqual(['I-002', 'I-008', 'I-003', 'I-005', 'I-007']);
    await user.click(within(panel).getByRole('button', { name: '保留を除く' }));
    expect(rowIds()).toEqual(['I-002', 'I-008', 'I-003', 'I-005']);
    await user.click(within(panel).getByRole('button', { name: 'タグ 交通費' }));
    expect(rowIds()).toEqual(['I-002', 'I-008']);
    expect(within(list()).getByRole('button', { name: '絞り込み（条件 3）' })).toBeInTheDocument();
    await user.click(within(list()).getByRole('button', { name: '条件を外す' }));
    expect(rowIds()).toHaveLength(8);
  });

  it('保留は 1 つだけ選ぶ切り替え（含める・除く・だけ）。既定は含める', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(within(list()).getByRole('button', { name: '絞り込み' }));
    const panel = within(list()).getByRole('group', { name: '絞り込み' });
    const all = within(panel).getByRole('button', { name: '保留を含める' });
    const only = within(panel).getByRole('button', { name: '保留だけ' });
    const without = within(panel).getByRole('button', { name: '保留を除く' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    await user.click(only);
    expect(rowIds()).toEqual(['I-007']);
    await user.click(without);
    expect(only).toHaveAttribute('aria-pressed', 'false');
    expect(without).toHaveAttribute('aria-pressed', 'true');
    expect(rowIds()).not.toContain('I-007');
    expect(within(list()).getByRole('button', { name: '絞り込み（条件 1）' })).toBeInTheDocument();
    await user.click(all);
    expect(rowIds()).toHaveLength(8);
    expect(within(list()).getByRole('button', { name: '絞り込み' })).toBeInTheDocument();
  });

  it('だれの番の切り替えは、件数が変わってもいつも同じ 5 つ・同じ順', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    const tabs = () =>
      within(within(list()).getByRole('group', { name: 'だれの番' }))
        .getAllByRole('button')
        .map((t) => t.getAttribute('aria-label'));
    await user.type(within(list()).getByRole('searchbox'), 'zzzz');
    expect(tabs()).toEqual(['すべて 0', 'あなたの番 0', 'AI の番 0', '返事待ち 0', 'やることなし 0']);
  });

  it('論点がまだ無い案件：探す欄・切り替えも、右の「左の一覧から…」も出さない', async () => {
    const user = userEvent.setup();
    renderApp({ view: { ...sampleView('static'), issues: [], unassigned: [] } });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    expect(within(list()).queryByRole('searchbox')).toBeNull();
    expect(within(list()).queryByRole('group', { name: 'だれの番' })).toBeNull();
    expect(within(list()).getByText(/まだ論点はありません/)).toBeInTheDocument();
    expect(screen.queryByText('左の一覧から、論点を選んでください。')).toBeNull();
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
    // ドラッグ：引いている間もその場で幅が変わり、離したときに覚える
    handle.setPointerCapture = () => {};
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 300 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 340 });
    expect(handle).toHaveAttribute('aria-valuenow', String(start + 40));
    expect(localStorage.getItem('ronten:side-width')).toBeNull();
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 340 });
    expect(handle).toHaveAttribute('aria-valuenow', String(start + 40));
    expect(localStorage.getItem('ronten:side-width')).toBe(String(start + 40));
  });

  it('ルームの右の AI に頼む欄の幅は、つまみの ← で広がり → で狭まる（16px）、Home/End で最小・最大、ダブルクリックで既定。覚えて次も同じ幅', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    const first = renderApp({ view: sampleView('static'), layoutMemory: browserLayoutMemory() });
    await openRoom(user, /経費の科目の対応表/);
    const handle = within(aiPanel()).getByRole('separator', { name: 'AI に頼む欄の幅' });
    expect(handle).toHaveAttribute('aria-valuenow', '360');
    expect(handle).toHaveAttribute('aria-valuemin', '300');
    // ルームの幅（測れない jsdom では画面の幅）から、聞くことの列の 420px を残す
    const max = String(window.innerWidth - 420);
    expect(handle).toHaveAttribute('aria-valuemax', max);
    handle.focus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowRight}');
    expect(handle).toHaveAttribute('aria-valuenow', '376');
    expect(aiPanel().style.getPropertyValue('--ai-w')).toBe('376px');
    expect(localStorage.getItem('ronten:ai-width')).toBe('376');
    await user.keyboard('{Home}');
    expect(handle).toHaveAttribute('aria-valuenow', '300');
    await user.keyboard('{End}');
    expect(handle).toHaveAttribute('aria-valuenow', max);
    await user.dblClick(handle);
    expect(handle).toHaveAttribute('aria-valuenow', '360');
    expect(localStorage.getItem('ronten:ai-width')).toBeNull();
    await user.keyboard('{ArrowLeft}');
    first.unmount();

    renderApp({ view: sampleView('static'), layoutMemory: browserLayoutMemory() });
    await openRoom(user, /経費の科目の対応表/);
    expect(within(aiPanel()).getByRole('separator', { name: 'AI に頼む欄の幅' })).toHaveAttribute(
      'aria-valuenow',
      '376',
    );
  });

  it('一覧を畳むとルームが全幅、もう一度押すと戻る。畳んだことを覚えて、次もそのまま開く', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    const first = renderApp({ view: sampleView('static'), layoutMemory: browserLayoutMemory() });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    // 畳むボタンは一覧の頭（探す欄の隣）
    await user.click(within(list()).getByRole('button', { name: '一覧を畳む' }));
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

  it('札のある論点は、行に札の名前（人が決める札から 2 つまで＋「ほか n」）。札が無い論点には出さない', async () => {
    const user = userEvent.setup();
    const view = withFlags(sampleView('static'), 'I-003', {
      flags: [flag('duplicate', 'I-002 と同じことを聞いている'), flag('conflict', '資料どうしで締め日が違う')],
    });
    renderApp({ view });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    const row = (name: RegExp) => within(list()).getByRole('button', { name });
    expect(flagNames(row(/交通費の自動計算/))).toEqual(['食い違い', 'だれ待ち不明']);
    expect(flagNames(row(/立替金の振込日/))).toEqual(['食い違い', '重複']);
    expect(within(row(/立替金の振込日/)).getByText('ほか 1')).toHaveAttribute('title', '放置');
    expect(flagNames(row(/申請の承認経路/))).toEqual([]);
  });

  it('「一覧｜ボード」：ボードは列に並べ、カードでルームを開き、← でボードへ戻る。ボードの上の AI に頼むは全体。選んだ方を覚える', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: sampleView() });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(
      within(screen.getByRole('group', { name: '論点の見せ方' })).getByRole('button', { name: 'ボード' }),
    );
    expect(screen.queryByRole('complementary', { name: '論点の一覧' })).toBeNull();
    const board = () => screen.getByRole('region', { name: '論点のボード' });
    const lane = (name: RegExp) => within(board()).getByRole('region', { name });
    const titles = (name: RegExp) =>
      within(lane(name))
        .queryAllByRole('button')
        .map((b) => b.querySelector('.board-title')?.textContent);
    expect(titles(/^あなたの番/)).toEqual(['交通費の自動計算']);
    expect(titles(/^結論の案/)).toEqual(['申請の承認経路']);
    expect(within(lane(/^結論の案/)).getByRole('button', { name: /申請の承認経路/ })).toHaveTextContent('あなたの番');
    expect(titles(/^確定/)).toEqual(['経費の上限額', '領収書の電子保存']);
    expect(within(lane(/^確定/)).getByRole('button', { name: /経費の上限額/ })).toHaveTextContent('見直し');
    expect(titles(/^保留/)).toEqual(['紙の領収書の原本保管']);

    await user.click(within(lane(/^結論の案/)).getByRole('button', { name: /申請の承認経路/ }));
    expect(within(room()).getByRole('heading', { level: 2, name: '申請の承認経路' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '論点のボード' })).toBeNull();
    await user.click(within(room()).getByRole('button', { name: 'ボードへ' }));
    expect(board()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'AI に頼む（全体）' }));
    expect(screen.getByRole('complementary', { name: 'AI に頼む' })).toHaveTextContent('全体');
    expect(board()).toBeInTheDocument();

    await user.click(within(screen.getByRole('group', { name: '論点の見せ方' })).getByRole('button', { name: '一覧' }));
    expect(store.getState().issuesView).toBe('list');
    expect(rowIds()).toEqual(['I-001', 'I-002', 'I-008', 'I-006', 'I-003', 'I-005', 'I-004', 'I-007']);

    window.localStorage.clear();
    const memory = browserIssuesViewMemory();
    memory.remember('board');
    expect(browserIssuesViewMemory().recall()).toBe('board');
    window.localStorage.clear();
    expect(memory.recall()).toBe('list');
  });
});

describe('論点のルーム', () => {
  it('聞くことは質問 1 つにカード 1 枚。絞り込みはカードが 5 枚を超えたときだけ、カードの札と同じ 3 つの語（まだ・返事待ち・済み）で件数つき（いつも同じ並びで 0 件は薄く）', async () => {
    const user = userEvent.setup();
    const ids = () =>
      within(threads())
        .queryAllByRole('listitem')
        .flatMap((li) => (li.getAttribute('aria-label')?.startsWith('質問 ') ? [li.getAttribute('aria-label')] : []));
    const { unmount } = renderApp({ view: sampleView('static') });
    await openRoom(user, /経費の科目の対応表/);
    expect(ids()).toHaveLength(3);
    expect(within(threads()).queryByRole('group', { name: '絞り込み' })).toBeNull();
    unmount();

    // 返事待ちの質問（K-0007 の写し）を 3 つ足して 6 枚にすると、絞り込みが出る
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        issues: view.issues.map((i) => {
          const waiting = i.items.find((it) => it.id === 'K-0007');
          if (i.id !== 'I-005' || !waiting) return i;
          const copies = ['K-0107', 'K-0108', 'K-0109'].map((id) => ({ ...waiting, id: itemIdOf(id) }));
          return { ...i, items: [...i.items, ...copies] };
        }),
      },
    });
    await openRoom(user, /経費の科目の対応表/);
    const filter = within(threads()).getByRole('group', { name: '絞り込み' });
    expect(
      within(filter)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['すべて6', 'まだ2', '返事待ち4', '済み0']);
    const chip = (name: RegExp) => within(filter).getByRole('button', { name });
    expect(chip(/^済み/)).toHaveAttribute('data-empty');
    expect(chip(/^返事待ち/)).not.toHaveAttribute('data-empty');
    expect(chip(/^すべて/)).toHaveAttribute('aria-pressed', 'true');
    await user.click(chip(/^返事待ち/));
    expect(ids()).toEqual(['質問 K-0007', '質問 K-0107', '質問 K-0108', '質問 K-0109']);
    await user.click(chip(/^まだ/));
    expect(ids()).toEqual(['質問 K-0008', '質問 K-0009']);
    expect(threads()).not.toHaveTextContent('絞り込みに合う');
  });

  it('質問が 0 件の論点は、見出し・絞り込み・「絞り込みに合う」の文を出さず、「質問を足す」だけ', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    live({
      ...view,
      issues: view.issues.map((i) =>
        i.id === 'I-005'
          ? { ...i, items: [], timeline: i.timeline.filter((m) => m.kind !== 'question' && m.kind !== 'reply') }
          : i,
      ),
    });
    await openRoom(user, /経費の科目の対応表/);
    expect(within(threads()).queryByRole('heading')).toBeNull();
    expect(within(threads()).queryByRole('group', { name: '絞り込み' })).toBeNull();
    expect(threads()).not.toHaveTextContent(/0|絞り込みに合う/);
    expect(within(threads()).getByRole('button', { name: '質問を足す' })).toBeInTheDocument();
  });

  it('カードの主ボタンは状態ごとに 1 つ（案：この質問で OK・送る前：コピー → 送り済みにする・返事待ち：返事を貼る・済み：なし）。右上のコピーは、下に送るボタンが無いときだけ', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /経費の科目の対応表/);
    expect(within(tcard('K-0008')).getByRole('button', { name: 'K-0008 をコピー' })).toBeInTheDocument();
    expect(within(tcard('K-0008')).getByRole('button', { name: 'K-0008 を送り済みにする' })).toBeInTheDocument();
    expect(within(tcard('K-0008')).queryByRole('button', { name: 'K-0008 の質問をコピー' })).toBeNull();
    expect(within(tcard('K-0007')).getByRole('button', { name: 'K-0007 の返事を貼る' })).toBeInTheDocument();
    // 主ボタン（塗り）は 1 画面に 1 つ：すぐできること（未送）が先
    expect(primaries(room())).toHaveLength(1);
    expect(within(tcard('K-0008')).getByRole('button', { name: 'K-0008 をコピー' })).toHaveClass('primary');
    await openRoom(user, /交通費の自動計算/);
    expect(within(tcard('K-0003')).getByRole('button', { name: 'この質問で OK' })).toBeInTheDocument();
    const answered = tcard('K-0004');
    expect(within(answered).getByText('済み')).toBeInTheDocument();
    expect(within(answered).queryByRole('button', { name: /OK|返事を貼る|送り済み/ })).toBeNull();
    for (const item of ['K-0003', 'K-0004', 'K-0005']) {
      await user.click(within(tcard(item)).getByRole('button', { name: `${item} の質問をコピー` }));
      expect(await copied()).toContain(`（${item}）`);
    }
  });

  it('案は「この質問で OK」で approve_draft。結論の案は結論のカードで「確定する」', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    await user.click(within(tcard('K-0003')).getByRole('button', { name: 'この質問で OK' }));
    await openRoom(user, /申請の承認経路/);
    const conclusion = within(room()).getByRole('region', { name: '結論' });
    expect(conclusion).toHaveTextContent('結論の案（AI）');
    await user.click(within(conclusion).getByRole('button', { name: '確定する' }));
    expect(server.ops).toEqual([
      { op: 'approve_draft', item: 'K-0003' },
      { op: 'approve_conclusion', issue: 'I-001' },
    ]);
  });

  it('結論の理由の回答への参照（answer:A-…）は、その回答の質問の題のリンクにする（パスのまま出さない）', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        issues: view.issues.map((i) =>
          i.id === 'I-001' && i.conclusion
            ? { ...i, conclusion: { ...i.conclusion, why: '発注元の返事（answer:A-0001）による。' } }
            : i,
        ),
      },
    });
    await openRoom(user, /申請の承認経路/);
    const conclusion = within(room()).getByRole('region', { name: '結論' });
    expect(conclusion).not.toHaveTextContent('answer:');
    const link = within(conclusion).getByRole('link', { name: /^「金額によって、承認の段数は/ });
    expect(link).toHaveAttribute('title', 'K-0001');
    expect(conclusion).not.toHaveTextContent('K-0001');
  });

  it('質問の案の Markdown の記号（**）は外して出し、コピーも相手に渡す平文', async () => {
    const user = userEvent.setup();
    const text = '電子書籍は **①含める ②別に数える** のどちらですか。';
    const view = editQuestions('I-002', (m) => (m.item === 'K-0003' ? { ...m, text } : m));
    live({
      ...view,
      issues: view.issues.map((i) => ({
        ...i,
        items: i.items.map((it) => (it.id === 'K-0003' && it.draft ? { ...it, draft: { ...it.draft, text } } : it)),
      })),
    });
    await openRoom(user, /交通費の自動計算/);
    expect(tcard('K-0003')).toHaveTextContent('電子書籍は ①含める ②別に数える のどちらですか。');
    await user.click(within(tcard('K-0003')).getByRole('button', { name: 'K-0003 の質問をコピー' }));
    expect(await copied()).toContain('電子書籍は ①含める ②別に数える のどちらですか。（K-0003）');
  });

  it('未送の質問：送る前の AI の注意をボタンの上に。コピー → 送り済みにする → 元に戻す。遅れている返事は、そう出す', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の科目の対応表/);
    const q = tcard('K-0008');
    expect(within(q).getByRole('complementary', { name: '送る前に（AI）' })).toHaveTextContent(
      '確認先を社内にするか、文を直すか確かめてください',
    );
    await user.click(within(q).getByRole('button', { name: 'K-0008 をコピー' }));
    expect(await copied()).toBe('来年度に科目を増やす予定はありますか。（K-0008）');
    await user.click(within(q).getByRole('button', { name: 'K-0008 を送り済みにする' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'mark_sent_item', item: 'K-0008' },
      { op: 'unmark_sent_item', item: 'K-0008' },
    ]);
    expect(tcard('K-0007')).toHaveTextContent('返事が遅れています');
    await user.click(within(tcard('K-0007')).getByRole('button', { name: 'K-0007 の質問をコピー' }));
    expect(await copied()).toBe('今の会計の科目と、新しい科目の対応表をお持ちですか。（K-0007）');
  });

  it('聞く相手が決まっていない質問は、送る代わりに「だれに聞くか」を選ぶ（次が「聞く相手を決める」なら「決める」が主ボタン）', async () => {
    const user = userEvent.setup();
    const { server } = live(withParty('K-0008', null));
    await openRoom(user, /経費の科目の対応表/);
    const q = tcard('K-0008');
    expect(within(q).queryByRole('button', { name: 'K-0008 を送り済みにする' })).toBeNull();
    expect(within(q).getByRole('button', { name: '決める' })).toHaveClass('primary');
    expect(primaries(room())).toHaveLength(1);
    await user.selectOptions(within(q).getByRole('combobox', { name: 'K-0008 の聞く相手' }), 'ベンダ');
    await user.click(within(q).getByRole('button', { name: '決める' }));
    expect(server.ops).toEqual([{ op: 'set_item_party', item: 'K-0008', party: 'ベンダ' }]);
  });

  it('聞く相手が未定の質問は、質問の案がまだ無くても（AI が書く前でも）聞く相手を選べる', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /交通費の自動計算/);
    expect(within(tcard('K-0005')).getByRole('combobox', { name: 'K-0005 の聞く相手' })).toBeInTheDocument();
    // 先にすること（案を確かめる）があるので、塗るのは案の「この質問で OK」
    expect(within(tcard('K-0005')).getByRole('button', { name: '決める' })).not.toHaveClass('primary');
    expect(within(tcard('K-0003')).getByRole('button', { name: 'この質問で OK' })).toHaveClass('primary');
  });

  it('開いたカードでも、先にすることがほかにあれば塗らない（送った直後の返事待ちのカードより、残りの案の「この質問で OK」）', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    live({
      ...view,
      issues: view.issues.map((i) =>
        i.id !== 'I-005'
          ? i
          : {
              ...i,
              items: i.items.map((it) =>
                it.id === 'K-0009' && it.draft ? { ...it, draft: { ...it.draft, state: 'proposed' as const } } : it,
              ),
              timeline: i.timeline.map((m) =>
                m.kind === 'question' && m.item === 'K-0009' ? { ...m, state: 'proposed' as const } : m,
              ),
            },
      ),
    });
    await openRoom(user, /経費の科目の対応表/);
    await user.click(within(tcard('K-0007')).getByRole('button', { name: /（返事待ち）$/ }));
    expect(within(tcard('K-0007')).getByRole('button', { name: 'K-0007 の返事を貼る' })).not.toHaveClass('primary');
    expect(within(tcard('K-0009')).getByRole('button', { name: 'この質問で OK' })).toHaveClass('primary');
    expect(primaries(room())).toHaveLength(1);
  });

  it('新しい操作を押したら、前の操作の「元に戻す」は消す（戻せない操作でも）。帯には、どの質問かを添える', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /経費の科目の対応表/);
    await user.click(within(tcard('K-0008')).getByRole('button', { name: 'K-0008 を送り済みにする' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      '送り済みにしました「来年度に科目を増やす予定はありますか。」',
    );
    await openRoom(user, /交通費の自動計算/);
    await user.click(within(tcard('K-0003')).getByRole('button', { name: 'この質問で OK' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('同じ確認先の案が 2 件以上なら、案のカードの左にチェック（既定は全部）と、選ぶ操作 1 つ。外した案を除いて choose_drafts。全部外すと押せない', async () => {
    const user = userEvent.setup();
    const { server } = live(
      editQuestions('I-005', (m) => (m.item === 'K-0009' || m.item === 'K-0008' ? { ...m, state: 'proposed' } : m)),
    );
    await openRoom(user, /経費の科目の対応表/);
    const band = () => within(threads()).getByRole('listitem', { name: '質問の案 発注元 2 件' });
    expect(band()).toHaveTextContent('発注元への質問の案（2 件）');
    // 案の文はカードに 1 回だけ（見出しに重ねて出さない）
    expect(within(band()).getAllByText(/科目を増やす予定/)).toHaveLength(1);
    expect(within(band()).getByRole('button', { name: '選んだ 2 件で文を作ってもらう' })).toHaveClass('primary');
    expect(primaries(room())).toHaveLength(1);
    for (const item of ['K-0008', 'K-0009']) {
      expect(within(tcard(item)).getByRole('checkbox', { name: `${item} を入れる` })).toBeChecked();
      expect(within(tcard(item)).queryByRole('button', { name: 'この質問で OK' })).toBeNull();
    }
    await user.click(within(tcard('K-0009')).getByRole('checkbox', { name: 'K-0009 を入れる' }));
    expect(band()).toHaveTextContent('選ばなかった 1 件は、案のまま残ります');
    await user.click(within(band()).getByRole('button', { name: '選んだ 1 件で文を作ってもらう' }));
    expect(server.ops).toEqual([{ op: 'choose_drafts', issue: 'I-005', party: '発注元', chosen: ['K-0008'] }]);
    await user.click(within(tcard('K-0008')).getByRole('checkbox', { name: 'K-0008 を入れる' }));
    expect(within(band()).getByRole('button', { name: '選んだ 0 件で文を作ってもらう' })).toBeDisabled();
    expect(band()).toHaveTextContent('1 つ以上選んでください');
  });

  it('案のまとまりは一覧の先頭に、見出し → その案のカード → 選ぶ操作の順で隣り合わせ（操作はまとまりの末尾）', async () => {
    const user = userEvent.setup();
    live(editQuestions('I-005', (m) => (m.item === 'K-0009' || m.item === 'K-0008' ? { ...m, state: 'proposed' } : m)));
    await openRoom(user, /経費の科目の対応表/);
    const top = within(threads()).getAllByRole('listitem')[0];
    const group = within(threads()).getByRole('listitem', { name: '質問の案 発注元 2 件' });
    expect(top).toBe(group);
    const inside = within(group)
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('aria-label'));
    expect(inside).toEqual(['質問 K-0008', '質問 K-0009']);
    // 操作の行は、最後の案のカードのあと
    const bar = group.lastElementChild;
    if (!(bar instanceof HTMLElement)) throw new Error('案のまとまりに操作の行がありません');
    expect(within(bar).getByRole('button', { name: '選んだ 2 件で文を作ってもらう' })).toBeInTheDocument();
    expect(tcard('K-0009').compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('並びはいまやること順（案 → 確かめる文 → … → AI が書いている）。済んだ質問は最後に畳む（開いたカードは畳まない）', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /交通費の自動計算/);
    const ids = () =>
      within(threads())
        .getAllByRole('listitem')
        .flatMap((li) => (li.getAttribute('aria-label')?.startsWith('質問 ') ? [li.getAttribute('aria-label')] : []));
    expect(ids()).toEqual(['質問 K-0003', '質問 K-0016', '質問 K-0017', '質問 K-0005', '質問 K-0004']);
    const done = () => within(threads()).getByText('済んだ質問（1）').closest('details');
    expect(done()).not.toHaveAttribute('open');
    expect(done()).toContainElement(tcard('K-0004'));
    // 開いたカードは畳まない
    await user.click(within(tcard('K-0004')).getByRole('button', { name: /（済み）$/ }));
    expect(within(threads()).queryByText(/^済んだ質問/)).toBeNull();
    expect(within(tcard('K-0004')).getByRole('button', { name: /（済み）$/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('「すべて」は畳んだものも数え（文に入れた点は文で 1 つ）、「済み」で絞ると済んだ質問を開いて出す', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    // 答えありの質問（K-0004 の写し）を 2 つ足して、カードを 6 枚にする（絞り込みが出る）
    live({
      ...view,
      issues: view.issues.map((i) => {
        const answered = i.items.find((it) => it.id === 'K-0004');
        if (i.id !== 'I-002' || !answered) return i;
        const copies = ['K-0104', 'K-0105'].map((id) => ({ ...answered, id: itemIdOf(id) }));
        return { ...i, items: [...i.items, ...copies] };
      }),
    });
    await openRoom(user, /交通費の自動計算/);
    const ids = () =>
      within(threads())
        .getAllByRole('listitem')
        .flatMap((li) => (li.getAttribute('aria-label')?.startsWith('質問 ') ? [li.getAttribute('aria-label')] : []));
    const done = () => within(threads()).getByText('済んだ質問（3）').closest('details');
    expect(within(threads()).getByRole('button', { name: /^すべて/ })).toHaveTextContent('すべて6');
    expect(done()).not.toHaveAttribute('open');
    await user.click(within(threads()).getByRole('button', { name: /^済み/ }));
    expect(done()).toHaveAttribute('open');
    expect(ids()).toEqual(['質問 K-0004', '質問 K-0104', '質問 K-0105']);
    await user.click(within(threads()).getByRole('button', { name: /^すべて/ }));
    expect(done()).not.toHaveAttribute('open');
  });

  it('カードはボタン以外の所を押しても開閉する（チェック・コピー・「…」は開閉しない）', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /交通費の自動計算/);
    const title = () => within(tcard('K-0004')).getByRole('button', { name: /（済み）$/ });
    await user.click(tcard('K-0004'));
    expect(title()).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(tcard('K-0004')).getByRole('button', { name: 'K-0004 の質問をコピー' }));
    expect(title()).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(tcard('K-0004')).getByText(/^交通費の金額は/));
    expect(title()).toHaveAttribute('aria-expanded', 'false');
  });

  it('確認先が違う案・1 点だけの案はまとめない（カードごとに「この質問で OK」）', async () => {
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
    expect(within(threads()).queryByRole('region', { name: /^質問の案/ })).toBeNull();
    for (const item of ['K-0008', 'K-0009'])
      expect(within(tcard(item)).getByRole('button', { name: 'この質問で OK' })).toBeInTheDocument();
  });

  it('案（n 件）の「別案を頼む」は、選んでいる案だけを、どうしてほしいかと一緒に AI に頼む（ask_ai。案は案のまま）', async () => {
    const user = userEvent.setup();
    const { server } = live(
      editQuestions('I-005', (m) => (m.item === 'K-0009' || m.item === 'K-0008' ? { ...m, state: 'proposed' } : m)),
    );
    await openRoom(user, /経費の科目の対応表/);
    const band = within(threads()).getByRole('listitem', { name: '質問の案 発注元 2 件' });
    await user.click(within(tcard('K-0009')).getByRole('checkbox', { name: 'K-0009 を入れる' }));
    await user.click(within(band).getByRole('button', { name: '別案を頼む' }));
    const form = within(band).getByRole('form', { name: '別案を頼む' });
    expect(within(form).getByRole('button', { name: '別案を頼む' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: /どうしてほしいか/ }), 'もっと短く');
    await user.click(within(form).getByRole('button', { name: '別案を頼む' }));
    expect(server.ops).toEqual([{ op: 'ask_ai', issue: 'I-005', item: null, text: 'K-0008 の別案を：もっと短く' }]);
  });

  it('相手に出す文（案）：入れた質問は文のカードの中の行にだけ出る（質問のカード・コピー・札の重ねは無い）。この文で OK・直す・別案を頼む（ask_ai）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    const letter = () => within(threads()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    for (const item of ['K-0016', 'K-0017']) {
      // 聞くことの中に、この質問は文のカードの中の 1 行だけ
      const rows = within(threads()).getAllByRole('listitem', { name: `質問 ${item}` });
      expect(rows).toHaveLength(1);
      expect(letter()).toContainElement(rows[0] ?? null);
      expect(within(threads()).queryByTitle(new RegExp(`^${item}：`))).toBeNull();
      expect(within(threads()).queryByRole('button', { name: `${item} の質問をコピー` })).toBeNull();
      expect(within(tcard(item)).getByRole('button', { name: /（まだ）$/ })).toHaveTextContent('○');
    }
    expect(threads()).not.toHaveTextContent('に入れた');
    expect(letter()).toHaveTextContent('お世話になっております。');
    // 頭の「次：」は「質問の案を確かめる」：塗るのは案の「この質問で OK」で、文の OK は枠
    expect(within(letter()).getByRole('button', { name: 'この文で OK' })).not.toHaveClass('primary');
    expect(within(tcard('K-0003')).getByRole('button', { name: 'この質問で OK' })).toHaveClass('primary');
    expect(primaries(room())).toHaveLength(1);
    await user.click(within(letter()).getByRole('button', { name: 'この文で OK' }));
    await user.click(within(letter()).getByRole('button', { name: '直す' }));
    const edit = within(letter()).getByRole('form', { name: 'L-0001 の文を直す' });
    await user.clear(within(edit).getByRole('textbox'));
    await user.type(within(edit).getByRole('textbox'), '利用料と定期区間について教えてください。');
    await user.click(within(edit).getByRole('button', { name: '直して OK' }));
    await user.click(within(letter()).getByRole('button', { name: '別案を頼む' }));
    const form = within(letter()).getByRole('form', { name: '別案を頼む' });
    expect(within(form).getByRole('button', { name: '別案を頼む' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: /どうしてほしいか/ }), 'もっと短く');
    await user.click(within(form).getByRole('button', { name: '別案を頼む' }));
    expect(server.ops).toEqual([
      { op: 'approve_letter', letter: 'L-0001' },
      { op: 'edit_letter', letter: 'L-0001', text: '利用料と定期区間について教えてください。' },
      { op: 'ask_ai', issue: 'I-002', item: null, text: 'L-0001 の別案を：もっと短く' },
    ]);
  });

  it('文に入れた質問の行は文の状態に従う（送るまでは「まだ」）。行に OK・送る・返事を貼るは出さず、開くと「AI に頼む」だけ', async () => {
    const user = userEvent.setup();
    for (const state of ['requested', 'rejected', 'proposed', 'approved'] as const) {
      const { unmount } = live(editLetter('I-002', (m) => ({ ...m, state })));
      await openRoom(user, /交通費の自動計算/);
      for (const item of ['K-0016', 'K-0017']) {
        const q = tcard(item);
        expect(q).not.toHaveTextContent('質問の文を');
        expect(within(q).queryByRole('button', { name: /この質問で OK|送り済みにする|返事を貼る/ })).toBeNull();
        expect(q.querySelector('.btn.primary')).toBeNull();
        await user.click(within(q).getByRole('button', { name: /（まだ）$/ }));
        expect(within(tcard(item)).queryByRole('button', { name: `${item} の操作` })).toBeNull();
        await user.click(within(tcard(item)).getByRole('button', { name: 'AI に頼む' }));
        expect(within(aiPanel()).getByText('の質問について頼む')).toBeInTheDocument();
      }
      unmount();
    }
  });

  it('送った文の質問の行：✓ 答えあり・○ まだ。行を開くと答えが見え、この質問だけに返事を貼れる（write_reply）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /出張の日当/);
    const letter = within(threads()).getByRole('listitem', { name: '相手に出す文 L-0002' });
    for (const item of ['K-0018', 'K-0019']) {
      const rows = within(threads()).getAllByRole('listitem', { name: `質問 ${item}` });
      expect(rows).toHaveLength(1);
      expect(letter).toContainElement(rows[0] ?? null);
    }
    expect(within(tcard('K-0018')).getByRole('button', { expanded: false })).toHaveTextContent('✓');
    expect(within(tcard('K-0019')).getByRole('button', { expanded: false })).toHaveTextContent('○');
    await user.click(within(tcard('K-0018')).getByRole('button', { expanded: false }));
    expect(within(tcard('K-0018')).getByRole('listitem', { name: '返事 A-0009' })).toHaveTextContent(
      '宿泊を伴う出張にだけ付きます。',
    );
    await user.click(within(tcard('K-0019')).getByRole('button', { expanded: false }));
    await user.click(within(tcard('K-0019')).getByRole('button', { name: 'K-0019 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: 'この質問だけに返事を貼る' }));
    const form = within(tcard('K-0019')).getByRole('form', { name: 'K-0019 の返事を貼る' });
    await user.type(within(form).getByRole('textbox'), '海外は国ごとに違います。');
    await user.click(within(form).getByRole('button', { name: '返事を貼る' }));
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0019', text: '海外は国ごとに違います。' }]);
  });

  it('OK した文：コピーは本文そのもの → 送り済みにする（mark_letter_sent）→ 元に戻す（unmark_letter_sent）', async () => {
    const user = userEvent.setup();
    const { server } = live(editLetter('I-002', (m) => ({ ...m, state: 'approved' })));
    await openRoom(user, /交通費の自動計算/);
    const letter = within(threads()).getByRole('listitem', { name: '相手に出す文 L-0001' });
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

  it('文を書いてもらっている間：AI の番（止まっていれば『続けて』）。受信箱を AI に渡して待つ間だけ「AI が文を書いています」', async () => {
    const user = userEvent.setup();
    const view = editLetter('I-002', (m) => ({ ...m, state: 'requested' }));
    const { unmount } = renderApp({ view });
    await openRoom(user, /交通費の自動計算/);
    const letter = () => within(threads()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    expect(letter()).toHaveTextContent('AI の番：2 点で文を書く（エージェントに『続けて』と言うと進みます）');
    unmount();
    // 画面を待っているだけでは、作業中にしない
    const { server, store } = live({
      ...view,
      ai: { live: true },
      inbox: { count: 1, changes: ['文を頼んだ'], issues: [issueIdOf('I-002')] },
    });
    await openRoom(user, /交通費の自動計算/);
    expect(letter()).toHaveTextContent('AI の番：2 点で文を書く');
    // 受信箱（この論点に触った）を AI が受け取った：応答を待つ間は作業中
    server.view = { ...server.view, inbox: { count: 0, changes: [], issues: [] } };
    await act(() => store.getState().refresh());
    expect(letter()).toHaveTextContent('AI が文を書いています（2 点）');
  });

  it('別案を頼んだ文（前の頼み方）は「別案を頼みました：理由」と「この案のまま OK」', async () => {
    const user = userEvent.setup();
    const { server } = live(editLetter('I-002', (m) => ({ ...m, state: 'rejected', reason: 'もっと短く' })));
    await openRoom(user, /交通費の自動計算/);
    const letter = within(threads()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    expect(letter).toHaveTextContent('別案を頼みました：もっと短く');
    expect(letter).not.toHaveTextContent('書き直し中');
    await user.click(within(letter).getByRole('button', { name: 'この案のまま OK' }));
    expect(server.ops).toEqual([{ op: 'approve_letter', letter: 'L-0001' }]);
  });

  it('別案を頼んで AI がまだ答えていない文は「別案を頼んでいます」', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        requests: view.requests.map((r) =>
          r.id === 'Q-0003'
            ? { ...r, issue: issueIdOf('I-002'), item: null, answer: null, text: 'L-0001 の別案を：もっと短く' }
            : r,
        ),
      },
    });
    await openRoom(user, /交通費の自動計算/);
    const letter = within(threads()).getByRole('listitem', { name: '相手に出す文 L-0001' });
    expect(letter).toHaveTextContent('別案を頼んでいます（AI の番：別案を書く');
  });

  it('案のまとまりで頼んだ別案（item なし）も、AI がまだ答えていなければ、頼んだ案のカードに「別案を頼んでいます」', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        requests: view.requests.map((r) =>
          r.id === 'Q-0003'
            ? { ...r, issue: issueIdOf('I-005'), item: null, answer: null, text: 'K-0008・K-0009 の別案を：もっと短く' }
            : r,
        ),
      },
    });
    await openRoom(user, /経費の科目の対応表/);
    for (const item of ['K-0008', 'K-0009']) expect(tcard(item)).toHaveTextContent('別案を頼んでいます');
    expect(tcard('K-0007')).not.toHaveTextContent('別案を頼んでいます');
  });

  it('送った文：「この文への返事を貼る」で reply_letter。文への返事の原文は文のカードに（解決・まだは質問の行の ✓ ○ で、札を重ねない）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /出張の日当/);
    const letter = within(threads()).getByRole('listitem', { name: '相手に出す文 L-0002' });
    expect(letter).toHaveTextContent('✓ 送った');
    const reply = within(letter).getByRole('region', { name: '文への返事 T-0005' });
    expect(reply).not.toHaveTextContent('解決：');
    await user.click(within(letter).getByRole('button', { name: 'この文への返事を貼る' }));
    const form = within(letter).getByRole('form', { name: 'L-0002 への返事を貼る' });
    await user.type(within(form).getByRole('textbox'), '海外は 1 日 5,000 円です。');
    await user.click(within(form).getByRole('button', { name: '返事を貼る' }));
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
    const reply = within(threads()).getByRole('region', { name: '文への返事 T-0005' });
    expect(reply).toHaveTextContent('AI の番：どの点の答えかを振り分ける（エージェントに『続けて』と言うと進みます）');
    expect(reply).not.toHaveTextContent('解決：');
  });

  it('「…」から 別案を頼む（どうしてほしいかが空では送れない。ask_ai で、案は案のまま）・聞かない', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    await cardMenu(user, 'K-0003', '別案を頼む');
    const form = within(tcard('K-0003')).getByRole('form', { name: '別案を頼む' });
    expect(within(form).getByRole('button', { name: '別案を頼む' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: /どうしてほしいか/ }), '選択肢をつけて');
    await user.click(within(form).getByRole('button', { name: '別案を頼む' }));
    await cardMenu(user, 'K-0003', '聞かない');
    expect(server.ops).toEqual([
      { op: 'ask_ai', issue: null, item: 'K-0003', text: '別案を：選択肢をつけて' },
      { op: 'set_item_status', item: 'K-0003', status: 'dropped' },
    ]);
  });

  it('「聞かない」で取り下げた質問は「済み」と「聞かないことにしました」。OK・直す・別案は出さず、「「聞かない」を取り消す」で未決に戻せる', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const { server } = live({
      ...view,
      issues: view.issues.map((i) => ({
        ...i,
        items: i.items.map((it) => (it.id === 'K-0003' ? { ...it, status: 'dropped' } : it)),
        timeline: i.timeline.map((m) =>
          m.kind === 'question' && m.item === 'K-0003' ? { ...m, itemStatus: 'dropped' } : m,
        ),
      })),
    });
    await openRoom(user, /交通費の自動計算/);
    const q = tcard('K-0003');
    expect(within(q).getByText('済み')).toBeInTheDocument();
    expect(q).toHaveTextContent('聞かないことにしました');
    expect(within(q).queryByRole('button', { name: 'この質問で OK' })).toBeNull();
    await user.click(within(q).getByRole('button', { name: 'K-0003 の操作' }));
    for (const name of ['直す', '別案を頼む', '聞かない']) expect(screen.queryByRole('menuitem', { name })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: '「聞かない」を取り消す' }));
    expect(server.ops).toEqual([{ op: 'set_item_status', item: 'K-0003', status: 'open' }]);
  });

  it('別案を頼んだ案（前の頼み方）は「別案を頼みました：理由」と「この案のまま OK」（主ボタンにしない）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の科目の対応表/);
    expect(tcard('K-0009')).toHaveTextContent('別案を頼みました：聞き方が広すぎる');
    const ok = within(tcard('K-0009')).getByRole('button', { name: 'この案のまま OK' });
    expect(ok).not.toHaveClass('primary');
    await user.click(ok);
    expect(server.ops).toEqual([{ op: 'approve_draft', item: 'K-0009' }]);
  });

  it('削除：一覧から隠し、5 秒の「元に戻す」で前の状態ごと戻す（削除を外す op 1 つ）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    await cardMenu(user, 'K-0003', '削除（一覧から外す）');
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'hide_item', item: 'K-0003', hidden: true },
      { op: 'hide_item', item: 'K-0003', hidden: false },
    ]);
  });

  it('削除した質問は、一覧の最後の「削除した質問（n）」に畳み、「削除を取り消す」で一覧へ', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const { server } = live({
      ...view,
      issues: view.issues.map((i) => ({
        ...i,
        items: i.items.map((it) => (it.id === 'K-0003' ? { ...it, hidden: true } : it)),
      })),
    });
    await openRoom(user, /交通費の自動計算/);
    expect(within(threads()).queryByRole('listitem', { name: '質問 K-0003' })).toBeNull();
    await user.click(within(threads()).getByText('削除した質問（1）'));
    await user.click(within(threads()).getByRole('button', { name: /^「経路検索の結果は.*」の削除を取り消す$/ }));
    expect(server.ops).toEqual([{ op: 'hide_item', item: 'K-0003', hidden: false }]);
  });

  it('文への返事で答えられた質問のスレッドに、その回答（原文）。答えになっていない回答はそう出す', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    const solved = view.issues.flatMap((i) => i.items).find((it) => it.id === 'K-0018')?.answers[0];
    if (!solved) throw new Error('見本の K-0018 に回答がありません');
    // K-0019（返事待ちのまま）にも、同じ文への返事から、答えになっていない回答を足す
    const partial = { ...solved, id: answerIdOf('A-0099'), item: itemIdOf('K-0019'), text: '海外は国ごとに違います。' };
    renderApp({
      view: {
        ...view,
        issues: view.issues.map((i) => ({
          ...i,
          items: i.items.map((it) => (it.id === 'K-0019' ? { ...it, answers: [partial] } : it)),
        })),
      },
    });
    await openRoom(user, /出張の日当/);
    await user.click(within(tcard('K-0018')).getByRole('button', { expanded: false }));
    const answer = within(tcard('K-0018')).getByRole('listitem', { name: '返事 A-0009' });
    expect(answer).toHaveTextContent('宿泊を伴う出張にだけ付きます。');
    expect(answer).toHaveTextContent('ベンダ・11/27（画面で書いた）');
    expect(answer).not.toHaveTextContent('答えになっていない');
    await user.click(within(tcard('K-0019')).getByRole('button', { expanded: false }));
    const open = within(tcard('K-0019')).getByRole('listitem', { name: '返事 A-0099' });
    expect(open).toHaveTextContent('海外は国ごとに違います。');
    expect(open).toHaveTextContent('答えになっていない');
    // timeline の返事と回答は、同じ回答の ID で 1 つにまとめる
    await openRoom(user, /申請の承認経路/);
    await user.click(within(tcard('K-0001')).getByRole('button', { expanded: false }));
    expect(within(tcard('K-0001')).getAllByRole('listitem', { name: '返事 A-0001' })).toHaveLength(1);
  });

  it('カードを開くとスレッド：送った日 → 相手の返事（原文）→ AI への依頼と答え → 返事から生まれた追加の質問（押すとそのカードへ）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    await user.click(within(tcard('K-0001')).getByRole('button', { expanded: false }));
    expect(within(tcard('K-0001')).getByRole('button', { expanded: true })).toBeInTheDocument();
    const q = tcard('K-0001');
    expect(q).toHaveTextContent('✓ 送った');
    const reply = within(q).getByRole('listitem', { name: '返事 A-0001' });
    expect(reply).toHaveTextContent('発注元');
    expect(reply).toHaveTextContent('Backlog QA-12〜13');
    expect(within(q).getByRole('listitem', { name: 'AI への依頼 Q-0002' })).toHaveTextContent(
      'この質問を、もっと短くして',
    );
    await user.click(within(q).getByRole('button', { name: /^追加の質問：課長代理は/ }));
    expect(within(tcard('K-0002')).getByRole('button', { expanded: true })).toBeInTheDocument();
    expect(within(tcard('K-0001')).getByRole('button', { expanded: false })).toBeInTheDocument();
  });

  it('「返事を貼る」は、その質問への返事に決まった欄をカードの中に開く（返事先を選ばない）', async () => {
    const user = userEvent.setup();
    const { server } = live(asked('I-002', ['K-0003', 'K-0005']));
    await openRoom(user, /交通費の自動計算/);
    await user.click(within(tcard('K-0005')).getByRole('button', { name: 'K-0005 の返事を貼る' }));
    const form = within(tcard('K-0005')).getByRole('form', { name: 'K-0005 の返事を貼る' });
    expect(within(form).getByRole('textbox')).toHaveFocus();
    expect(screen.queryByRole('combobox', { name: '返事先' })).toBeNull();
    const submit = within(form).getByRole('button', { name: '返事を貼る' });
    expect(submit).toBeDisabled();
    await user.type(within(form).getByRole('textbox'), '定期区間は引きます。');
    await user.click(submit);
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0005', text: '定期区間は引きます。' }]);
    // 押し間違いは 5 秒の「元に戻す」で、いま貼った返事（次の取り込み）を取り消す
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.at(-1)).toEqual({
      op: 'withdraw_reply',
      intake: `T-${String(sampleView('live').intakes.length + 1).padStart(4, '0')}`,
    });
  });

  it('「…」の「追加で聞く」はその質問への追加。最後の「質問を足す」は新しい質問（聞く相手が複数なら、あとで決めるが既定）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    await cardMenu(user, 'K-0003', '追加で聞く');
    const more = within(tcard('K-0003')).getByRole('form', { name: 'K-0003 に追加で聞く' });
    expect(within(more).queryByRole('combobox', { name: '聞く相手' })).toBeNull();
    await user.type(within(more).getByRole('textbox', { name: '追加で聞くこと' }), '取り込みは自動ですか。');
    await user.click(within(more).getByRole('button', { name: '追加で聞く' }));
    await user.click(within(threads()).getByRole('button', { name: '質問を足す' }));
    const add = within(threads()).getByRole('form', { name: '質問を足す' });
    expect(within(add).getByRole('combobox', { name: '聞く相手' })).toHaveValue('');
    await user.selectOptions(within(add).getByRole('combobox', { name: '聞く相手' }), 'ベンダ');
    await user.type(within(add).getByRole('textbox', { name: '聞くこと' }), '料金はかかりますか。');
    await user.click(within(add).getByRole('button', { name: '質問を足す' }));
    expect(server.ops).toEqual([
      { op: 'ask_followup', issue: 'I-002', text: '取り込みは自動ですか。', item: 'K-0003' },
      { op: 'ask_followup', issue: 'I-002', text: '料金はかかりますか。', party: 'ベンダ' },
    ]);
  });

  it('質問を足す：社内を除いた聞く相手が 1 つなら、それが既定', async () => {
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
    await user.click(within(threads()).getByRole('button', { name: '質問を足す' }));
    expect(within(threads()).getByRole('combobox', { name: '聞く相手' })).toHaveValue('発注元');
  });

  it('畳んだ「やり取りの履歴」は時間順の吹き出し（見るだけ）。データの文字は文字のまま・改行を保つ', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /申請の承認経路/);
    await user.click(within(room()).getByText(/^やり取りの履歴/));
    expect(bubbles().map((b) => [b.getAttribute('aria-label'), b.dataset.side])).toEqual([
      ['わかってきたこと', 'ai'],
      ['こちらの質問 K-0001', 'us'],
      ['返事 A-0001', 'them'],
      ['こちらの質問 K-0002', 'us'],
      ['返事 A-0002', 'them'],
      ['メモ M-0001', 'me'],
      ['結論の案', 'ai'],
      ['AI のメッセージ', 'ai'],
    ]);
    expect(within(log()).queryByRole('button', { name: /確定|OK/ })).toBeNull();
    const memo = within(log()).getByText(/タグも文字のまま/);
    expect(memo.textContent).toBe('部長承認の件は、次の定例で念のため口頭でも確かめる。<b>タグも文字のまま</b>');
    expect(memo.querySelector('b')).toBeNull();
    expect(memo.querySelector('br')).not.toBeNull();
  });

  it('詳しく：右のシート 1 枚。頭はひとこと・状態の 1 行（結論の進み具合・期限。だれの番・次の一手はルームの頭だけ）・タグ。結論は要点の 1 行。経緯の節は無い', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    await user.click(within(room()).getByRole('button', { name: '詳しく' }));
    const sheet = screen.getByRole('dialog', { name: '申請の承認経路' });
    expect(within(sheet).queryByRole('tab')).toBeNull();
    const head = within(sheet).getByRole('region', { name: '概要' });
    expect(head).toHaveTextContent('経費の申請を、だれが何段で承認するか。');
    expect(head).toHaveTextContent(/結論の案.*期限：2026-12-10/);
    expect(head).not.toHaveTextContent(/あなたの番|次：/);
    expect(head).not.toHaveTextContent('ひとこと');
    expect(within(head).getByText('業務:承認')).toBeInTheDocument();
    expect(within(sheet).getByRole('region', { name: '結論と決まり' })).toHaveTextContent(
      '案：10 万円未満は課長の 1 段、10 万円以上は課長と部長の 2 段で承認する。',
    );
    // 節は同じ見出しの形で、空でないものだけ（根拠は見出しを押すと開く 1 つ）
    for (const name of ['関係する論点', '根拠'])
      expect(within(sheet).getByRole('region', { name })).toBeInTheDocument();
    // 論点の経緯は、ルームのやり取りの履歴だけで読む
    expect(within(sheet).queryByRole('region', { name: '経緯' })).toBeNull();
    expect(within(sheet).getAllByText(/根拠（\d+）/)).toHaveLength(1);
    expect(sheet).not.toHaveTextContent('I-001');
    await user.click(within(sheet).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('詳しく：空の節は出さない（結論も決まりも関係も経緯も無い論点）', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /立替金の振込日/);
    await user.click(within(room()).getByRole('button', { name: '詳しく' }));
    const sheet = screen.getByRole('dialog', { name: '立替金の振込日' });
    for (const name of ['結論と決まり', '関係する論点', '経緯'])
      expect(within(sheet).queryByRole('region', { name })).toBeNull();
    expect(within(sheet).getByRole('region', { name: '根拠' })).toBeInTheDocument();
    expect(sheet).not.toHaveTextContent('ありません');
  });

  it('確定した論点：頭は結論の進み具合だけ（やることなし・次：確定 を出さない）。決まりの箇条。変化の記録はやり取りの履歴の最後に、日ごとに、頭の自分の題を外して 8 件ずつ', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    const at = (d: Date, minutes: number) => new Date(d.getTime() - minutes * 60_000).toISOString();
    const log = [
      { at: at(yesterday, 30), by: 'ai' as const, text: 'I-004「領収書の電子保存」を足した', round: 1 },
      ...Array.from({ length: 8 }, (_, n) => ({
        at: at(yesterday, 20 - n),
        by: 'ai' as const,
        text: `I-004「領収書の電子保存」に札「stale」を付けた：${n}`,
        round: 2,
      })),
      {
        at: at(today, 1),
        by: 'human' as const,
        text: 'I-004「領収書の電子保存」の結論を確定した：「電子で保存」',
        round: 3,
      },
    ];
    renderApp({ view: { ...view, issues: view.issues.map((i) => (i.id === 'I-004' ? { ...i, log } : i)) } });
    await openRoom(user, /領収書の電子保存/);
    const roomLine = screen.getByRole('heading', { level: 2, name: '領収書の電子保存' }).parentElement as HTMLElement;
    expect(roomLine).toHaveTextContent('確定');
    expect(roomLine).not.toHaveTextContent(/やることなし|次：/);
    await user.click(within(room()).getByRole('button', { name: '詳しく' }));
    const sheet = screen.getByRole('dialog', { name: '領収書の電子保存' });
    const head = within(sheet).getByRole('region', { name: '概要' });
    expect(head).toHaveTextContent('確定');
    expect(head).not.toHaveTextContent(/やることなし|次：/);
    const settled = within(sheet).getByRole('region', { name: '結論と決まり' });
    // 確定した結論を決まりに分けたあとは、決まりだけ（同じことを 2 回言わない）
    expect(within(settled).getAllByText(/領収書は電子で保存し、紙の原本は 1 か月で破棄する。/)).toHaveLength(1);
    expect(within(settled).getByRole('list', { name: '決まり' })).toHaveTextContent(/確定・発注元と合意/);
    expect(settled).not.toHaveTextContent('D-0001');
    await user.click(within(sheet).getByRole('button', { name: '閉じる' }));
    await user.click(within(room()).getByText(/^やり取りの履歴/));
    await user.click(within(room()).getByText('この論点の変化の記録（10）'));
    const history = within(room()).getByText('この論点の変化の記録（10）').closest('details') as HTMLElement;
    expect(
      within(history)
        .getAllByRole('heading', { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(['今日', '昨日']);
    const rounds = within(history).getAllByRole('listitem', { name: /^往復/ });
    expect(rounds[0]).toHaveTextContent(/あなた.*結論を確定した：「電子で保存」/);
    expect(history).not.toHaveTextContent('I-004');
    expect(history).not.toHaveTextContent('の結論を');
    // 新しい 8 件（今日の 1 件と、往復 2 の新しい 7 件）。残りは「さらに」
    expect(within(history).getAllByText(/^札「stale」を付けた/)).toHaveLength(7);
    await user.click(within(history).getByRole('button', { name: 'さらに 2 件' }));
    expect(within(history).getAllByText(/^札「stale」を付けた/)).toHaveLength(8);
    expect(history).toHaveTextContent('論点を足した');
    expect(within(history).queryByRole('button', { name: /^さらに/ })).toBeNull();
  });

  it('直す：頭の「直す」のシートで、題・期限を 1 つの保存で送る。質問は 1 行ずつ、開いて状態を直す。保留', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    // 題の横の「直す」（文のカードの「直す」より先に並ぶ）
    await user.click(within(room()).getAllByRole('button', { name: '直す' })[0] as HTMLElement);
    const sheet = screen.getByRole('dialog', { name: '交通費の自動計算（直す）' });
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

  it('札はルームの頭（結論の上）に札ごとに 1 行：名前・何をすればよいか・説明。関係する質問を押すとそのカードへ', async () => {
    const user = userEvent.setup();
    live();
    await openRoom(user, /交通費の自動計算/);
    const flags = within(room()).getByRole('region', { name: '手当てが要ること' });
    expect(flags.compareDocumentPosition(threads()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // だれ待ち不明は質問のカードが出す（ここでは 2 回出さない）
    const row = within(flags).getByRole('listitem', { name: '札 食い違い' });
    // 見本は新しい方を採ったあと（置き換える結論を待つ）：どちらを採るかのボタンは無い
    expect(row).toHaveTextContent('新しい方を採った（置き換える結論を待つ）');
    expect(row).toHaveTextContent('新しい方を採りました。今の決まりを置き換える結論の案を確定すると、決着します。');
    expect(row).not.toHaveTextContent('D-0002');
    expect(within(row).queryByRole('button', { name: '新しい方を採る' })).toBeNull();
    expect(row).toHaveTextContent('打合せのメモと要件定義書で、算出の方法が食い違う');
    await user.click(within(row).getByRole('button', { name: /交通費の金額/ }));
    expect(within(tcard('K-0004')).getByRole('button', { expanded: true })).toBeInTheDocument();
  });

  it('食い違いの札の行：「どちらを採るか決める」の下に、ぶつかっている決まりと相手の回答（質問は 1 回だけ）。取り消した返事の回答は印', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    live({
      ...view,
      issues: view.issues.map((i) =>
        i.conflict?.answer
          ? { ...i, conflict: { ...i.conflict, answer: { ...i.conflict.answer, withdrawn: true } } }
          : i,
      ),
    });
    await openRoom(user, /交通費の自動計算/);
    const row = within(room()).getByRole('listitem', { name: '札 食い違い' });
    const sides = within(row).getByRole('list', { name: '食い違っているもの' });
    const [fact, answer] = within(sides).getAllByRole('listitem');
    expect(fact).toHaveTextContent('交通費は、経路検索の最も安い経路の運賃で計算する。');
    expect(fact).not.toHaveTextContent('D-0002');
    expect(answer).toHaveTextContent('交通費は経路検索の結果を使いたい');
    expect(answer).toHaveTextContent('取り消した返事');
    expect(within(row).getAllByRole('button', { name: /交通費の金額/ })).toHaveLength(1);
  });

  /** 見本の食い違い（I-002）を、人がどちらを採るか決める前（pending）にする */
  function pendingConflict(): View {
    const view = sampleView('live');
    return {
      ...view,
      issues: view.issues.map((i) =>
        i.conflict ? { ...i, conflict: { ...i.conflict, stage: 'pending' as const } } : i,
      ),
    };
  }

  it('食い違い（決める前）：頭に今の決まり ↔ 新しい方（根拠つき）と、同じ重さの 2 つのボタン（どちらも塗らず、ルームのほかも塗らない）', async () => {
    const user = userEvent.setup();
    live(pendingConflict());
    await openRoom(user, /交通費の自動計算/);
    const row = within(room()).getByRole('listitem', { name: '札 食い違い' });
    expect(row).toHaveTextContent('どちらを採るか決める');
    const [old, fresh] = within(within(row).getByRole('list', { name: '食い違っているもの' })).getAllByRole('listitem');
    expect(old).toHaveTextContent('今の決まり');
    expect(fresh).toHaveTextContent('新しい方：相手の回答');
    expect(within(row).getByText(/根拠（1）/)).toBeInTheDocument();
    const take = within(row).getByRole('button', { name: '新しい方を採る' });
    const keep = within(row).getByRole('button', { name: '今の決まりのままにする' });
    expect(take.className).toBe(keep.className);
    expect(primaries(room())).toHaveLength(0);
  });

  it('食い違い：「新しい方を採る」「今の決まりのままにする」は resolve_conflict。5 秒の「元に戻す」で undo_conflict', async () => {
    const user = userEvent.setup();
    for (const [name, take, said] of [
      ['新しい方を採る', 'new', '新しい方を採りました'],
      ['今の決まりのままにする', 'keep', '今の決まりのままにしました'],
    ] as const) {
      const { server, unmount } = live(pendingConflict());
      await openRoom(user, /交通費の自動計算/);
      await user.click(within(room()).getByRole('button', { name }));
      const undo = screen.getByRole('status');
      expect(undo).toHaveTextContent(said);
      await user.click(within(undo).getByRole('button', { name: '元に戻す' }));
      expect(server.ops).toEqual([
        { op: 'resolve_conflict', issue: 'I-002', take },
        { op: 'undo_conflict', issue: 'I-002' },
      ]);
      unmount();
    }
  });

  it('質問のカードの札（題の下）：聞く相手を選ぶ欄が無いときだけ「だれ待ち不明」、前提が古いはいつでも。どれもルームで 1 回だけ', async () => {
    const user = userEvent.setup();
    const base = withParty('K-0003', null);
    const { unmount } = live(
      withFlags(base, 'I-002', {
        items: {
          'K-0003': [flag('no_owner', '確認先が決まっていません', ['K-0003'])],
          'K-0016': [flag('outdated', '根拠の引用が資料の今の版にありません', ['K-0016'])],
        },
      }),
    );
    await openRoom(user, /交通費の自動計算/);
    // 聞く相手を選ぶ欄があれば札は無し（案でも、AI が書く前の質問でも欄を出す）
    for (const item of ['K-0003', 'K-0005']) {
      expect(within(tcard(item)).getByRole('combobox', { name: `${item} の聞く相手` })).toBeInTheDocument();
      expect(flagNames(tcard(item))).toEqual([]);
    }
    expect(flagNames(tcard('K-0016'))).toEqual(['前提が古い']);
    expect(within(room()).queryAllByText('だれ待ち不明')).toHaveLength(0);
    unmount();
    // 見るだけの画面では欄を出さないので札
    renderApp({ view: sampleView('static') });
    await openRoom(user, /交通費の自動計算/);
    expect(flagNames(tcard('K-0005'))).toEqual(['だれ待ち不明']);
    expect(within(room()).getAllByText('だれ待ち不明')).toHaveLength(1);
  });

  it('見直しの論点の「前提が古い」は見直しの理由に入るので、見直しの 1 行にまとめる（ID は押せる）。札が無ければ何も出さない', async () => {
    const user = userEvent.setup();
    const view = withFlags(sampleView('live'), 'I-001', {
      autoFlags: [
        flag('outdated', '根拠の引用が資料の今の版にありません', ['K-0001']),
        flag('review', '根拠の引用が資料の今の版にない（K-0001）'),
      ],
      items: { 'K-0001': [flag('outdated', '根拠の引用が資料の今の版にありません', ['K-0001'])] },
    });
    live(view);
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    expect(flagNames(within(list()).getByRole('button', { name: /申請の承認経路/ }))).toEqual(['見直し']);
    await user.click(within(list()).getByRole('button', { name: /申請の承認経路/ }));
    const row = within(within(room()).getByRole('region', { name: '手当てが要ること' })).getByRole('listitem');
    expect(row).toHaveAttribute('aria-label', '札 見直し');
    const link = within(row).getByRole('link', { name: /^「金額によって、承認の段数は/ });
    expect(link).toHaveAttribute('title', 'K-0001');
    expect(row).not.toHaveTextContent('K-0001');
    expect(flagNames(tcard('K-0001'))).toEqual(['前提が古い']);
    await user.click(within(list()).getByRole('button', { name: /領収書の電子保存/ }));
    expect(within(room()).queryByRole('region', { name: '手当てが要ること' })).toBeNull();
  });
});

describe('AI に頼む', () => {
  it('ルームの右に常設。この論点への頼みと答え・メモを古い順に。答え待ちは「AI の番」', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /申請の承認経路/);
    const entries = within(aiPanel()).getAllByRole('listitem');
    expect(entries.map((e) => e.getAttribute('aria-label'))).toEqual(['メモ M-0001', '頼み Q-0001', '頼み Q-0002']);
    expect(entries[1]).toHaveTextContent('10 万円ちょうどは 2 段と読める');
    expect(entries[2]).toHaveTextContent('AI の番：依頼に応える');
  });

  it('カードの「AI に直してもらう」で、対象がその質問（札と ×）。Cmd/Ctrl+Enter で ask_ai、Enter だけは改行', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /交通費の自動計算/);
    await cardMenu(user, 'K-0003', 'AI に直してもらう');
    expect(within(aiPanel()).getByRole('button', { name: '対象 K-0003 を外す' })).toBeInTheDocument();
    const text = within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' });
    expect(text).toHaveFocus();
    await user.type(text, 'もっと短く{Enter}選択肢つきで');
    expect(text).toHaveValue('もっと短く\n選択肢つきで');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(within(aiPanel()).getByRole('button', { name: '対象 K-0003 を外す' }));
    expect(within(aiPanel()).queryByRole('button', { name: /^対象/ })).toBeNull();
    await user.type(text, '質問を考えて');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(server.ops).toEqual([
      { op: 'ask_ai', issue: 'I-002', item: 'K-0003', text: 'もっと短く\n選択肢つきで' },
      { op: 'ask_ai', issue: 'I-002', item: null, text: '質問を考えて' },
    ]);
  });

  it('対象を「全体」にすると、論点に結ばない頼み（全体の頼みと答え。変えたものの札で、その論点へ）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    // ルームでヘッダの「AI に頼む」を押すと、対象が全体に替わる
    await user.click(screen.getByRole('button', { name: 'AI に頼む（全体）' }));
    expect(within(aiPanel()).getByRole('combobox', { name: '頼む対象' })).toHaveValue('all');
    expect(
      within(aiPanel())
        .getAllByRole('listitem')
        .map((e) => e.getAttribute('aria-label')),
    ).toEqual(['頼み Q-0003']);
    expect(within(aiPanel()).queryByRole('button', { name: 'メモとして残す' })).toBeNull();
    await user.type(within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' }), '抜けを探して');
    await user.click(within(aiPanel()).getByRole('button', { name: '頼む' }));
    expect(server.ops).toEqual([{ op: 'ask_ai', issue: null, item: null, text: '抜けを探して' }]);
    await user.click(within(aiPanel()).getByRole('button', { name: '交通費の自動計算' }));
    expect(within(room()).getByRole('heading', { level: 2, name: '交通費の自動計算' })).toBeInTheDocument();
    expect(within(aiPanel()).getByRole('combobox', { name: '頼む対象' })).toHaveValue('issue');
  });

  it('ルームの外の全体の AI に頼むも、同じ幅のつまみ（同じ覚えた幅）・同じ場所の定型の頼み（全体向け）。結論の案を頼むは無い', async () => {
    const user = userEvent.setup();
    live();
    await user.click(screen.getByRole('button', { name: 'AI に頼む（全体）' }));
    const sheet = () => screen.getByRole('complementary', { name: 'AI に頼む' });
    const handle = within(sheet()).getByRole('separator', { name: 'AI に頼む欄の幅' });
    handle.focus();
    expect(handle).toHaveAttribute('aria-valuenow', '360');
    await user.keyboard('{ArrowLeft}');
    // ルームの右の欄と同じ幅（--ai-w）を使う
    expect(sheet().style.getPropertyValue('--ai-w')).toBe('376px');
    expect(sheet()).toHaveTextContent('全体');
    await user.click(within(sheet()).getByRole('button', { name: 'まだ聞いていないことを教えて' }));
    expect(within(sheet()).getByRole('textbox', { name: 'AI に頼むこと' })).toHaveValue('まだ聞いていないことを教えて');
    expect(within(sheet()).queryByRole('button', { name: '結論の案を頼む' })).toBeNull();
  });

  it('「メモ」の切り替えをオンにすると、頼まずに memo で残す（オフに戻すと ask_ai。空なら送れない）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の上限額/);
    const toggle = within(aiPanel()).getByRole('button', { name: 'メモとして残す' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(within(aiPanel()).getByRole('button', { name: '頼む' })).toBeDisabled();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(within(aiPanel()).getByRole('button', { name: 'メモする' })).toBeDisabled();
    await user.type(within(aiPanel()).getByRole('textbox', { name: 'メモ' }), '次の定例で聞く');
    await user.click(within(aiPanel()).getByRole('button', { name: 'メモする' }));
    await user.click(toggle);
    await user.type(within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' }), '抜けを探して');
    await user.click(within(aiPanel()).getByRole('button', { name: '頼む' }));
    expect(server.ops).toEqual([
      { op: 'memo', issue: 'I-006', text: '次の定例で聞く' },
      { op: 'ask_ai', issue: 'I-006', item: null, text: '抜けを探して' },
    ]);
  });

  it('定型の頼みは押すと入力に入る。「結論の案を頼む」は request_conclusion（頼んだあとは、頼んだと出す）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /立替金の振込日/);
    await user.click(within(aiPanel()).getByRole('button', { name: 'この論点の質問を考えて' }));
    expect(within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' })).toHaveValue('この論点の質問を考えて');
    await user.click(within(aiPanel()).getByRole('button', { name: '結論の案を頼む' }));
    expect(server.ops).toEqual([{ op: 'request_conclusion', issue: 'I-003' }]);
    await openRoom(user, /申請の承認経路/);
    expect(within(aiPanel()).queryByRole('button', { name: '結論の案を頼む' })).toBeNull();
    await openRoom(user, /出張の日当/);
    expect(aiPanel()).toHaveTextContent('結論の案を頼みました');
  });

  it('書きかけは論点ごとに残る（別の論点へ移っても、開き直しても）。送ったら消える', async () => {
    const user = userEvent.setup();
    const memory = memoryResume();
    const server = fakeServer(sampleView('live'));
    const first = renderApp({ view: server.view, server, resume: memory });
    const text = () => within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' });
    await openRoom(user, /経費の科目の対応表/);
    await user.type(text(), '対応表の聞き方を');
    await user.click(within(list()).getByRole('button', { name: /出張の日当/ }));
    expect(text()).toHaveValue('');
    await user.click(within(list()).getByRole('button', { name: /経費の科目の対応表/ }));
    expect(text()).toHaveValue('対応表の聞き方を');
    // 開き直す（同じブラウザ）：開いていたルームと書きかけが戻る
    first.unmount();
    renderApp({ view: server.view, server, resume: memory });
    expect(text()).toHaveValue('対応表の聞き方を');
    await user.click(within(aiPanel()).getByRole('button', { name: '頼む' }));
    expect(server.ops).toEqual([{ op: 'ask_ai', issue: 'I-005', item: null, text: '対応表の聞き方を' }]);
    expect(memory.drafts.has('I-005')).toBe(false);
  });

  it('狭い幅では下から開くシート：ルームの「AI に頼む」で開き、Esc で閉じる。ほかの画面ではヘッダから（対象は全体）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /経費の上限額/);
    expect(aiPanel()).not.toHaveAttribute('data-open');
    await user.click(within(room()).getByRole('button', { name: 'AI に頼む' }));
    expect(aiPanel()).toHaveAttribute('data-open');
    expect(within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(aiPanel()).not.toHaveAttribute('data-open');
    await user.click(within(nav()).getByRole('button', { name: 'いま' }));
    await user.click(screen.getByRole('button', { name: 'AI に頼む（全体）' }));
    const sheet = screen.getByRole('complementary', { name: 'AI に頼む' });
    expect(sheet).toHaveAttribute('data-open');
    expect(sheet).toHaveTextContent('全体');
    await user.type(within(sheet).getByRole('textbox', { name: 'AI に頼むこと' }), '次は何？');
    await user.click(within(sheet).getByRole('button', { name: '頼む' }));
    await user.click(within(sheet).getByRole('button', { name: 'AI に頼む欄を閉じる' }));
    expect(screen.getByRole('complementary', { name: 'AI に頼む' })).not.toHaveAttribute('data-open');
    expect(server.ops).toEqual([{ op: 'ask_ai', issue: null, item: null, text: '次は何？' }]);
  });
});

describe('未分類の質問', () => {
  it('社内で決める質問は「社内で決めた答え」として書く（未分類の質問の画面でも）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await user.click(within(region('ほかのやること')).getByRole('button', { name: /社内で決めることがある/ }));
    const item = within(room()).getByRole('listitem', { name: '質問 K-0015' });
    await user.type(within(item).getByRole('textbox', { name: '社内で決めた答え' }), '要らない。PC だけ。');
    await user.click(within(item).getByRole('button', { name: '答えを残す' }));
    expect(server.ops).toEqual([{ op: 'write_reply', item: 'K-0015', text: '要らない。PC だけ。' }]);
  });

  it('未分類の質問の札は前提が古いだけ（聞く相手は未定と出しているので、だれ待ち不明は出さない）', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        unassigned: view.unassigned.map((i) =>
          i.id === 'K-0015'
            ? { ...i, autoFlags: [flag('outdated', '根拠の引用が資料の今の版にありません', ['K-0015'])] }
            : i,
        ),
      },
    });
    await user.click(within(nav()).getByRole('button', { name: '論点' }));
    await user.click(within(list()).getByRole('button', { name: /まだ論点に入っていない質問/ }));
    const item = (id: string) => within(room()).getByRole('listitem', { name: `質問 ${id}` });
    expect(item('K-0014')).toHaveTextContent('聞く相手は未定');
    expect(flagNames(item('K-0014'))).toEqual([]);
    expect(flagNames(item('K-0015'))).toEqual(['前提が古い']);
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

  it('新しいもの（開いたときの未読）は上に全文を開き、これまでのものは論点の札と頭 2 行で畳む（どちらも新しい順）', async () => {
    const user = userEvent.setup();
    live();
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    const dialog = screen.getByRole('dialog', { name: 'お知らせ' });
    const fresh = within(within(dialog).getByRole('region', { name: /^新しいメッセージ/ })).getAllByRole('listitem');
    expect(fresh.map((li) => li.getAttribute('aria-label')?.replace(/（.*/, ''))).toEqual([
      '申請の承認経路',
      '案件の全体',
    ]);
    expect(fresh[0]?.querySelector('details')).toHaveAttribute('open');
    expect(within(dialog).getByText('開いたので既読にしました')).toBeInTheDocument();
    const past = within(within(dialog).getByRole('region', { name: /^これまでのメッセージ/ })).getAllByRole('listitem');
    expect(past.map((li) => li.getAttribute('aria-label')?.replace(/（.*/, ''))).toEqual([
      '経費の科目の対応表',
      '案件の全体',
    ]);
    expect(past[0]?.querySelector('details')).not.toHaveAttribute('open');
    // 論点のあるメッセージだけに論点の名札（案件の全体には付けない）
    expect(past[0]?.querySelector('.msg-about')).toHaveTextContent('経費の科目の対応表');
    expect(past[1]?.querySelector('.msg-about')).toBeNull();
    // 畳んだ頭 2 行も、文の中の ID は題に読み替える
    expect(past[0]).toHaveTextContent('「科目を増やす予定はありますか。」は、発注元では答えられないかもしれません。');
    expect(past[0]).not.toHaveTextContent('K-0008');
  });

  it('同じ往復・同じ時刻に書いた 2 つのメッセージも、両方「新しい」に出す（既読にした view が返ってきても）', async () => {
    const user = userEvent.setup();
    const errors = vi.spyOn(console, 'error');
    const sample = sampleView('live');
    const read = sample.messages.map((m) => ({ ...m, read: true }));
    const twin = { at: '2026-12-01T01:00:00.000Z', round: 8, read: false, issue: null, item: null };
    const view = {
      ...sample,
      messages: [...read, { ...twin, text: '1 つ目の知らせ。' }, { ...twin, text: '2 つ目の知らせ。' }],
    };
    const server = fakeServer(view);
    renderApp({ view, server });
    server.view = { ...view, messages: view.messages.map((m) => ({ ...m, read: true })) };
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    expect(server.ops).toEqual([{ op: 'read_messages' }]);
    const fresh = within(screen.getByRole('region', { name: /^新しいメッセージ/ })).getAllByRole('listitem');
    expect(fresh.map((li) => li.textContent)).toEqual([
      expect.stringContaining('2 つ目の知らせ。'),
      expect.stringContaining('1 つ目の知らせ。'),
    ]);
    expect(within(screen.getByRole('region', { name: /^これまでのメッセージ/ })).getAllByRole('listitem')).toHaveLength(
      read.length,
    );
    expect(errors.mock.calls.flat().join('\n')).not.toMatch(/same key/);
    errors.mockRestore();
  });

  it('対象の論点があれば「ルームで見る」でそのルームへ。開くとダイアログを閉じ、未読を既読にする', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    expect(server.ops).toEqual([{ op: 'read_messages' }]);
    await user.click(
      within(screen.getByRole('dialog')).getAllByRole('button', { name: 'ルームで見る' })[0] as HTMLElement,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(room()).getByRole('heading', { level: 2, name: '申請の承認経路' })).toBeInTheDocument();
  });

  it('畳んだメッセージは頭を押すと全文。対象の質問があれば、その論点のその質問のカードを開いて出す', async () => {
    const user = userEvent.setup();
    live();
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    const past = within(screen.getByRole('region', { name: /^これまでのメッセージ/ })).getAllByRole('listitem')[0];
    if (!past) throw new Error('これまでのメッセージが無い');
    await user.click(within(past).getByText('経費の科目の対応表'));
    expect(past.querySelector('details')).toHaveAttribute('open');
    await user.click(within(past).getByRole('button', { name: 'ルームで見る' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の科目の対応表' })).toBeInTheDocument();
    expect(within(tcard('K-0008')).getByRole('button', { expanded: true })).toBeInTheDocument();
  });

  it('未読が無ければ数を出さず、新しいメッセージの節ごと出さない。メッセージが無ければ、まだ無いことと届き方を書く', async () => {
    const user = userEvent.setup();
    const sample = sampleView('live');
    const read = { ...sample, messages: sample.messages.map((m) => ({ ...m, read: true })) };
    const { unmount } = renderApp({ view: read, server: fakeServer(read) });
    await user.click(screen.getByRole('button', { name: 'お知らせ' }));
    expect(within(screen.getByRole('dialog')).queryByText(/新しいメッセージ/)).toBeNull();
    expect(within(screen.getByRole('dialog')).getByText('これまでのメッセージ')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^新しいメッセージ/ })).toBeNull();
    unmount();

    renderApp({ view: { ...sampleView('static'), messages: [] } });
    await user.click(screen.getByRole('button', { name: 'お知らせ' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/AI からのメッセージは、まだありません/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('region', { name: /メッセージ/ })).toBeNull();
  });

  it('外側（背面）を押すと閉じる。中を押しても閉じない', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('heading', { level: 2 }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // 背面を押すと、dialog 自身に、その枠の外の位置で届く（jsdom の枠は 0×0）
    fireEvent.click(dialog, { clientX: 10, clientY: 10 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('本文の質問の ID（K-…）は、題に読み替えて（ID は出さない）、その質問のある論点を、その質問のカードを開いて出す', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    const link = within(screen.getByRole('dialog')).getByRole('link', { name: /^「立替金の振込の回数/ });
    expect(link).toHaveAttribute('title', 'K-0006');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('K-0006');
    await user.click(link);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(room()).getByRole('heading', { level: 2, name: '立替金の振込日' })).toBeInTheDocument();
    expect(within(tcard('K-0006')).getByRole('button', { expanded: true })).toBeInTheDocument();
  });

  it('頭の切り替えで「メッセージ」と「変化の記録」。新しいものの数の札。記録は往復ごとに、新しい往復に印、論点は題のリンク', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    renderApp({ view, seen: memorySeen(view.project, 5), server: fakeServer(view) });
    expect(screen.queryByRole('region', { name: '変化の記録' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'お知らせ（未読 2 件）' }));
    const dialog = screen.getByRole('dialog');
    const messages = within(dialog).getByRole('button', { name: 'メッセージ（新しい 2 件）' });
    const changes = within(dialog).getByRole('button', { name: '変化の記録（新しい 2 件）' });
    expect(messages).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByRole('region', { name: '変化の記録' })).toBeNull();
    await user.click(changes);
    expect(changes).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByRole('region', { name: /^新しいメッセージ/ })).toBeNull();
    const record = within(dialog).getByRole('region', { name: '変化の記録' });
    expect(within(within(record).getByRole('listitem', { name: '往復 7' })).getByText('新しい')).toBeInTheDocument();
    expect(within(within(record).getByRole('listitem', { name: '往復 5' })).queryByText('新しい')).toBeNull();
    const link = within(record).getByRole('link', { name: '「申請の承認経路」' });
    expect(link).toHaveAttribute('title', 'I-001');
    // 記録に書いてあった「題」は、リンクの題と 2 度並ばない。ID は出さない
    expect(within(record).getByRole('listitem', { name: '往復 7' })).not.toHaveTextContent(
      '「申請の承認経路」「申請の承認経路」',
    );
    expect(record).not.toHaveTextContent(/\b[IKADLT]-\d{3,4}\b/);
    await user.click(link);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(room()).getByRole('heading', { level: 2, name: '申請の承認経路' })).toBeInTheDocument();
  });

  describe('日ごとの見出しと「さらに n 件」', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 10, 22, 18, 0));
    });
    afterEach(() => vi.useRealTimers());

    it('これまでのメッセージは日ごとの見出し（今日・昨日・11/20）の下に時刻だけ。最後の「さらに n 件」で次の 10 件を足す（少なく見るは無い）', async () => {
      const user = userEvent.setup();
      const sample = sampleView('static');
      const days = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 22];
      const messages = days.map((d, i) => ({
        at: new Date(2026, 10, d, 9, i).toISOString(),
        round: i,
        text: `${d} 日の知らせ（${i}）`,
        read: true,
        issue: null,
        item: null,
      }));
      renderApp({ view: { ...sample, messages } });
      await user.click(screen.getByRole('button', { name: 'お知らせ' }));
      const past = within(screen.getByRole('dialog')).getByRole('region', { name: /^これまでのメッセージ/ });
      const headings = () =>
        within(past)
          .getAllByRole('heading', { level: 4 })
          .map((h) => h.textContent);
      expect(headings()).toEqual(['今日', '昨日', '11/20', '11/19', '11/18', '11/17', '11/16', '11/15', '11/14']);
      expect(within(past).getAllByRole('listitem')).toHaveLength(10);
      expect(within(past).getAllByRole('listitem')[0]).toHaveTextContent('09:13');
      expect(within(past).queryByRole('button', { name: /少なく/ })).toBeNull();
      await user.click(within(past).getByRole('button', { name: 'さらに 4 件' }));
      expect(within(past).getAllByRole('listitem')).toHaveLength(14);
      expect(headings().slice(-4)).toEqual(['11/13', '11/12', '11/11', '11/10']);
      expect(within(past).queryByRole('button', { name: /^さらに/ })).toBeNull();
    });

    it('変化の記録も日ごとの見出しの下に往復を並べ、5 往復ずつ「さらに n 件」で足す', async () => {
      const user = userEvent.setup();
      const sample = sampleView('static');
      const recent = [7, 6, 5, 4, 3, 2, 1].map((n) => ({
        n,
        by: n % 2 === 0 ? ('human' as const) : ('ai' as const),
        at: new Date(2026, 10, 15 + n, 10, 0).toISOString(),
        message: null,
        changes: [`往復 ${n} の変化`],
      }));
      renderApp({ view: { ...sample, recent } });
      await user.click(screen.getByRole('button', { name: /^お知らせ/ }));
      await user.click(screen.getByRole('button', { name: /^変化の記録/ }));
      const record = screen.getByRole('region', { name: '変化の記録' });
      expect(
        within(record)
          .getAllByRole('heading', { level: 3 })
          .map((h) => h.textContent),
      ).toEqual(['今日', '昨日', '11/20', '11/19', '11/18']);
      expect(within(within(record).getByRole('listitem', { name: '往復 6' })).getByText('あなた')).toBeInTheDocument();
      await user.click(within(record).getByRole('button', { name: 'さらに 2 件' }));
      expect(within(record).getByRole('listitem', { name: '往復 1' })).toHaveTextContent('往復 1 の変化');
      expect(within(record).queryByRole('button', { name: /^さらに/ })).toBeNull();
    });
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
    await user.click(within(tcard('K-0006')).getByRole('button', { expanded: false }));
    expect(tcard('K-0006')).toHaveTextContent(question);
    expect(within(tcard('K-0006')).getByRole('listitem', { name: '返事 A-0004' })).toHaveTextContent(reply);
  });
});

describe('AI の状態（ヘッダの印 1 か所）', () => {
  // ベル（お知らせ）と見分ける：状態の全文で始まるボタン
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
    // 中身の ID は題に読み替える（ID は title に）
    expect(within(pop).getByTitle('K-0005').parentElement).toHaveTextContent(/^「.+」\s?の確認先を「ベンダ」にした$/);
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

    server.view = { ...server.view, ai: { live: false }, inbox: { count: 0, changes: [], issues: [] } };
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
    await user.click(
      within(within(room()).getByRole('region', { name: '結論' })).getByRole('button', { name: '確定する' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('I-001 は見つかりません');
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('決まったこと', () => {
  /** 決まったことの一覧（論点ごとのまとまり）と、まとまりの名前（題。論点なしは「論点なし」） */
  const settled = () => screen.getByRole('list', { name: '決まったことの一覧' });
  const groupNames = () => [...settled().children].map((li) => li.getAttribute('aria-label'));
  const factRow = (id: string) => within(settled()).getByRole('listitem', { name: `決まり ${id}` });
  const openKnowledge = (user: UserEvent) => user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
  /** 「絞り込む」を出す見本：置き換え済みの決まり（D-0003 の写し）を 6 件足して 10 件を超える（有効・候補・見直し中の数は変えない） */
  const manyFacts = (view: View = sampleView('static')): View => {
    const old = view.facts.find((f) => f.id === 'D-0003') as ViewFact;
    const copies = Array.from({ length: 6 }, (_, i) => ({ ...old, id: factIdOf(`D-01${i + 10}`) }));
    return { ...view, facts: [...view.facts, ...copies] };
  };
  /** 図を出す見本：確定した論点を 3 つにする（出張の日当 I-008 も確定） */
  const settledThree = (view: View = sampleView('static')): View => ({
    ...view,
    issues: view.issues.map((i) => (i.id === 'I-008' ? { ...i, phase: 'settled' as const } : i)),
  });
  const openFilter = (user: UserEvent) => user.click(screen.getByRole('button', { name: /^絞り込む/ }));

  it('決まりが 10 件以下なら「絞り込む」を出さない（候補・見直し中は、それを見る札で分かる）。超えたら「絞り込む」1 つに畳み、条件の数と「条件を外す」', async () => {
    const user = userEvent.setup();
    const { unmount } = renderApp({ view: sampleView('static') });
    await openKnowledge(user);
    expect(screen.queryByRole('button', { name: /^絞り込む/ })).toBeNull();
    expect(screen.queryByRole('group', { name: '決まりの状態' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: '区分で絞る' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '候補 1 件を見る' }));
    expect(groupNames()).toEqual(['論点なし']);
    // 絞り込み中は「条件：候補 ×」。外すと有効に戻る
    await user.click(screen.getByRole('button', { name: '条件「候補」を外す' }));
    expect(groupNames()).toEqual(['領収書の電子保存', '経費の上限額', '論点なし']);
    unmount();

    renderApp({ view: manyFacts() });
    await openKnowledge(user);
    const toggle = screen.getByRole('button', { name: '絞り込む' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('combobox', { name: '区分で絞る' })).toBeNull();
    await user.click(toggle);
    await user.selectOptions(screen.getByRole('combobox', { name: '区分で絞る' }), '今回対応');
    await user.selectOptions(screen.getByRole('combobox', { name: '合意の相手で絞る' }), '社内だけ');
    // 畳んでも、条件の数と条件の札で絞り込み中と分かる
    await user.click(screen.getByRole('button', { name: '絞り込む（条件 2）' }));
    expect(screen.queryByRole('combobox', { name: '区分で絞る' })).toBeNull();
    expect(groupNames()).toEqual(['論点なし']);
    expect(screen.getByRole('button', { name: '条件「区分 今回対応」を外す' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '条件を外す' }));
    expect(screen.getByRole('button', { name: '絞り込む' })).toBeInTheDocument();
  });

  it('図は、確定した論点が 3 つになるまで出さない（「一覧｜図」ごと。覚えた見せ方が図でも一覧）', async () => {
    const user = userEvent.setup();
    const { store, unmount } = renderApp({ view: sampleView('static') });
    act(() => store.getState().setKnowledgeView('map'));
    await openKnowledge(user);
    expect(screen.queryByRole('group', { name: '見せ方' })).toBeNull();
    expect(screen.getByRole('list', { name: '決まったことの一覧' })).toBeInTheDocument();
    unmount();
    renderApp({ view: settledThree() });
    await openKnowledge(user);
    expect(screen.getByRole('group', { name: '見せ方' })).toBeInTheDocument();
  });

  it('頭の「現状のまとめ」：前もって取らず、押したときに /api/report を取ってコピーする', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openKnowledge(user);
    expect(server.api.report).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '現状のまとめ' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown をコピー' }));
    expect(server.api.report).toHaveBeenCalledTimes(1);
    expect(await copied()).toBe(server.report);
    expect(screen.getByRole('button', { name: 'コピーしました' })).toBeVisible();
  });

  it('static では「現状のまとめ」「決まりを書く」を出さない', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openKnowledge(user);
    expect(screen.queryByRole('button', { name: '現状のまとめ' })).toBeNull();
    expect(screen.queryByRole('button', { name: '決まりを書く' })).toBeNull();
  });

  it('頭の「決まりを書く」：シートで書く。文と出どころが要る（押せない間はわけを出す）。書くと add_fact、シートを閉じて書いた行へ移り光らせる', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openKnowledge(user);
    await user.click(screen.getByRole('button', { name: '決まりを書く' }));
    const sheet = screen.getByRole('dialog', { name: '決まりを書く' });
    expect(sheet).toHaveTextContent('書いた決まりはすぐ有効になります。');
    const form = within(sheet).getByRole('form', { name: '決まりを書く' });
    const submit = within(form).getByRole('button', { name: '決まりを書く' });
    expect(within(form).getByRole('textbox', { name: '決まり' })).toHaveFocus();
    expect(form).toHaveTextContent('決まりと出どころを書くと押せます');
    // 確認先が 3 つなので、合意の相手の既定は社内だけ。区分の既定は先頭
    expect(within(form).getByRole('combobox', { name: '合意の相手' })).toHaveValue('');
    expect(within(form).getByRole('combobox', { name: '区分' })).toHaveValue('確定');
    await user.type(within(form).getByRole('textbox', { name: '決まり' }), '出張の日当は 1 日 3,000 円とする。');
    expect(submit).toBeDisabled();
    expect(form).toHaveTextContent('決まりと出どころを書くと押せます');
    await user.type(within(form).getByRole('textbox', { name: '出どころ' }), '12/02 の会議で口頭');
    await user.selectOptions(within(form).getByRole('combobox', { name: '合意の相手' }), '発注元');
    fireEvent.change(within(form).getByLabelText('合意した日'), { target: { value: '2026-12-02' } });
    await user.click(submit);
    expect(server.ops).toEqual([
      {
        op: 'add_fact',
        text: '出張の日当は 1 日 3,000 円とする。',
        source: '12/02 の会議で口頭',
        kind: '確定',
        agreedWith: '発注元',
        agreedAt: '2026-12-02',
      },
    ]);
    expect(screen.queryByRole('dialog', { name: '決まりを書く' })).toBeNull();
    const row = factRow('D-0011');
    expect(row).toHaveAttribute('data-lit');
    expect(row.scrollIntoView).toHaveBeenCalled();
  });

  it('「決まりを書く」のシートは Esc・閉じるで閉じ、何も送らない', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openKnowledge(user);
    await user.click(screen.getByRole('button', { name: '決まりを書く' }));
    await user.type(screen.getByRole('textbox', { name: '決まり' }), '書きかけ');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '決まりを書く' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '決まりを書く' }));
    await user.click(
      within(screen.getByRole('form', { name: '決まりを書く' })).getByRole('button', { name: '閉じる' }),
    );
    expect(screen.queryByRole('dialog', { name: '決まりを書く' })).toBeNull();
    // シートの右上の ×（閉じる）でも
    await user.click(screen.getByRole('button', { name: '決まりを書く' }));
    const sheet = screen.getByRole('dialog', { name: '決まりを書く' });
    await user.click(within(sheet).getAllByRole('button', { name: '閉じる' })[0] as HTMLElement);
    expect(screen.queryByRole('dialog', { name: '決まりを書く' })).toBeNull();
    expect(server.ops).toEqual([]);
  });

  it('論点ごとに、題・結論の要点 1 行・決まりの行（文の下に区分・合意・外部の番号・ID）。決まりがまだの確定した論点は結論。最後に論点なし', async () => {
    const user = userEvent.setup();
    // 領収書の電子保存（I-004）の決まり（D-0001）が無ければ、結論をそのまま出す
    const view = sampleView('static');
    renderApp({
      view: {
        ...view,
        facts: view.facts.filter((f) => f.id !== 'D-0001'),
        issues: view.issues.map((i) => (i.id === 'I-004' ? { ...i, counts: { ...i.counts, facts: 0 } } : i)),
      },
    });
    await openKnowledge(user);
    expect(groupNames()).toEqual(['領収書の電子保存', '経費の上限額', '論点なし']);
    const kept = within(settled()).getByRole('listitem', { name: '領収書の電子保存' });
    expect(kept.querySelector('.settled-text')).toHaveTextContent(
      '領収書は電子で保存し、紙の原本は 1 か月で破棄する。',
    );
    expect(within(kept).queryByRole('list')).toBeNull();
    const limit = within(settled()).getByRole('listitem', { name: '経費の上限額' });
    expect(limit.querySelector('.settled-gist')).toHaveTextContent('1 回の申請の上限は 3 万円とする。');
    expect(within(limit).getByRole('listitem', { name: '決まり D-0004' })).toHaveTextContent('確定・発注元と合意');
    // 置き換え済み・候補・却下は「有効」の一覧に出さない
    for (const id of ['D-0003', 'D-0005', 'D-0006']) {
      expect(within(settled()).queryByRole('listitem', { name: `決まり ${id}` })).toBeNull();
    }
    expect(factRow('D-0002')).toHaveTextContent('今回対応・社内だけ');
    expect(factRow('D-0002').querySelector('.warn-text')).toBeNull();
    expect(factRow('D-0002')).toHaveTextContent('REQ-0012');
    await user.click(within(limit).getByRole('button', { name: /経費の上限額/ }));
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の上限額' })).toBeInTheDocument();
  });

  it('決まりにだけ付いたタグも、タグの札に出す（件数つき）', async () => {
    const user = userEvent.setup();
    const view = manyFacts();
    renderApp({
      view: { ...view, facts: view.facts.map((f) => (f.id === 'D-0002' ? { ...f, tags: [...f.tags, '経路'] } : f)) },
    });
    await openKnowledge(user);
    await openFilter(user);
    const tag = screen.getByRole('button', { name: 'タグ 経路' });
    expect(tag).toHaveTextContent('1');
    await user.click(tag);
    expect(groupNames()).toEqual(['論点なし']);
  });

  it('見直し中の決まり：行に「見直し中」の印（押すと食い違いの論点のルーム）と、頭の札「見直し中 n」', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openKnowledge(user);
    await user.click(screen.getByRole('button', { name: '見直し中 1 件を見る' }));
    expect(groupNames()).toEqual(['論点なし']);
    const mark = within(factRow('D-0002')).getByRole('button', { name: '見直し中（「交通費の自動計算」のルームへ）' });
    expect(factRow('D-0002')).not.toHaveTextContent(/\b[ID]-\d{3,4}\b/);
    await user.click(mark);
    expect(room()).toHaveTextContent('交通費の自動計算');
  });

  it('状態（有効・候補・置き換え済み。件数つき。0 件は出さない）は 1 つ選ぶ。区分・相手（社内だけも）・タグ・文字で絞り、「条件を外す」で戻す', async () => {
    const user = userEvent.setup();
    renderApp({ view: manyFacts() });
    await openKnowledge(user);
    await openFilter(user);
    const shows = screen.getByRole('group', { name: '決まりの状態' });
    const show = (name: string) => within(shows).getByRole('button', { name: new RegExp(`^${name}`) });
    expect(show('有効')).toHaveAttribute('aria-pressed', 'true');
    expect([...shows.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      '有効3',
      '見直し中1',
      '候補1',
      '置き換え済み7',
    ]);
    await user.click(show('置き換え済み'));
    expect(show('有効')).toHaveAttribute('aria-pressed', 'false');
    expect(groupNames()).toEqual(['経費の上限額']);
    expect(factRow('D-0003')).toBeInTheDocument();
    await user.click(show('有効'));
    await user.selectOptions(screen.getByRole('combobox', { name: '合意の相手で絞る' }), '社内だけ');
    expect(groupNames()).toEqual(['論点なし']);
    await user.click(screen.getByRole('button', { name: '条件「合意 社内だけ」を外す' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '区分で絞る' }), '今回対応');
    expect(groupNames()).toEqual(['論点なし']);
    await user.click(screen.getByRole('button', { name: '条件「区分 今回対応」を外す' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '合意の相手で絞る' }), '発注元');
    expect(groupNames()).toEqual(['領収書の電子保存', '経費の上限額']);
    // 今の札で出るもののあるタグだけ（件数つき。押しても行き止まりにならない）
    for (const t of screen.getAllByRole('button', { name: /^タグ / })) expect(t.textContent).toMatch(/\d$/u);
    await user.click(screen.getByRole('button', { name: 'タグ 法令:電子帳簿保存法' }));
    expect(groupNames()).toEqual(['領収書の電子保存']);
    await user.click(screen.getByRole('button', { name: '条件を外す' }));
    await user.type(screen.getByRole('searchbox', { name: '決まったことを文字で探す' }), '上限');
    expect(groupNames()).toEqual(['経費の上限額']);
  });

  it('決まりの行を押すと、その場で根拠・置き換えの履歴（新しい順）・「ルームで見る」', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openKnowledge(user);
    const row = factRow('D-0004');
    await user.click(within(row).getByRole('button', { expanded: false }));
    expect(within(row).getByText('根拠（1）')).toBeInTheDocument();
    const history = within(row).getByRole('list', { name: 'D-0004 の置き換えの履歴' });
    expect([...history.children].map((li) => [li.textContent, li.getAttribute('title')])).toEqual([
      ['1 回の申請の上限は 5 万円とする（交通費は含めない）。（有効）', 'D-0004'],
      ['1 回の申請の上限は 3 万円とする。（置き換え済み）', 'D-0003'],
    ]);
    // 論点なしの決まりには、ルームが無い
    await user.click(within(factRow('D-0002')).getByRole('button', { expanded: false }));
    expect(within(factRow('D-0002')).queryByRole('button', { name: /ルームで見る/ })).toBeNull();
    await user.click(within(row).getByRole('button', { name: /ルームで見る/ }));
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の上限額' })).toBeInTheDocument();
  });

  it('有効な決まりの「…」：直す（文・区分・合意。edit_fact）・決まりを取り消す（理由。retire_fact）', async () => {
    const user = userEvent.setup();
    const { server } = live(manyFacts(sampleView('live')));
    await openKnowledge(user);
    await user.click(within(factRow('D-0004')).getByRole('button', { name: 'D-0004 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '直す' }));
    const edit = within(factRow('D-0004')).getByRole('form', { name: 'D-0004 を直す' });
    const text = within(edit).getByRole('textbox', { name: '決まりの文' });
    await user.clear(text);
    await user.type(text, '1 回の申請の上限は 5 万円とする。');
    await user.selectOptions(within(edit).getByRole('combobox', { name: '区分' }), '進める前提');
    await user.selectOptions(within(edit).getByRole('combobox', { name: '合意' }), '社内だけ');
    await user.click(within(edit).getByRole('button', { name: '直す' }));
    await user.click(within(factRow('D-0001')).getByRole('button', { name: 'D-0001 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '決まりを取り消す' }));
    const retire = within(factRow('D-0001')).getByRole('form', { name: '決まりを取り消す' });
    await user.type(within(retire).getByRole('textbox', { name: /^取り消す理由/ }), '原本は 3 か月残すことになった');
    await user.click(within(retire).getByRole('button', { name: '決まりを取り消す' }));
    expect(server.ops).toEqual([
      {
        op: 'edit_fact',
        fact: 'D-0004',
        text: '1 回の申請の上限は 5 万円とする。',
        kind: '進める前提',
        agreedWith: null,
      },
      { op: 'retire_fact', fact: 'D-0001', reason: '原本は 3 か月残すことになった' },
    ]);
    // 置き換え済みの決まりは直せない（「…」は別の論点へ移すだけ）
    await openFilter(user);
    await user.click(
      within(screen.getByRole('group', { name: '決まりの状態' })).getByRole('button', { name: /^置き換え済み/ }),
    );
    await user.click(within(factRow('D-0003')).getByRole('button', { name: 'D-0003 の操作' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['別の論点へ移す']);
  });

  it('決まりの「…」の「別の論点へ移す」：質問と同じ欄で、論点なし（どの論点にも入れない）も選べる。論点なしの決まりは「論点へ移す」（move_fact）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openKnowledge(user);
    await user.click(within(factRow('D-0004')).getByRole('button', { name: 'D-0004 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '別の論点へ移す' }));
    const move = within(factRow('D-0004')).getByRole('form', { name: 'D-0004 を移す' });
    const to = within(move).getByRole('combobox', { name: 'D-0004 を移す先' });
    // いる論点（経費の上限額）は選べない
    expect(within(to).queryByRole('option', { name: '経費の上限額' })).toBeNull();
    expect(within(move).getByRole('button', { name: '移す' })).toBeDisabled();
    await user.selectOptions(to, 'どの論点にも入れない');
    await user.click(within(move).getByRole('button', { name: '移す' }));
    expect(within(factRow('D-0004')).queryByRole('form', { name: 'D-0004 を移す' })).toBeNull();
    await user.click(within(factRow('D-0002')).getByRole('button', { name: 'D-0002 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '論点へ移す' }));
    const loose = within(factRow('D-0002')).getByRole('form', { name: 'D-0002 を移す' });
    expect(within(loose).queryByRole('option', { name: 'どの論点にも入れない' })).toBeNull();
    await user.selectOptions(within(loose).getByRole('combobox', { name: 'D-0002 を移す先' }), '出張の日当');
    await user.click(within(loose).getByRole('button', { name: '移す' }));
    // 閉じる：何も送らない
    await user.click(within(factRow('D-0001')).getByRole('button', { name: 'D-0001 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '別の論点へ移す' }));
    await user.click(
      within(within(factRow('D-0001')).getByRole('form', { name: 'D-0001 を移す' })).getByRole('button', {
        name: '閉じる',
      }),
    );
    expect(server.ops).toEqual([
      { op: 'move_fact', facts: ['D-0004'], issue: null },
      { op: 'move_fact', facts: ['D-0002'], issue: 'I-008' },
    ]);
  });

  it('札「候補」では、論点ごとに候補のまとまり（選んで決まりにする）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openKnowledge(user);
    await user.click(screen.getByRole('button', { name: '候補 1 件を見る' }));
    expect(groupNames()).toEqual(['論点なし']);
    const approve = within(settled()).getByRole('button', { name: '選んだ 1 件を決まりにする' });
    expect(approve).toHaveClass('primary');
    await user.click(approve);
    expect(server.ops).toEqual([{ op: 'approve_facts', facts: ['D-0005'] }]);
  });

  const mapView = async (user: UserEvent) => {
    await user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
    await user.click(within(screen.getByRole('group', { name: '見せ方' })).getByRole('button', { name: '図' }));
    return screen.getByRole('group', { name: /^つながりの図/ });
  };

  it('「一覧｜図」で切り替える（線が少なくても図を出す）。選んだ方をブラウザに覚える', async () => {
    const user = userEvent.setup();
    const { store } = renderApp({ view: settledThree() });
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

  it('「一覧｜図」は一覧でも図でも同じ部品・同じ並び（題 → 切り替え → 同じ説明）。状態の絞り込みは札で、切り替えと別の形', async () => {
    const user = userEvent.setup();
    renderApp({ view: manyFacts(settledThree()) });
    await user.click(within(nav()).getByRole('button', { name: '決まったこと' }));
    const head = () => screen.getByRole('heading', { name: '決まったこと' }).closest('header') as HTMLElement;
    const shape = () => [...head().children].map((el) => `${el.tagName}.${el.className}|${el.textContent}`);
    const views = screen.getByRole('group', { name: '見せ方' });
    const listShape = shape();
    expect(views.parentElement).toBe(head());
    await openFilter(user);
    expect(within(screen.getByRole('group', { name: '決まりの状態' })).getAllByRole('button')[0]).toHaveClass('chip');
    expect(screen.getByRole('group', { name: '決まりの状態' })).not.toHaveClass('segments');
    await user.click(within(views).getByRole('button', { name: '図' }));
    expect(screen.getByRole('group', { name: '見せ方' })).toBe(views);
    expect(shape()).toEqual(listShape);
  });

  it('図の点は ID の順に、結論の進み具合つきの名前（ID は出さない）で並ぶ。「確定だけ」で確定していない論点（とそのタグ）が消える', async () => {
    const user = userEvent.setup();
    renderApp({ view: settledThree() });
    const map = await mapView(user);
    const names = () =>
      within(map)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'));
    expect(names().slice(0, 3)).toEqual([
      '申請の承認経路（結論の案）',
      '交通費の自動計算（結論はまだ）',
      '立替金の振込日（結論はまだ）',
    ]);
    expect(names()).toContain('紙の領収書の原本保管（保留）');
    expect(names()).toContain('タグ 交通費 の論点を見る（2）');
    await user.click(screen.getByRole('button', { name: '確定だけ' }));
    expect(names().filter((n) => !n?.startsWith('タグ'))).toEqual([
      '領収書の電子保存（確定）',
      '経費の上限額（見直し）',
      '出張の日当（確定）',
    ]);
    expect(
      names()
        .filter((n) => n?.startsWith('タグ'))
        .sort(),
    ).toEqual(
      [
        'タグ 業務:保存 の論点を見る（1）',
        'タグ 金額 の論点を見る（1）',
        'タグ 法令:電子帳簿保存法 の論点を見る（1）',
        'タグ 交通費 の論点を見る（1）',
      ].sort(),
    );
  });

  it('論点の点を押す（Enter でも）と、ダイアログに中身（後ろの点は明るいまま）。閉じるとフォーカスは点へ。「ルームで見る」でルーム、戻るで図へ', async () => {
    const user = userEvent.setup();
    renderApp({ view: settledThree() });
    const map = await mapView(user);
    expect(screen.queryByRole('dialog')).toBeNull();
    const upper = within(map).getByRole('button', { name: '経費の上限額（見直し）' });
    upper.focus();
    await user.keyboard('{Enter}');
    const detail = () => screen.getByRole('dialog', { name: '経費の上限額' });
    expect(detail()).toHaveTextContent('1 回の申請の上限は 3 万円とする。');
    expect(upper).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(detail()).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(upper).toHaveFocus();

    await user.click(within(map).getByRole('button', { name: '領収書の電子保存（確定）' }));
    const saved = screen.getByRole('dialog', { name: '領収書の電子保存' });
    expect(saved).toHaveTextContent('領収書は電子で保存し、紙の原本は 1 か月で破棄する。');
    expect(within(saved).getByText('法令:電子帳簿保存法')).toBeInTheDocument();
    await user.click(within(saved).getByRole('button', { name: 'ルームで見る' }));
    expect(within(room()).getByRole('heading', { level: 2, name: '領収書の電子保存' })).toBeInTheDocument();
    act(() => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(screen.getByRole('group', { name: /^つながりの図/ })).toBeInTheDocument();
  });

  it('タグの点を押すと、その札で絞った論点の一覧へ', async () => {
    const user = userEvent.setup();
    renderApp({ view: settledThree() });
    const map = await mapView(user);
    await user.click(within(map).getByRole('button', { name: 'タグ 交通費 の論点を見る（2）' }));
    expect(rowIds()).toEqual(['I-002', 'I-008']);
    expect(within(list()).getByRole('button', { name: '条件「交通費」を外す' })).toBeInTheDocument();
  });

  it('拡大しても丸の大きさは変わらず、点の間だけが開く（図全体を拡大しない）', async () => {
    const user = userEvent.setup();
    renderApp({ view: settledThree() });
    const map = await mapView(user);
    const disc = (name: string) => {
      const c = within(map).getByRole('button', { name }).querySelector('.map-disc');
      return { x: Number(c?.getAttribute('cx')), y: Number(c?.getAttribute('cy')), r: c?.getAttribute('r') };
    };
    const a = '領収書の電子保存（確定）';
    const b = '経費の上限額（見直し）';
    const span = () => Math.hypot(disc(a).x - disc(b).x, disc(a).y - disc(b).y);
    const before = { r: [disc(a).r, disc(b).r], span: span() };
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: '拡大' }));
    expect([disc(a).r, disc(b).r]).toEqual(before.r);
    expect(span()).toBeCloseTo(before.span * 1.25 ** 3, 0);
    expect(map.querySelector('[transform]')).toBeNull();
  });
});

describe('決まりの候補・関係する決まり（ルーム・いま・質問）', () => {
  /** 見本の live の view に、領収書の電子保存（I-004）の決まりの候補を 2 件（1 件は D-0001 を置き換える・社内だけ）足す */
  function withCandidates(): View {
    const view = sampleView('live');
    const base = view.facts.find((f) => f.id === 'D-0001');
    if (!base) throw new Error('見本に D-0001 がありません');
    const candidate = (id: string, text: string, over: Partial<ViewFact> = {}): ViewFact => ({
      ...base,
      id: factIdOf(id),
      text,
      status: 'proposed',
      state: 'proposed',
      decidedAt: null,
      ...over,
    });
    return {
      ...view,
      facts: [
        ...view.facts,
        candidate('D-0007', '紙の原本は 3 か月で破棄する。', { supersedes: [factIdOf('D-0001')], agreedWith: null }),
        candidate('D-0008', '電子保存の対象は、領収書と請求書とする。'),
      ],
    };
  }
  const candidates = () => within(room()).getByRole('region', { name: '決まりの候補' });

  it('ルーム：結論のカードに決まったこと（n）。その下に候補のまとまり（既定は全部選ぶ）。選んだものだけ approve_facts、5 秒「元に戻す」で undo_facts', async () => {
    const user = userEvent.setup();
    const { server } = live(withCandidates());
    await openRoom(user, /領収書の電子保存/);
    const decided = within(within(room()).getByRole('region', { name: '結論' })).getByRole('list', {
      name: '決まったこと',
    });
    expect(decided).toHaveTextContent('領収書は電子で保存し、紙の原本は 1 か月で破棄する。');
    expect(within(room()).getByRole('region', { name: '結論' })).not.toHaveTextContent(/\bD-\d{4}\b/);
    expect(within(room()).getByRole('region', { name: '結論' })).toHaveTextContent('決まったこと（1）');
    expect(candidates()).toHaveTextContent('決まりの候補（2）');
    const replacing = within(candidates()).getByRole('listitem', { name: '候補 D-0007' });
    expect(replacing).toHaveTextContent('「領収書は電子で保存し、紙の原本は 1 か月で破棄する。」を置き換える');
    expect(replacing).not.toHaveTextContent(/\bD-\d{4}\b/);
    expect(replacing).toHaveTextContent('確定・社内だけ');
    expect(replacing.querySelector('.warn-text')).toBeNull();
    expect(primaries(room())).toHaveLength(1);
    await user.click(within(candidates()).getByRole('checkbox', { name: 'D-0008 を決まりにする' }));
    expect(candidates()).toHaveTextContent('選ばなかった 1 件は、候補のまま残ります');
    const approve = within(candidates()).getByRole('button', { name: '選んだ 1 件を決まりにする' });
    expect(approve).toHaveClass('primary');
    await user.click(approve);
    const undo = screen.getByRole('status');
    expect(undo).toHaveTextContent('決まりにしました');
    await user.click(within(undo).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'approve_facts', facts: ['D-0007'] },
      { op: 'undo_facts', facts: ['D-0007'] },
    ]);
  });

  it('候補の「直す」は文・区分・合意を edit_fact で、「…」の却下は理由と reject_fact で（直している間は主ボタンを枠に）', async () => {
    const user = userEvent.setup();
    const { server } = live(withCandidates());
    await openRoom(user, /領収書の電子保存/);
    await user.click(within(candidates()).getByRole('button', { name: 'D-0008 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '直す' }));
    const edit = within(candidates()).getByRole('form', { name: 'D-0008 を直す' });
    expect(within(candidates()).getByRole('button', { name: '選んだ 2 件を決まりにする' })).not.toHaveClass('primary');
    await user.type(within(edit).getByRole('textbox', { name: '決まりの文' }), '（紙は除く）');
    await user.selectOptions(within(edit).getByRole('combobox', { name: '合意' }), 'ベンダ');
    await user.click(within(edit).getByRole('button', { name: '直す' }));
    await user.click(within(candidates()).getByRole('button', { name: 'D-0007 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '却下' }));
    const reject = within(candidates()).getByRole('form', { name: '却下する' });
    await user.type(within(reject).getByRole('textbox'), '3 か月ではない');
    await user.click(within(reject).getByRole('button', { name: '却下する' }));
    expect(server.ops).toEqual([
      {
        op: 'edit_fact',
        fact: 'D-0008',
        text: '電子保存の対象は、領収書と請求書とする。（紙は除く）',
        kind: '確定',
        agreedWith: 'ベンダ',
      },
      { op: 'reject_fact', fact: 'D-0007', reason: '3 か月ではない' },
    ]);
  });

  it('候補の「…」の「別の論点へ移す」も同じ欄（move_fact）', async () => {
    const user = userEvent.setup();
    const { server } = live(withCandidates());
    await openRoom(user, /領収書の電子保存/);
    await user.click(within(candidates()).getByRole('button', { name: 'D-0008 の操作' }));
    await user.click(screen.getByRole('menuitem', { name: '別の論点へ移す' }));
    const move = within(candidates()).getByRole('form', { name: 'D-0008 を移す' });
    await user.selectOptions(within(move).getByRole('combobox', { name: 'D-0008 を移す先' }), '紙の領収書の原本保管');
    await user.click(within(move).getByRole('button', { name: '移す' }));
    expect(server.ops).toEqual([{ op: 'move_fact', facts: ['D-0008'], issue: 'I-007' }]);
  });

  it('いま：論点なしの決まりの候補はカードの中で選んで決まりにする（主ボタン 1 つ）。ほかのやることの行は、決まったことの候補へ', async () => {
    const user = userEvent.setup();
    const { server } = live(toAi(sampleView('live'), ['I-001']));
    expect(card()).toHaveTextContent('論点なし（資料・既存の一覧から）');
    expect(card()).toHaveTextContent('決まりの候補（1 件）から、決まりにするものを選ぶ');
    expect(card()).toHaveTextContent('立替金は、月 2 回まとめて振り込む。');
    expect(primaries(screen.getByRole('main'))).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: '選んだ 1 件を決まりにする' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'approve_facts', facts: ['D-0005'] },
      { op: 'undo_facts', facts: ['D-0005'] },
    ]);
  });

  it('いまのカードが別のことなら、論点なしの候補は「ほかのやること」の 1 行。押すと決まったことの札「候補」', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    const line = within(region('ほかのやること')).getByRole('button', { name: /決まりの候補を確かめる/ });
    expect(line.querySelector('.line-title')).toHaveTextContent('論点なし');
    expect(line.querySelector('.line-note')).toHaveTextContent('決まりの候補を確かめる（1 件）');
    await user.click(line);
    expect(screen.getByRole('heading', { level: 2, name: '決まったこと' })).toBeInTheDocument();
    // 決まりが少ない（10 件以下）ので絞り込みは出さない：候補で絞っていることは条件の札で分かる
    expect(screen.getByRole('button', { name: '条件「候補」を外す' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '決まったことの一覧' })).toHaveTextContent(
      '立替金は、月 2 回まとめて振り込む。',
    );
  });

  it('いま：論点の候補は、論点の題のカード（「ルームで見る」は枠のボタン）', async () => {
    const view = withCandidates();
    live(
      toAi(
        {
          ...view,
          todo: [
            {
              kind: 'facts',
              issue: issueIdOf('I-004'),
              item: null,
              party: null,
              text: '「領収書の電子保存」：決まりの候補を確かめる（2 件）',
            },
            ...view.todo,
          ],
        },
        ['I-001'],
      ),
    );
    expect(card()).toHaveTextContent('領収書の電子保存');
    expect(card()).toHaveTextContent('決まりの候補（2 件）から、決まりにするものを選ぶ');
    expect(within(card()).getByRole('button', { name: /ルームで見る/ })).not.toHaveClass('primary');
    expect(primaries(screen.getByRole('main'))).toHaveLength(1);
  });

  it('未決の質問のスレッドを開くと「関係する決まり（n）」（文・区分・外部の番号。ID は出さない）。カードの頭には出さない', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    await openRoom(user, /交通費の自動計算/);
    expect(tcard('K-0003')).not.toHaveTextContent('関係する決まり');
    await user.click(within(tcard('K-0003')).getByRole('button', { expanded: false }));
    const related = within(tcard('K-0003')).getByRole('list', { name: '関係する決まり' });
    expect(tcard('K-0003')).toHaveTextContent('関係する決まり（1）');
    expect(related).toHaveTextContent('交通費は、経路検索の最も安い経路の運賃で計算する。今回対応・社内だけREQ-0012');
    expect(related).not.toHaveTextContent('D-0002');
  });
});

describe('static（見るだけ）と、なくした入口', () => {
  it('static は、決める・直す・書く部品を出さない', async () => {
    const user = userEvent.setup();
    renderApp({ view: sampleView('static') });
    // 書き出した時点は formatWhen（今日 10:20・12/5 10:20・2025/12/5 10:20）
    expect(screen.getByText(/見るだけ（\S+ \d\d:\d\d）/)).toBeInTheDocument();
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
    await user.type(within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' }), '書きかけ');
    const issues = server.view.issues.map((i) => (i.id === 'I-003' ? { ...i, title: '立替金の振込日（月2回）' } : i));
    server.view = { ...server.view, issues };
    await act(() => store.getState().refresh());
    expect(within(room()).getByRole('heading', { level: 2, name: '立替金の振込日（月2回）' })).toBeInTheDocument();
    expect(within(aiPanel()).getByRole('textbox', { name: 'AI に頼むこと' })).toHaveValue('書きかけ');
  });
});

describe('AI の番の言い方（AI が動いているときだけ「作業中」）', () => {
  it('AI の番は、受信箱を AI に渡して応答を待つ間に、その受信箱が触った論点だけ「AI が作業中」（画面を待っているだけなら「AI の番」）', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const { server, store } = live({ ...view, ai: { live: true }, todo: [] });
    expect(screen.getByText('論点：あなたの番 2・AI の番 3／返事待ちの質問 2 件')).toBeInTheDocument();
    await openRoom(user, /出張の日当/);
    expect(within(room()).getByText('AI の番')).toBeInTheDocument();
    expect(within(room()).queryByText('AI が作業中')).toBeNull();
    // 受信箱（I-002・I-003 に触った）を AI が受け取った
    server.view = { ...server.view, inbox: { count: 0, changes: [], issues: [] } };
    await act(() => store.getState().refresh());
    expect(within(room()).getByText('AI の番')).toBeInTheDocument();
    await user.click(within(list()).getByRole('button', { name: /立替金の振込日/ }));
    expect(within(room()).getByText('AI が作業中')).toBeInTheDocument();
    await user.click(within(nav()).getByRole('button', { name: 'いま' }));
    expect(screen.getByText('論点：あなたの番 2・AI の番 3（作業中 1）／返事待ちの質問 2 件')).toBeInTheDocument();
  });

  it('ほかにすることが無く AI の番の論点があれば、カードは何を頼んでいるかと『続けて』のコピー', () => {
    const view = noTurn();
    live({
      ...view,
      outbox: [],
      todo: [],
      inbox: { count: 0, changes: [], issues: [] },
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
    expect(tcard('K-0008')).not.toHaveTextContent('文を書');
    expect(tcard('K-0009')).toHaveTextContent('AI の番：質問の文を書く（エージェントに『続けて』と言うと進みます）');
  });

  it('聞く相手が未定の質問は、AI の番ではなく「聞く相手を決めると、AI が質問の文を書きます」', async () => {
    const user = userEvent.setup();
    renderApp({
      view: editQuestions('I-005', (m) => (m.item === 'K-0009' ? { ...m, state: 'todo', party: null } : m)),
    });
    await openRoom(user, /経費の科目の対応表/);
    expect(tcard('K-0009')).toHaveTextContent('聞く相手を決めると、AI が質問の文を書きます');
    expect(tcard('K-0009')).not.toHaveTextContent('AI の番');
  });
});

describe('遅れている返事（いまのカード）', () => {
  it('返事が遅れている確認先をカードに：題と質問の文の頭（ID は出さない）、もう一度コピー（その質問の文）・ルームで見る（その質問のカード）', async () => {
    const user = userEvent.setup();
    const { server } = live({ ...noTurn(), outbox: [] });
    expect(card()).toHaveTextContent('サービサーからの返事が遅れています（1 件）');
    expect(card()).toHaveTextContent('経費の科目の対応表');
    expect(card()).toHaveTextContent('科目の対応表はありますか。');
    expect(card()).not.toHaveTextContent('K-0007');
    expect(primaries(screen.getByRole('main'))).toHaveLength(1);
    await user.click(within(card()).getByRole('button', { name: 'サービサーへの質問をもう一度コピー' }));
    expect(await copied()).toMatch(/（K-0007）$/u);
    await user.click(within(card()).getByRole('button', { name: 'ルームで見る' }));
    expect(within(room()).getByRole('heading', { level: 2, name: '経費の科目の対応表' })).toBeInTheDocument();
    expect(within(tcard('K-0007')).getByRole('button', { expanded: true })).toBeInTheDocument();
    // 催促するかは人が決める：何も送っていない
    expect(server.ops).toEqual([]);
  });
});

describe('決める操作を戻せる', () => {
  /** 結論のカード */
  const conclusion = () => within(room()).getByRole('region', { name: '結論' });

  it('「確定する」のあと 5 秒の「元に戻す」で、案に戻す（undo_conclusion）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    await user.click(within(conclusion()).getByRole('button', { name: '確定する' }));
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
    await user.click(within(conclusion()).getByRole('button', { name: '直して確定' }));
    await user.click(within(conclusion()).getByRole('button', { name: '直して確定' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops.map((o) => o.op)).toEqual(['edit_conclusion', 'undo_conclusion']);
  });

  it('「直して確定」の欄：開くと結論の終わりから書ける（Markdown の案内つき）。Esc は何も送らずに閉じ、Cmd/Ctrl+Enter は直した中身で edit_conclusion', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    const open = async () => {
      await user.click(within(conclusion()).getByRole('button', { name: '直して確定' }));
      return within(conclusion()).getByRole('form', { name: '結論を直す' });
    };
    let form = await open();
    const first = within(form).getByRole('textbox', { name: '結論' });
    expect(first).toHaveFocus();
    expect(first).toHaveAccessibleDescription(/Markdown で書けます/);
    await user.keyboard('{Escape}');
    expect(within(conclusion()).queryByRole('form', { name: '結論を直す' })).toBeNull();
    expect(server.ops).toEqual([]);

    form = await open();
    const text = within(form).getByRole('textbox', { name: '結論' });
    if (!(text instanceof HTMLTextAreaElement)) throw new Error('結論の欄がありません');
    const before = text.value;
    await user.keyboard('（紙は除く）');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(server.ops).toEqual([expect.objectContaining({ op: 'edit_conclusion', text: `${before}（紙は除く）` })]);
  });

  it('結論の案のカード：要点 → 決まったこと（行）→ 理由 → まだ確かでないこと。「確定する」1 回で行も決まったこと（決まりの候補を確かめる、は出ない）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    const card = conclusion();
    const rows = within(card).getByRole('list', { name: '決まったこと' });
    expect(
      within(rows)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('10 万円以上の経費は、課長と部長の 2 段で承認する。'),
      expect.stringContaining('課長が不在のときは、課長代理が承認する。'),
    ]);
    expect(card).toHaveTextContent('確定すると、この行が決まったことになります');
    const text = card.textContent ?? '';
    expect(text.indexOf('決まったこと（2）')).toBeLessThan(text.indexOf('理由'));
    expect(text.indexOf('理由')).toBeLessThan(text.indexOf('まだ確かでないこと'));
    expect(within(room()).queryByRole('region', { name: '決まりの候補' })).toBeNull();
    await user.click(within(card).getByRole('button', { name: '確定する' }));
    expect(server.ops).toEqual([{ op: 'approve_conclusion', issue: 'I-001' }]);
  });

  it('「直して確定」の欄で、行の文を直す・「入れる」を外す（外した行は送らない）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /申請の承認経路/);
    await user.click(within(conclusion()).getByRole('button', { name: '直して確定' }));
    const form = within(conclusion()).getByRole('form', { name: '結論を直す' });
    const first = within(form).getByRole('textbox', { name: '行 1（D-0009）' });
    await user.clear(first);
    await user.type(first, '10 万円以上は部長も承認する。');
    await user.click(within(form).getAllByRole('checkbox', { name: '入れる' })[1] as HTMLElement);
    await user.click(within(form).getByRole('button', { name: '直して確定' }));
    expect(server.ops).toEqual([
      expect.objectContaining({
        op: 'edit_conclusion',
        issue: 'I-001',
        facts: [{ id: 'D-0009', text: '10 万円以上は部長も承認する。' }],
      }),
    ]);
  });

  it('確定した論点のルームには、わかってきたことを出さない（詳しくで読める）。確定までは「わかってきたこと」', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const known = { text: '電子保存は 2026 年 4 月から', evidence: [], at: '2026-11-10T00:00:00.000Z' };
    live({
      ...view,
      issues: view.issues.map((i) => (i.id === 'I-004' || i.id === 'I-001' ? { ...i, decided: [known] } : i)),
    });
    await openRoom(user, /領収書の電子保存/);
    expect(within(room()).queryByText('わかってきたこと')).toBeNull();
    expect(within(room()).queryByText('電子保存は 2026 年 4 月から')).toBeNull();
    await user.click(within(room()).getByRole('button', { name: '詳しく' }));
    const about = within(screen.getByRole('dialog', { name: '領収書の電子保存' })).getByRole('region', {
      name: 'わかってきたこと',
    });
    expect(about).toHaveTextContent('電子保存は 2026 年 4 月から');
    await user.keyboard('{Escape}');
    await openRoom(user, /申請の承認経路/);
    expect(within(room()).getByRole('heading', { name: 'わかってきたこと' })).toBeInTheDocument();
  });

  it('確定した結論には、いつでも控えめな「確定を取り消す」（理由は任意）', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /領収書の電子保存/);
    const settled = conclusion();
    expect(settled).toHaveTextContent('結論（確定）');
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
    expect(within(threads()).getByRole('listitem', { name: '質問の案 発注元 2 件' })).toHaveTextContent(
      '残りの案（2 件）',
    );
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

  it('聞くことの欄で読んでいた位置は論点ごとに覚え、開き直すとそこへ（初めては上から）', async () => {
    const user = userEvent.setup();
    const memory = memoryResume();
    const server = fakeServer(sampleView('live'));
    renderApp({ view: server.view, server, resume: memory });
    await openRoom(user, /経費の科目の対応表/);
    const main = () => {
      const el = room().querySelector('.room-main');
      if (!(el instanceof HTMLElement)) throw new Error('聞くことの欄がありません');
      return el;
    };
    expect(main().scrollTop).toBe(0);
    main().scrollTop = 200;
    fireEvent.scroll(main());
    await user.click(within(list()).getByRole('button', { name: /出張の日当/ }));
    expect(memory.scrolls.get('I-005')).toBe(200);
    expect(main().scrollTop).toBe(0);
    await user.click(within(list()).getByRole('button', { name: /経費の科目の対応表/ }));
    expect(main().scrollTop).toBe(200);
  });
});

describe('返事の取り消し', () => {
  /** 出張の日当の、文（L-0002）への返事 T-0005 */
  const letterReply = () => screen.getAllByRole('region', { name: '文への返事 T-0005' })[0] as HTMLElement;

  it('返事の「…」の「この返事を取り消す」：見直しになることを 1 行で言い、理由は任意。取り消すと 5 秒の「元に戻す」', async () => {
    const user = userEvent.setup();
    const { server } = live();
    await openRoom(user, /出張の日当/);
    await user.click(within(letterReply()).getByRole('button', { name: 'T-0005 の返事の操作' }));
    await user.click(screen.getByRole('menuitem', { name: 'この返事を取り消す' }));
    const form = screen.getByRole('form', { name: 'T-0005 の返事を取り消す' });
    expect(form).toHaveTextContent('この返事からの答えと、それを根拠にした結論は見直しになります');
    await user.type(within(form).getByRole('textbox', { name: '理由（任意）' }), '別件の返事');
    await user.click(within(form).getByRole('button', { name: '取り消す' }));
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: '元に戻す' }));
    expect(server.ops).toEqual([
      { op: 'withdraw_reply', intake: 'T-0005', reason: '別件の返事' },
      { op: 'restore_reply', intake: 'T-0005' },
    ]);
  });

  it('取り消した返事は、文を打ち消し線にして「取り消した（理由）」。「取り消しをやめる」で restore_reply', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const { server } = live({
      ...view,
      intakes: view.intakes.map((t) =>
        t.id === 'T-0005' ? { ...t, withdrawn: { at: '2026-12-01T00:00:00Z', reason: '別件の返事', reopened: [] } } : t,
      ),
      issues: view.issues.map((i) => ({
        ...i,
        timeline: i.timeline.map((m) =>
          m.kind === 'letter_reply' && m.intake === 'T-0005' ? { ...m, withdrawn: true } : m,
        ),
      })),
    });
    await openRoom(user, /出張の日当/);
    expect(letterReply()).toHaveAttribute('data-withdrawn');
    expect(letterReply()).toHaveTextContent('取り消した（別件の返事）');
    expect(within(letterReply()).queryByRole('button', { name: 'T-0005 の返事の操作' })).toBeNull();
    await user.click(within(letterReply()).getByRole('button', { name: '取り消しをやめる' }));
    expect(server.ops).toEqual([{ op: 'restore_reply', intake: 'T-0005' }]);
  });

  it('取り消した返事は、やり取りの履歴の吹き出しでも印を付け、一覧の最後のやり取りにしない。やめると普通に戻る', async () => {
    const user = userEvent.setup();
    const view = sampleView('live');
    const withdrawn: View = {
      ...view,
      intakes: view.intakes.map((t) =>
        t.id === 'T-0003' ? { ...t, withdrawn: { at: '2026-12-01T00:00:00Z', reason: '別件の返事', reopened: [] } } : t,
      ),
      issues: view.issues.map((i) => ({
        ...i,
        timeline: i.timeline.map((m) => (m.kind === 'reply' && m.answer === 'A-0007' ? { ...m, withdrawn: true } : m)),
      })),
    };
    const issueOf = (v: View) => v.issues.find((i) => i.id === 'I-007') as View['issues'][number];
    expect(lastLine(view, issueOf(view))).toMatch(/：/);
    expect(lastLine(withdrawn, issueOf(withdrawn))).toMatch(/^こちら：/);
    expect(lastLine(view, issueOf(view))).not.toMatch(/^こちら：/);
    const { server } = live(withdrawn);
    await openRoom(user, /紙の領収書の原本保管/);
    const bubble = within(room()).getByRole('listitem', { name: '返事 A-0007' });
    expect(bubble).toHaveAttribute('data-withdrawn');
    expect(bubble).toHaveTextContent('取り消した（別件の返事）');
    await user.click(within(bubble).getByRole('button', { name: '取り消しをやめる' }));
    expect(server.ops).toEqual([{ op: 'restore_reply', intake: 'T-0003' }]);
  });

  it('取り消した返事を引いた根拠には「取り消した返事」の印（withdrawnPaths）', async () => {
    const user = userEvent.setup();
    const view = sampleView('static');
    renderApp({ view: { ...view, withdrawnPaths: [...view.withdrawnPaths, 'answer:A-0001'] } });
    await openRoom(user, /申請の承認経路/);
    await user.click(within(room()).getByRole('button', { name: '詳しく' }));
    const part = within(screen.getByRole('dialog', { name: '申請の承認経路' })).getByRole('region', { name: '根拠' });
    expect(part).toHaveTextContent('取り消した返事あり');
  });
});

describe('AI が止まった知らせ（画面の下の帯）', () => {
  let clock: number;
  let notifier: Notifier;
  let opened: (string | null)[];

  beforeEach(() => {
    clock = Date.parse('2026-12-01T00:00:00Z');
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    opened = [];
  });
  afterEach(() => notifier.stop());

  /** 知らせ（設定はオフ）をストアにつないだ live の画面。AI は待機中から始まる */
  function linked() {
    const view = sampleView('live');
    const server = fakeServer({ ...view, ai: { ...view.ai, live: true } });
    let store: RontenStore | null = null;
    notifier = createNotifier({
      settings: () => NOTIFY_OFF,
      open: (issue) => opened.push(issue),
      stopped: (body) => store?.getState().setStopped(body),
    });
    const rendered = renderApp({ view: server.view, server, onView: notifier.heard });
    store = rendered.store;
    return { server, store: rendered.store };
  }

  /** AI が待つのをやめて、LOST_MS 読み直しが続く */
  async function lose(server: FakeServer, store: RontenStore) {
    server.view = { ...server.view, ai: { ...server.view.ai, live: false } };
    await act(() => store.getState().refresh());
    clock += LOST_MS;
    await act(() => store.getState().refresh());
  }

  it('接続が切れたら、開いているルームのまま帯を出す。『続けて』をコピーでき、つながり直したら消える', async () => {
    const user = userEvent.setup();
    const { server, store } = linked();
    await act(() => store.getState().refresh());
    await openRoom(user, /出張の日当/);
    expect(screen.queryByRole('status')).toBeNull();

    await lose(server, store);
    const bar = screen.getByRole('status');
    expect(bar).toHaveTextContent(LOST_BODY);
    expect(room()).toBeVisible();
    expect(store.getState().page).toBe('issues');
    expect(opened).toEqual([]);

    await user.click(within(bar).getByRole('button', { name: '『続けて』をコピー' }));
    expect(await copied()).toBe('続けて');
    expect(within(bar).getByRole('button', { name: 'コピーしました' })).toBeVisible();

    // 時間では消えない
    clock += LOST_MS * 5;
    await act(() => store.getState().refresh());
    expect(screen.getByRole('status')).toHaveTextContent(LOST_BODY);

    server.view = { ...server.view, ai: { ...server.view.ai, live: true } };
    await act(() => store.getState().refresh());
    expect(screen.queryByRole('status')).toBeNull();
    expect(room()).toBeVisible();
  });

  it('× で消える（同じ切れ目では出し直さない）。「元に戻す」と同時なら、元に戻すを上に積む', async () => {
    const user = userEvent.setup();
    const { server, store } = linked();
    await act(() => store.getState().refresh());
    await lose(server, store);
    act(() => store.getState().offerUndo('送り済みにしました', [], null));
    const [undo, bar] = screen.getAllByRole('status');
    expect(undo).toHaveTextContent('送り済みにしました');
    expect(bar).toHaveTextContent(LOST_BODY);

    await user.click(within(bar as HTMLElement).getByRole('button', { name: '閉じる' }));
    expect(screen.getByRole('status')).toHaveTextContent('送り済みにしました');
    clock += LOST_MS;
    await act(() => store.getState().refresh());
    expect(screen.queryByText(LOST_BODY)).toBeNull();
  });
});
