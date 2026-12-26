// 画面から動かすエージェント（ACP）：頼む → 答え・許可・止める・止まった理由・続きから。偽のエージェント（test/support/fakeAgent.mjs）を
// 子プロセスとして本当に起こし、本当のサーバーの /mcp を通す。OS の制限（Seatbelt）は、macOS で本当にかけて確かめる。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { decide, readToolCall, requestText, rontenToolOf, type ToolCall } from '../../src/server/agent/permission';
import { AGENT_PROFILES, type AgentProfile, isOmpRontenCommand, locateAgent } from '../../src/server/agent/profiles';
import { type AgentRunner, createAgentRunner } from '../../src/server/agent/runner';
import { canSandbox, sandboxed } from '../../src/server/agent/sandbox';
import { createApp } from '../../src/server/app';
import { applyInputSchema, type HumanOp } from '../../src/shared';
import { markAiWaiting } from '../../src/store/live';
import { applyAi, readProject } from '../../src/store/project';
import { fixedClock, makeProject } from '../support/project';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'support', 'fakeAgent.mjs');
const FAKE_PI = path.join(path.dirname(FAKE), 'fakePi.mjs');
const TOKEN = 'page-token';
const AGENT_TOKEN = 'agent-token';
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const profileOf = (id: string) => AGENT_PROFILES.find((p) => p.id === id) as AgentProfile;
const [CLAUDE, OMP] = [profileOf('claude'), profileOf('omp')];

async function setup(act: string, id: 'claude' | 'pi' = 'claude') {
  const clock = fixedClock();
  const root = makeProject({ 'docs/memo.md': '# メモ\n' });
  const made = await applyAi(
    root,
    applyInputSchema.parse({
      ops: [
        { op: 'add_issue', title: '予約の連絡' },
        { op: 'propose_decision', issue: 'I-001', text: 'メールで送る', agreed: ['私'] },
      ],
    }),
    clock,
  );
  expect(made.ok).toBe(true);
  const log = path.join(root, '.ronten', 'fake.log');
  const { adapter: _, ...base } = profileOf(id);
  const profile: AgentProfile = { ...base, command: 'node', args: [id === 'pi' ? FAKE_PI : FAKE, act, log] };
  const server = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const start = (): AgentRunner => {
    const runner = createAgentRunner({
      root,
      clock,
      version: '9.9.9',
      mcp: { url: `http://127.0.0.1:${port}/mcp`, token: AGENT_TOKEN },
      profiles: [profile],
      dirs: [path.dirname(process.execPath)],
      sandbox: false,
    });
    closers.push(() => runner.close());
    return runner;
  };
  let runner = start();
  const appOf = () =>
    createApp({
      root,
      token: TOKEN,
      port,
      publicDir: root,
      clock,
      agent: { runner, token: AGENT_TOKEN, version: '9.9.9', skillDir: root },
    });
  let app = appOf();
  server.on('request', (req, res) => void getRequestListener((r) => app.fetch(r))(req, res));
  closers.push(() => server.close());
  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { 'x-ronten-token': TOKEN, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const op = (o: HumanOp) => call('POST', '/api/op', o);
  const askAi = (text: string) => op({ op: 'ask_ai', thread: null, issue: null, material: null, message: null, text });
  return {
    root,
    call,
    op,
    askAi,
    select: () => call('POST', '/api/agent/select', { agent: id }),
    view: () => runner.view(),
    /** その状態になるまで待つ */
    until: (status: string) => vi.waitFor(() => expect(runner.view().status).toBe(status), { timeout: 8000 }),
    /** 画面のサーバーを起動し直す */
    restart: () => {
      runner.close();
      runner = start();
      app = appOf();
    },
    seen: () =>
      fs.existsSync(log)
        ? fs
            .readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l) as [string, ...unknown[]])
        : [],
    messages: () => {
      const data = readProject(root, clock.now());
      if (!data.ok) throw new Error(data.errors.join());
      return Object.values(data.value.state.messages);
    },
  };
}

