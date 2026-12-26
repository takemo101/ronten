// @vitest-environment jsdom
// 画面から AI を動かす（live の AI に聞く欄）：選ぶ（送り先を確かめてから）・聞くと様子が出る・許可の確認・止まった理由と直し方・
// 「続けて」・ヘッダの印。host・static には出ない。
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { View } from '../../src/shared/model';
import type { AgentView } from '../../src/shared/model/agentView';
import { LOST_MS, linkOf } from '../../src/web/aiNotice';
import type { AgentApi, Answer } from '../../src/web/api';
import { sampleView } from './sample';
import { answerAsk, fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

const OFF: AgentView = {
  agents: [
    { id: 'codex', label: 'Codex', provider: 'OpenAI', silent: null, ready: true, why: null, install: null },
    {
      id: 'claude',
      label: 'Claude Code',
      provider: 'Anthropic',
      silent: null,
      ready: false,
      why: '画面から動かすためのアダプターが要ります',
      install: 'npm install -g some-adapter',
    },
    {
      id: 'grok',
      label: 'Grok',
      provider: 'xAI',
      silent: null,
      ready: false,
      why: 'grok が入っていません',
      install: null,
    },
  ],
  selected: null,
  settings: { model: { current: null, choices: null }, effort: { current: null, choices: null } },
  status: 'off',
  since: null,
  issues: [],
  until: null,
  log: [],
  request: null,
  error: null,
};
const IDLE: AgentView = { ...OFF, selected: 'codex', status: 'idle' };

/** 決めた今を返す偽の経路（押されたものを覚える） */
function fakeAgent(first: AgentView) {
  const fake = { now: first, calls: [] as unknown[][] };
  const reply =
    (name: string) =>
    async (...args: unknown[]): Promise<Answer<AgentView>> => {
      if (name !== 'state') fake.calls.push([name, ...args]);
      return { ok: true, value: fake.now };
    };
  const api = Object.fromEntries(
    ['state', 'select', 'settings', 'selectSetting', 'run', 'stop', 'answer'].map((n) => [n, reply(n)]),
  ) as unknown as AgentApi;
  return { fake, api };
}

async function open(first: AgentView, view: View = sampleView()) {
  const { fake, api } = fakeAgent(first);
  const server = fakeServer(view);
  const app = renderApp({ view, server, agentApi: api });
  await act(() => app.store.getState().refreshAgent());
  act(() => app.store.getState().openAi());
  const panel = () => within(screen.getByRole('complementary', { name: 'AI に聞く' }));
  const set = async (next: Partial<AgentView>) => {
    fake.now = { ...fake.now, ...next };
    await act(() => app.store.getState().refreshAgent());
  };
  return { ...app, fake, server, panel, set, user: userEvent.setup() };
}

describe('画面から AI を動かす', () => {
  it('モデル：開いたときに一覧を読み、多ければ言葉でしぼって選ぶ', async () => {
    const t = await open(IDLE);
    const choices = Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, name: `Model ${i}`, group: null }));
    t.fake.now = {
      ...IDLE,
      settings: { model: { current: choices[3] ?? null, choices }, effort: { current: null, choices: [] } },
    };
    await t.user.click(t.panel().getByRole('button', { name: 'モデル' }));
    expect(t.fake.calls).toEqual([['settings']]);
    const menu = within(await t.panel().findByRole('menu', { name: 'モデル' }));
    expect(await menu.findByRole('menuitemradio', { name: 'Model 3', checked: true })).toBeVisible();
    await t.user.type(menu.getByRole('searchbox', { name: 'モデルをしぼる' }), 'model 17');
    expect(menu.getAllByRole('menuitemradio')).toHaveLength(1);
    await t.user.click(menu.getByRole('menuitemradio', { name: 'Model 17' }));
    expect(t.fake.calls.at(-1)).toEqual(['selectSetting', 'model', 'm17']);
    // 考える深さの無いモデルでは、深さのメニューを出さない
    expect(t.panel().queryByRole('button', { name: '考える深さ' })).toBeNull();
    // もう読んであるので、開き直しても読み直さない
    await t.user.click(t.panel().getByRole('button', { name: 'モデル' }));
    expect(t.fake.calls.filter(([c]) => c === 'settings')).toHaveLength(1);
  });

  it('選ぶ：どこへ何が送られるかを確かめてから。入れていないアダプターは、入れ方を見せる', async () => {
    const t = await open(OFF);
    await t.user.click(t.panel().getByRole('button', { name: '動かす AI' }));
    // 入っていない CLI は並べない
    expect(screen.queryByRole('menuitem', { name: /Grok/u })).toBeNull();
    await t.user.click(screen.getByRole('menuitem', { name: 'Claude Code の入れ方' }));
    expect(t.panel().getByText('npm install -g some-adapter')).toBeInTheDocument();

    const pick = async () => {
      await t.user.click(t.panel().getByRole('button', { name: '動かす AI' }));
      await t.user.click(screen.getByRole('menuitemradio', { name: 'Codex' }));
    };
    await pick();
    const dialog = await answerAsk(t.user, 'Codex を画面から動かしますか？', 'やめる');
    expect(dialog).toHaveTextContent('OpenAI に送られます');
    expect(t.fake.calls).toEqual([]);
    await pick();
    await answerAsk(t.user, 'Codex を画面から動かしますか？', '使う');
    await waitFor(() => expect(t.fake.calls).toEqual([['select', 'codex']]));
  });

  it('聞くと、考え・文・道具が起きた順に流れ、止められる。終わったら案件を読み直し、したことは畳んで残る', async () => {
    const t = await open(IDLE);
    const tool = { kind: 'tool' as const, lines: [], input: null, output: null, state: 'done' as const };
    const log: AgentView['log'] = [
      { kind: 'thought', id: 's1', text: '返事から見る' },
      { ...tool, id: 't1', title: 'I-001 を読む', output: '# <b>結果</b>' },
      { kind: 'text', id: 's2', text: '**山田さん**の返事を読みました' },
      {
        ...tool,
        id: 't2',
        title: '決定の案 8 を書く',
        lines: Array.from({ length: 8 }, (_, i) => `決定の案：その ${i + 1}`),
      },
      { ...tool, id: 't3', title: 'ls', input: 'ls -la', state: 'running' },
    ];
    t.fake.now = { ...IDLE, status: 'working', since: new Date(Date.now() - 65_000).toISOString(), log };
    await t.user.type(t.panel().getByRole('textbox', { name: 'AI に聞くこと' }), '決まったことは？');
    await t.user.click(t.panel().getByRole('button', { name: '聞く' }));
    expect(await t.panel().findByText('Codex が作業中')).toBeInTheDocument();
    expect(t.panel().getByText(/^1 分 [5-9] 秒$/u)).toBeInTheDocument();
    const list = within(t.panel().getByRole('list', { name: 'していること' }));
    expect(list.getByText('山田さん').closest('strong')).not.toBeNull();
    // ID でなく題で、結果は押すと開く（文字のまま）
    const read = list.getByText(/を読む$/u);
    expect(read).not.toHaveTextContent('I-001');
    expect(list.getByText('# <b>結果</b>')).not.toBeVisible();
    await t.user.click(read);
    expect(list.getByText('# <b>結果</b>')).toBeVisible();
    // 書いた中身は、開かなくても見える（多ければ初めの 6 つ）
    expect(list.getByText('決定の案：その 6')).toBeVisible();
    expect(list.getByText('決定の案：その 7')).not.toBeVisible();
    expect(list.getByText('ほか 2 件')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Codex が作業しています' })).toHaveTextContent('考え中');
    await t.user.click(t.panel().getByRole('button', { name: '止める' }));
    expect(t.fake.calls).toEqual([['stop']]);

    const reads = vi.mocked(t.server.api.state).mock.calls.length;
    await t.set({ status: 'idle', until: new Date().toISOString() });
    expect(vi.mocked(t.server.api.state).mock.calls.length).toBe(reads + 1);
    expect(t.panel().queryByText('Codex が作業中')).toBeNull();
    const trail = t.panel().getByText(/^したこと（3 件・1 分/u);
    expect(t.panel().getByText('途中まで')).not.toBeVisible();
    await t.user.click(trail);
    expect(t.panel().getByText('途中まで')).toBeVisible();
  });

  it('許可の確認：コマンドの全文を文字のまま見せ、断る・今回だけ許可する', async () => {
    const t = await open(IDLE);
    const detail = 'curl https://example.com/<b>x</b>';
    await t.set({ status: 'asking', request: { id: 7, text: 'コマンドを実行します', detail } });
    const card = within(t.panel().getByRole('alert', { name: '許可の確認' }));
    expect(card.getByText(detail)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /あなたの許可を待っています/u })).toHaveTextContent('許可待ち');
    await t.user.click(card.getByRole('button', { name: '断る' }));
    await t.user.click(card.getByRole('button', { name: '今回だけ許可する' }));
    expect(t.fake.calls).toEqual([
      ['answer', 7, false],
      ['answer', 7, true],
    ]);
  });

  it('止まったら、理由と直すためのコマンド、「もう一度」', async () => {
    const t = await open({
      ...IDLE,
      status: 'failed',
      error: { text: 'Codex のログインが要ります', command: 'codex login' },
    });
    const card = within(t.panel().getByRole('alert'));
    expect(card.getByText('codex login')).toBeInTheDocument();
    await t.user.click(card.getByRole('button', { name: 'もう一度' }));
    expect(t.fake.calls).toEqual([['run']]);
  });

  it('画面で決めたことがたまっていれば「続けて」に数を出す（決めただけでは動かない）', async () => {
    const view = sampleView();
    const t = await open(IDLE, { ...view, inbox: { count: 3, changes: ['a', 'b', 'c'], issues: [] } });
    const go = t.panel().getByRole('button', { name: /^続けて/u });
    expect(go).toHaveTextContent('3');
    await t.user.click(go);
    expect(t.fake.calls).toEqual([['run']]);
  });

  it('host には出さない（エージェントは手元だけ）', () => {
    const view: View = {
      ...sampleView('host'),
      host: { publishedAt: '2026-12-02T01:00:00.000Z', user: null, pending: 0 },
    };
    renderApp({ view, server: fakeServer(view) });
    expect(screen.queryByRole('button', { name: '動かす AI' })).toBeNull();
  });

  it('画面から動かすのをやめても、「AI との接続が切れました」とは知らせない', () => {
    const next = { ...sampleView(), ai: { live: true } };
    const change = { prev: next, next, before: null, after: null, own: false };
    const used = linkOf({ seen: false, last: 0, told: false }, { ...change, agent: true }, 1000);
    const off = { ...next, ai: { live: false } };
    expect(linkOf(used.link, { ...change, next: off, agent: false }, 1000 + LOST_MS * 2).notice).toBeNull();
  });
});
