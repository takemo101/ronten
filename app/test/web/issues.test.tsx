// @vitest-environment jsdom
// 論点：一覧の絞り込み（確認待ち・文字・章）・論点を選ぶ・スレッドを選ぶ（動いた順・選んだカード）・結論にする・関係する論点（出す・外す）・
// やり取り（日付の区切り・自分の側は右・まとまり）・発言を足す（発言者を選ぶ。入力はこれだけ）・決着・移す・未分類のスレッド・
// 狭い幅の列の切り替え（← で戻る）。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageId } from '../../src/shared/ids';
import { ASK_CONCLUSION } from '../../src/web/features/Conclusion';
import { dateKey } from '../../src/web/when';
import { I_LATE_FEE, I_MIGRATION, I_NOTICE, ME, S_BACKLOG, S_QA, S_UNSORTED, SATO, SUZUKI, sampleView } from './sample';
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
    expect(server.ops.at(-1)).toEqual({
      op: 'ask_ai',
      thread: null,
      issue: I_MIGRATION,
      material: null,
      text: ASK_CONCLUSION,
    });
  });

  it('スレッドの入力は「発言を足す」だけ：既定は あなた・今日。上の小さな行で だれの発言・日付 を選ぶ（Cmd/Ctrl+Enter でも足せる）', async () => {
    const user = userEvent.setup();
    const { server } = openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    expect(within(chat()).getAllByRole('form')).toHaveLength(1);
    expect(within(chat()).queryByRole('textbox', { name: 'AI に聞くこと' })).toBeNull();
    const composer = within(chat()).getByRole('form', { name: '発言を足す' });
    const today = dateKey(new Date());
    const body = within(composer).getByRole('textbox', { name: '発言の本文' });
    // 選ぶ欄は畳んである（私 として・今日）
    expect(within(composer).queryByRole('combobox', { name: 'だれの発言' })).toBeNull();
    await user.type(body, '打合せで、SMS は不要と話しました。');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(server.ops).toEqual([
      { op: 'say', thread: S_BACKLOG, by: ME, text: '打合せで、SMS は不要と話しました。', at: today },
    ]);
    expect(body).toHaveValue('');

    await user.click(within(composer).getByRole('button', { name: 'だれの発言・日付：私 として・今日' }));
    await user.selectOptions(within(composer).getByRole('combobox', { name: 'だれの発言' }), SATO);
    await user.clear(within(composer).getByLabelText('日付'));
    await user.type(body, '電話で、メールだけでよいと聞きました。');
    await user.click(within(composer).getByRole('button', { name: '足す' }));
    expect(server.ops.at(-1)).toEqual({
      op: 'say',
      thread: S_BACKLOG,
      by: SATO,
      text: '電話で、メールだけでよいと聞きました。',
    });
    expect(within(composer).getByRole('button', { name: /^だれの発言・日付：佐藤 として/u })).toBeInTheDocument();
  });

  it('やり取り：日付の区切り、自分の側は右・客先は左、同じ人の続けての発言は頭を 1 回、AI への問いは出さない', async () => {
    const user = userEvent.setup();
    const view = sampleView();
    const backlog = view.threads[0];
    if (!backlog) throw new Error('見本にスレッドが無い');
    const [said1, said2, draft] = backlog.messages;
    if (!said1 || !said2 || !draft) throw new Error('見本の Backlog のメッセージが足りない');
    const messages = [
      said1,
      said2,
      { ...said2, id: messageId(20), key: 'x20', at: '2026-11-30T15:00', text: '追って、SMS の費用も確かめます。' },
      draft,
      {
        ...said2,
        id: messageId(21),
        key: null,
        kind: 'ask' as const,
        by: SUZUKI,
        author: 'human' as const,
        at: '2026-11-30T16:00',
        text: 'この返事で決まったことは？',
      },
    ];
    const server = fakeServer({
      ...view,
      threads: view.threads.map((t) => (t.id === S_BACKLOG ? { ...t, messages } : t)),
    });
    openIssues(server);
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    // 日付の区切り（11/28 と 11/30。今年でなければ年も付く）
    const days = within(chat())
      .getAllByRole('region')
      .map((r) => r.getAttribute('aria-label') ?? '');
    expect(days.filter((d) => /11\/(28|30)$/u.test(d))).toHaveLength(2);
    // 私（あなた）は右に寄せ、山田（客先）は左。山田の続けての 2 つの発言は 1 つのまとまり（名前は 1 回）
    const groups = [...chat().querySelectorAll('.said')];
    expect(groups.map((g) => [g.getAttribute('data-side'), g.hasAttribute('data-own')])).toEqual([
      ['me', true],
      ['client', false],
    ]);
    expect(within(groups[1] as HTMLElement).getAllByRole('article', { name: '山田の発言' })).toHaveLength(2);
    expect(groups[1]).toHaveTextContent('山田発注元・生涯学習課・課長決裁者');
    // AI への問いはチャットに出さない（AI に聞く欄に出す）
    expect(chat()).not.toHaveTextContent('この返事で決まったことは？');
  });

  it('関係する論点：種類・向き・相手の題・なぜ。押すとその論点へ、「関連を外す」は保存した向きの unlink', async () => {
    const user = userEvent.setup();
    const { server, store } = openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    const related = within(mid()).getByRole('region', { name: '関係する論点' });
    const rows = within(related).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^関連延滞の扱い延滞の知らせも/u),
      expect.stringMatching(/^前提データ移行知らせを送るには/u),
    ]);
    // 入る向き（延滞の扱い → この論点）を外すと、延滞の扱いから外す
    await user.click(within(rows[0] as HTMLElement).getByRole('button', { name: /との関連の操作/u }));
    await user.click(screen.getByRole('menuitem', { name: '関連を外す' }));
    expect(server.ops).toEqual([{ op: 'unlink', issue: I_LATE_FEE, to: I_NOTICE }]);
    // 出る向き（この論点 → データ移行）
    await user.click(within(rows[1] as HTMLElement).getByRole('button', { name: /との関連の操作/u }));
    await user.click(screen.getByRole('menuitem', { name: '関連を外す' }));
    expect(server.ops.at(-1)).toEqual({ op: 'unlink', issue: I_NOTICE, to: I_MIGRATION });

    await user.click(within(related).getByRole('button', { name: 'データ移行' }));
    expect(store.getState().opened).toEqual({ kind: 'issue', id: I_MIGRATION });
    expect(within(mid()).getByRole('region', { name: '関係する論点' })).toHaveTextContent('これが前提予約の連絡手段');
  });

  it('スレッドの選び方：動いた順に並び、開いているカードに印。最後の発言の頭を出す', async () => {
    const user = userEvent.setup();
    openIssues();
    await user.click(within(list()).getByRole('button', { name: /予約の連絡手段/u }));
    const cards = within(within(mid()).getByRole('region', { name: 'この論点のスレッド' })).getAllByRole('button');
    // Backlog（11/30）が QA表（11/25）より上
    expect(cards.map((c) => c.getAttribute('title'))).toEqual([S_BACKLOG, S_QA]);
    expect(cards[0]).toHaveAttribute('aria-current', 'true');
    expect(cards[0]).toHaveTextContent('山田：SMS は今回は見送ります。');
    expect(cards[1]).not.toHaveAttribute('aria-current');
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