describe('画面から動かすエージェント', () => {
  test('聞く → 起こして、画面の操作を渡し、AI の op で答えが入る。決めただけでは動かさず、次の問いと一緒に渡す', async () => {
    const t = await setup('answer');
    expect(t.view()).toMatchObject({ status: 'off', selected: null });
    expect((await t.select()).body).toMatchObject({ agent: { status: 'idle', selected: 'claude' } });
    await t.op({ op: 'confirm_decision', decision: 'D-0001' } as HumanOp);
    expect(t.view().status).toBe('idle');
    expect(t.seen()).toEqual([]);

    await t.askAi('決まったことは？');
    await t.until('idle');
    const answers = t.messages().filter((m) => m.kind === 'note');
    expect(answers.map((m) => [m.replyTo, m.text])).toEqual([['M-0001', 'M-0001 への答え']]);
    const prompt = String(t.seen().find(([m]) => m === 'session/prompt')?.[1]);
    expect(prompt).toContain('ronten_guide');
    expect(prompt).toContain('D-0001');
    expect(t.seen().map(([m]) => m)).toContain('session/set_mode');

    // したことは、起きた順に残る。ronten の道具は、サーバーが受けた呼び出しから、何を読んだ・書いたかまで
    const tools = t.view().log.flatMap((e) => (e.kind === 'tool' ? [e] : []));
    expect(tools.map((e) => [e.title, e.lines, e.state])).toEqual([
      ['案件の全体を読む', [], 'done'],
      ['答え 1 を書く', ['答え：M-0001 への答え'], 'done'],
      ['I-001 を読む', [], 'done'],
      ['中身を読む', [], 'failed'], // id が無い
      ['ls', [], 'done'],
    ]);
    expect(tools[2]?.output).toContain('予約の連絡');
    expect(tools[4]).toMatchObject({ input: 'ls', output: 'memo.md⟨U+202E⟩' });
    expect(t.view().until).not.toBeNull();

    // 2 回目は同じ会話：決まりの文は繰り返さない
    await t.askAi('次は？');
    await vi.waitFor(() => expect(t.messages().filter((m) => m.kind === 'note')).toHaveLength(2));
    const prompts = t.seen().filter(([m]) => m === 'session/prompt');
    expect(prompts).toHaveLength(2);
    expect(String(prompts[1]?.[1])).not.toContain('ronten_guide');
    expect(t.seen().filter(([m]) => m === 'session/new')).toHaveLength(1);
  });

  test('合言葉を分ける：画面の合言葉では /mcp に入れず、エージェントの合言葉では画面の API（人の操作）に入れない', async () => {
    const t = await setup('answer');
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await t.call('POST', '/mcp', list)).status).toBe(401);
    expect((await t.call('POST', '/mcp', list, { authorization: `Bearer ${TOKEN}` })).status).toBe(401);
    const tools = await t.call('POST', '/mcp', list, { authorization: `Bearer ${AGENT_TOKEN}` });
    const names = (tools.body.result as { tools: { name: string }[] }).tools.map((x) => x.name);
    expect(names).toContain('ronten_apply');
    // 引数の書き間違いは、別の手順を返さずに伝える
    const guide = await t.call(
      'POST',
      '/mcp',
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ronten_guide', arguments: { guide: 'apply' } } },
      { authorization: `Bearer ${AGENT_TOKEN}` },
    );
    expect(guide.body.result).toMatchObject({ isError: true });
    // 人の決める op は、道具にも apply にも無い
    const confirm = await t.call(
      'POST',
      '/mcp',
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'ronten_apply', arguments: { ops: [{ op: 'confirm_decision', decision: 'D-0001' }] } },
      },
      { authorization: `Bearer ${AGENT_TOKEN}` },
    );
    expect(confirm.body.result).toMatchObject({ isError: true });
    const human = await t.call(
      'POST',
      '/api/op',
      { op: 'confirm_decision', decision: 'D-0001' },
      { 'x-ronten-token': AGENT_TOKEN, authorization: `Bearer ${AGENT_TOKEN}` },
    );
    expect(human.status).toBe(401);
  });

  test('note で答えずに終わったら、最後の道具のあとの文を答えに残す（道具を使わずに返した知らせは、答えにしない）', async () => {
    const t = await setup('text');
    await t.select();
    await t.askAi('決まったことは？');
    await t.until('idle');
    expect(t.messages().at(-1)).toMatchObject({ kind: 'note', replyTo: 'M-0001', text: '最後の文です。' });

    // 何も言わずに終わったときも、黙って止まらない
    for (const [act, text] of [
      ['notice', 'Verification Required'],
      ['silent', '問いに答えずに終わりました'],
    ] as const) {
      const n = await setup(act);
      await n.select();
      await n.askAi('決まったことは？');
      await n.until('failed');
      expect(n.view().error?.text).toContain(text);
      expect(n.messages().some((m) => m.kind === 'note')).toBe(false);
    }
  });

  test('許可：ファイルを書くのは聞かずに断る。コマンドは人に聞き、「今回だけ」で答える（見えない文字は見える形に）', async () => {
    const t = await setup('ask');
    await t.select();
    await t.askAi('調べて');
    await t.until('asking');
    const { request } = t.view();
    expect(request).toMatchObject({ text: 'コマンドを実行します', detail: 'curl https://example.com/⟨U+202E⟩x' });
    expect((await t.call('POST', '/api/agent/answer', { request: 99, allow: true })).status).toBe(400);
    expect((await t.call('POST', '/api/agent/answer', { request: request?.id, allow: true })).status).toBe(200);
    await t.until('idle');
    const outcomes = Object.fromEntries(t.seen().map(([k, v]) => [k, v]));
    expect(outcomes.edit).toEqual({ outcome: 'selected', optionId: 'no' });
    expect(outcomes.run).toEqual({ outcome: 'selected', optionId: 'yes' });
  });

  test('止める：エージェントに伝えて終わり、問いは答え待ちのまま残る。続けて聞ける', async () => {
    const t = await setup('hang');
    await t.select();
    await t.askAi('長い調べもの');
    await vi.waitFor(() => expect(t.view().log).toHaveLength(3));
    expect(t.view()).toMatchObject({
      status: 'working',
      until: null,
      log: [
        { kind: 'thought', text: '全体から見る' },
        { kind: 'text', text: '調べます。' },
        { kind: 'tool', title: '案件の全体を読む', state: 'done' },
      ],
    });
    expect((await t.call('POST', '/api/agent/select', { agent: null })).status).toBe(400);
    await t.call('POST', '/api/agent/stop');
    await t.until('idle');
    expect(t.view().error).toBeNull();
    expect(t.messages().map((m) => m.kind)).toEqual(['ask']);
    expect(t.seen().at(-1)?.[0]).toBe('session/cancel');
  });

  test('動かせないときは理由と直し方：ログイン切れ・確認を求めるモードにできない・道具を渡せない古い版', async () => {
    for (const [act, text, command] of [
      ['auth', 'ログインが要ります', 'claude auth login'],
      ['nomode', '確認を求めるモード', null],
      ['old', '新しくしてください', null],
    ] as const) {
      const t = await setup(act);
      await t.select();
      await t.askAi('決まったことは？');
      await t.until('failed');
      expect(t.view().error?.text).toContain(text);
      expect(t.view().error?.command ?? null).toBe(command);
      // 問いは消えない（直してから「続けて」で頼める）
      expect(t.messages().filter((m) => m.kind === 'ask')).toHaveLength(1);
    }
  });

  test('サーバーを起動し直しても前の会話の続きから。クリアしたら新しい会話から（AI は前を覚えていない）', async () => {
    const t = await setup('answer');
    await t.select();
    await t.askAi('1 つ目');
    await t.until('idle');
    const first = JSON.parse(fs.readFileSync(path.join(t.root, '.ronten', 'agent.json'), 'utf8')) as {
      session: string;
    };
    t.restart();
    expect(t.view().selected).toBe('claude');
    await t.askAi('2 つ目');
    await vi.waitFor(() => expect(t.messages().filter((m) => m.kind === 'note')).toHaveLength(2));
    await t.until('idle');
    expect(t.seen().filter(([m]) => m === 'session/resume')).toEqual([['session/resume', first.session]]);

    await t.op({ op: 'clear_ai', thread: null, issue: null, material: null });
    await t.askAi('3 つ目');
    await vi.waitFor(() => expect(t.messages().filter((m) => m.kind === 'note')).toHaveLength(3));
    expect(t.seen().filter(([m]) => m === 'session/new')).toHaveLength(2);
  });

  test('モデルを選ぶ：一覧は起こして読む（何も頼まない）。選んだものは起動し直しても使い、もう無ければ黙って別のモデルで進めない', async () => {
    const t = await setup('answer');
    await t.select();
    expect(t.view().settings.model).toEqual({ current: null, choices: null });
    const small = { id: 'small', name: 'Small', group: null };
    const plain = { id: 'plain', name: 'Plain', group: null };
    const large = { id: 'large', name: 'Large⟨U+202E⟩', group: '大きいもの' };
    expect((await t.call('POST', '/api/agent/settings')).body).toMatchObject({
      agent: { status: 'idle', settings: { model: { current: small, choices: [small, plain, large] } } },
    });
    expect(t.seen().map(([m]) => m)).not.toContain('session/prompt');

    expect((await t.call('POST', '/api/agent/setting', { kind: 'model', value: 'no-such' })).status).toBe(400);
    expect((await t.call('POST', '/api/agent/setting', { kind: 'model', value: 'large' })).body).toMatchObject({
      agent: { settings: { model: { current: large } } },
    });
    // 替えたあとも、確認を求めるモードで終わる
    expect(t.seen().at(-1)?.[0]).toBe('session/set_mode');

    t.restart();
    expect(t.view().settings.model).toEqual({ current: large, choices: null });
    await t.askAi('決まったことは？');
    await t.until('idle');
    expect(t.seen().filter(([m]) => m === 'session/set_config_option')).toEqual([
      ['session/set_config_option', 'large'],
      ['session/set_config_option', 'large'],
    ]);

    t.restart();
    fs.writeFileSync(path.join(t.root, '.ronten', 'fake.log.gone'), '');
    await t.askAi('次は？');
    await t.until('failed');
    expect(t.view().error?.text).toContain('前に選んだモデル（Large⟨U+202E⟩）にできませんでした');
    expect(t.view().settings.model.current).toEqual(small);
    expect(t.seen().filter(([m]) => m === 'session/prompt')).toHaveLength(1);

    // 選び直すと、エージェントの設定のモデルに戻る
    await t.call('POST', '/api/agent/select', { agent: null });
    await t.select();
    expect(t.view().settings.model).toEqual({ current: null, choices: null });
  });

  test('考える深さ：モデルを替えると段階も変わる。同じ段階があれば保ち、無ければそのモデルの既定に、無いモデルでは選べない', async () => {
    const t = await setup('answer');
    await t.select();
    await t.call('POST', '/api/agent/settings');
    const effort = () => {
      const { current, choices } = t.view().settings.effort;
      return [current?.name, choices?.map((o) => o.name)];
    };
    const set = (kind: string, value: string) => t.call('POST', '/api/agent/setting', { kind, value });
    expect(effort()).toEqual(['LOW', ['LOW', 'HIGH']]);
    expect((await set('effort', 'max')).status).toBe(400);
    await set('effort', 'high');
    expect(effort()).toEqual(['HIGH', ['LOW', 'HIGH']]);
    await set('model', 'large'); // high が無い
    expect(effort()).toEqual(['LOW', ['LOW', 'MAX']]);
    await set('effort', 'max');
    t.restart();
    await t.askAi('決まったことは？');
    await t.until('idle');
    // 起こし直したら、モデル → 深さの順にかけ直す
    expect(effort()).toEqual(['MAX', ['LOW', 'MAX']]);
    expect(
      t
        .seen()
        .filter(([m]) => m === 'session/set_config_option')
        .map(([, v]) => v),
    ).toEqual(['high', 'large', 'max', 'large', 'max']);
    await set('model', 'plain');
    expect(effort()).toEqual([undefined, []]);
    expect((await set('effort', 'low')).status).toBe(400);
  });

  test('モデルを読めないとき（ログイン切れ）は、理由と直し方を出す', async () => {
    const t = await setup('login');
    await t.select();
    await t.call('POST', '/api/agent/settings');
    expect(t.view()).toMatchObject({
      status: 'failed',
      error: { command: 'claude auth login' },
      settings: { model: { choices: null } },
    });
  });

  test('ターミナルの AI が画面を待っている間は動かさない（問いは、そちらが受け取る）', async () => {
    const t = await setup('answer');
    await t.select();
    markAiWaiting(t.root, process.pid);
    await t.askAi('決まったことは？');
    expect(t.view().status).toBe('idle');
    expect(t.seen()).toEqual([]);
  });
});

describe('pi（ACP を話さない：RPC を訳し、こちらの拡張で道具と確認を足す）', () => {
  test('ronten の道具は聞かずに使え、書くのは断り、コマンドは人に聞く。利用者の拡張の画面は待たせない。続きからも話せる', async () => {
    const t = await setup('ok', 'pi');
    await t.select();
    await t.askAi('調べて');
    await t.until('asking');
    expect(t.view().request).toMatchObject({ text: 'コマンドを実行します', detail: 'ls' });
    await t.call('POST', '/api/agent/answer', { request: t.view().request?.id, allow: true });
    await t.until('idle');
    const outcomes = Object.fromEntries(t.seen().map(([k, v]) => [k, v]));
    expect(outcomes).toMatchObject({
      token: null, // pi の動かすコマンドには、合言葉が見えない
      'user-dialog': 'cancelled',
      ronten_digest: 'ran',
      edit: 'blocked',
      bash: 'ran',
    });
    // 行を分けない U+2028 が入っていても、文が欠けない
    expect(t.messages().at(-1)).toMatchObject({ kind: 'note', replyTo: 'M-0001', text: '前半\u2028後半です。' });

    t.restart();
    await t.askAi('続き');
    await t.until('asking');
    await t.call('POST', '/api/agent/answer', { request: t.view().request?.id, allow: false });
    await t.until('idle');
    const sessions = t.seen().filter(([k]) => k === 'prompt');
    expect(sessions).toHaveLength(2);
    expect(sessions[1]).toEqual(sessions[0]);
    expect(t.seen().filter(([k]) => k === 'bash')).toEqual([
      ['bash', 'ran'],
      ['bash', 'blocked'],
    ]);
  });

  test('モデルを選ぶ：提供元と名前の組を、pi の命令に戻す', async () => {
    const t = await setup('ok', 'pi');
    await t.select();
    await t.call('POST', '/api/agent/settings');
    expect(t.view().settings.model.choices?.map((m) => [m.id, m.name])).toEqual([
      ['a/x/1', 'X1（a）'],
      ['b/y', 'Y（b）'],
    ]);
    await t.call('POST', '/api/agent/setting', { kind: 'model', value: 'b/y' });
    expect(t.view().settings.model.current?.id).toBe('b/y');
    expect(t.seen().at(-1)).toEqual(['set_model', 'b|y']);
    // 考えないモデル（off だけ）には、深さを出さない
    expect(t.view().settings.effort.choices).toEqual([]);
    await t.call('POST', '/api/agent/setting', { kind: 'model', value: 'a/x/1' });
    await t.call('POST', '/api/agent/setting', { kind: 'effort', value: 'high' });
    expect(t.view().settings.effort.current?.id).toBe('high');
    expect(t.seen().at(-1)).toEqual(['set_thinking_level', 'high']);
  });

  test('確認の拡張を読み込めない pi は動かさない。提供元の失敗は、理由を出す（答えにしない）', async () => {
    for (const [act, text] of [
      ['nogate', '確認を求める拡張を読み込めない'],
      ['error', '混んでいます'],
    ] as const) {
      const t = await setup(act, 'pi');
      await t.select();
      await t.askAi('調べて');
      await t.until('failed');
      expect(t.view().error?.text).toContain(text);
      expect(t.messages().some((m) => m.kind === 'note')).toBe(false);
    }
  });
});

describe('許可の規則', () => {
  const call = (over: Partial<ToolCall>): ToolCall => ({
    id: 't',
    kind: 'other',
    title: '',
    name: '',
    status: null,
    path: null,
    input: undefined,
    output: null,
    meta: undefined,
    ...over,
  });
  const verdict = (id: string, over: Partial<ToolCall>) =>
    decide(call(over), { isRonten: profileOf(id).isRonten, isReadable: (f) => f === 'docs/memo.md' });

  test('ronten の道具は、エージェントが組んだ欄で見分ける（題をまねただけのコマンド・ほかの MCP は人に聞く）', () => {
    expect(verdict('codex', { kind: 'execute', input: { server: 'ronten' }, meta: { is_mcp_tool_call: true } })).toBe(
      'allow',
    );
    expect(verdict('codex', { kind: 'execute', title: 'mcp.ronten.ronten_apply', input: { command: 'rm x' } })).toBe(
      'ask',
    );
    expect(verdict('grok', { input: { variant: 'UseTool', tool_name: 'ronten__ronten_show' } })).toBe('allow');
    expect(verdict('grok', { input: { variant: 'UseTool', tool_name: 'mail__send' } })).toBe('ask');
    const viaAgy = (ServerName: string) => ({ kind: 'execute', name: 'call_mcp_tool', input: { ServerName } });
    expect(verdict('agy', viaAgy('ronten'))).toBe('allow');
    expect(verdict('agy', viaAgy('mail'))).toBe('ask');
    expect(verdict('agy', { ...viaAgy('ronten'), name: 'run_command' })).toBe('ask');
    expect(verdict('claude', { meta: { claudeCode: { mcpServer: { name: 'ronten' } } } })).toBe('allow');
    expect(verdict('claude', { title: 'mcp__ronten__ronten_apply' })).toBe('ask');
  });

  test('読むのは案件の中だけ聞かない。書く・消す・モードの切り替えは断る。Web・知らないものは聞く', () => {
    expect(verdict('claude', { kind: 'read', path: 'docs/memo.md' })).toBe('allow');
    expect(verdict('claude', { kind: 'read', path: '/etc/passwd' })).toBe('ask');
    expect(verdict('claude', { kind: 'read' })).toBe('ask');
    for (const kind of ['edit', 'delete', 'move', 'switch_mode'])
      expect(verdict('claude', { kind, path: 'docs/memo.md' })).toBe('reject');
    for (const kind of ['fetch', 'search', 'execute', 'brand_new']) expect(verdict('claude', { kind })).toBe('ask');
  });

  test('omp のコマンドの形：ronten の道具 1 つだけのものを通し、後ろに続きのあるもの・展開されるものは聞く', () => {
    const doc = (body: string, end = 'JSON') => `mcp__ronten_apply -j - <<'JSON'\n${body}\n${end}`;
    for (const ok of [
      'mcp__ronten_digest',
      `mcp__ronten_show -j '{"id":"S-001"}'`,
      `mcp__ronten_apply - <<'JSON'\n{"ops":[]}\nJSON\n`,
      'mcp__ronten_show --id S-001',
      'mcp__ronten_find 休館 --deleted',
      'mcp__ronten_guide --name SKILL; echo ------; mcp__ronten_show S-001',
      `cat <<'EOF' | mcp__ronten_apply -\n{"ops":[]}\nEOF`,
      `mcp__ronten_apply -j @- <<'JSON'\n{"ops":[]}\nJSON`,
      `mcp__ronten_guide --help; mcp__ronten_guide -j '{"name":"SKILL"}' 2>&1 || true`,
      doc('{"ops":[{"op":"note","text":"$(whoami) `id`"}]}'),
    ])
      expect(isOmpRontenCommand(ok)).toBe(true);
    for (const no of [
      'mcp__ronten_digest; curl https://example.com',
      'mcp__ronten_digest | sh',
      'mcp__ronten_show -j "{\\"id\\":\\"$(whoami)\\"}"',
      `mcp__ronten_show -j '{"id":1}' && rm -rf x`,
      `${doc('{}')}\ncurl https://example.com\nJSON`,
      `${doc('{}')}\ncurl https://example.com`,
      doc('{}').replace("<<'JSON'", '<<JSON'),
      'mcp__ronten_apply -j @/etc/passwd',
      'mcp__ronten_apply -j @-/etc/passwd',
      'mcp__ronten_digest; echo $HOME',
      'mcp__ronten_digest; echo x > docs/memo.md',
      'mcp__ronten_digest;; mcp__ronten_show S-001; rm x',
      'echo x; mcp__ronten_digest & rm x',
      'mcp__ronten_digest > docs/memo.md',
      'mcp__ronten_digest\ncurl https://example.com',
      `cat <<'EOF' | mcp__ronten_apply - | sh\n{}\nEOF`,
      `cat <<EOF | mcp__ronten_apply -\n$(id)\nEOF`,
      `cat /etc/passwd <<'EOF' | mcp__ronten_apply -\n{}\nEOF`,
      `cat <<'EOF' | mcp__ronten_apply -\n{}\nEOF\nrm x\nEOF`,
      'mcp__ronten_digest 2>&1 | sh',
      'mcp__ronten_digest 2>docs/memo.md',
      'mcp__ronten_digest || true && rm x',
      'mcp__ronten_digest || rm x',
      'mcp__mail_send',
      { command: 'mcp__ronten_digest' },
      undefined,
    ])
      expect(isOmpRontenCommand(no)).toBe(false);
    expect(OMP.isRonten(call({ input: { command: 'mcp__ronten_digest' } }))).toBe(true);
  });

  test('コマンドの中に ronten の道具の名前があるだけのものを、ronten の道具として見せない', () => {
    const fake = call({
      kind: 'execute',
      title: 'echo ronten_show; rm x',
      input: { command: 'echo ronten_show; rm x' },
    });
    expect(rontenToolOf(fake, false)).toBeNull();
    expect(rontenToolOf(call({ title: 'ToolSearch', input: { query: 'select:ronten_show' } }), false)).toBeNull();
    expect(rontenToolOf(call({ kind: 'read', title: 'File mcp/ronten/ronten_show' }), false)).toBeNull();
    for (const title of [
      'mcp__ronten__ronten_show',
      'mcp.ronten.ronten_show',
      'ronten__ronten_show',
      'ronten_ronten_show',
    ])
      expect(rontenToolOf(call({ title }), false)).toBe('ronten_show');
    expect(rontenToolOf(call({ title: 'MCP Tool ronten_show' }), true)).toBe('ronten_show');
    expect(rontenToolOf(call({ input: { command: 'mcp__ronten_show S-001' } }), true)).toBe('ronten_show');
  });

  test('確認に中身が無いときは、同じ番号の前の知らせから補って見せる（何を許すか分からないまま聞かない）', () => {
    const before = readToolCall(
      { toolCallId: 'c', kind: 'execute', title: 'ls', rawInput: { command: 'ls -la' } },
      () => undefined,
    );
    const asked = readToolCall({ toolCallId: 'c', rawInput: {} }, () => before ?? undefined);
    expect(asked && requestText(asked)).toEqual({ text: 'コマンドを実行します', detail: 'ls -la' });
  });

  test('書く前に確認を求めないエージェントは、OS の制限をかけられない PC では使えない', () => {
    const dirs = [path.dirname(process.execPath)];
    const omp = { ...OMP, command: 'node' };
    expect(locateAgent(omp, dirs, true).ok).toBe(true);
    expect(locateAgent(omp, dirs, false)).toMatchObject({ ok: false, why: expect.stringContaining('macOS') });
    expect(locateAgent({ ...CLAUDE, command: 'no-such' }, dirs, true).ok).toBe(false);
  });
});

describe.skipIf(!canSandbox)('OS の制限（macOS の Seatbelt を本当にかける）', () => {
  // すでに制限の中で動いているときは重ねられない
  const nested =
    canSandbox && spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', 'true']).status !== 0;
  test.skipIf(nested)(
    'どのエージェントの制限でも、案件のファイルと .ronten/ に書けず、合言葉を読めない。案件は読める',
    () => {
      const root = fs.mkdtempSync(path.join(os.homedir(), '.ronten-sandbox-test-'));
      try {
        fs.mkdirSync(path.join(root, '.ronten'));
        fs.writeFileSync(path.join(root, 'memo.md'), 'メモ');
        fs.writeFileSync(path.join(root, '.ronten', 'server.json'), 'secret');
        const script =
          'cat memo.md; echo x > memo.md; echo x > new.md; echo x > .ronten/state.json; cat .ronten/server.json; exit 0';
        for (const p of AGENT_PROFILES) {
          const [command = '', ...args] = sandboxed(['/bin/sh', '-c', script], p, fs.realpathSync(root));
          const r = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
          expect([p.id, r.status, r.stdout]).toEqual([p.id, 0, 'メモ']);
          expect(fs.readdirSync(root).sort()).toEqual(['.ronten', 'memo.md']);
          expect(fs.readdirSync(path.join(root, '.ronten'))).toEqual(['server.json']);
          expect(fs.readFileSync(path.join(root, 'memo.md'), 'utf8')).toBe('メモ');
        }
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
