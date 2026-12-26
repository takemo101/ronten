// テスト用の偽のエージェント（ACP を標準入出力で話す）。argv[2] が振る舞い、argv[3] が起きたことを書くファイル。
import fs from 'node:fs';
import readline from 'node:readline';

const [, , act, logFile] = process.argv;
const log = (...a) => fs.appendFileSync(logFile, `${JSON.stringify(a)}\n`);
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const update = (u) => send({ method: 'session/update', params: { sessionId: session, update: u } });
const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
let session = null;
let mcp = null;
let seq = 1000;
let cancelled = () => {};
const waiting = new Map();
let model = 'small';
let effort = 'low';
const configOptions = () => [
  { id: 'fast', category: 'model_config', type: 'boolean', currentValue: false },
  // 段階はモデルで変わる：small は low・high、large は low・max、plain には無い
  ...(model === 'plain'
    ? []
    : [
        {
          id: 'reasoning',
          category: 'thought_level',
          type: 'select',
          currentValue: effort,
          options: ['low', model === 'large' ? 'max' : 'high'].map((v) => ({ value: v, name: v.toUpperCase() })),
        },
      ]),
  {
    id: 'model',
    category: 'model',
    type: 'select',
    currentValue: model,
    options: [
      { value: 'small', name: 'Small' },
      { value: 'plain', name: 'Plain' },
      { group: 'big', name: '大きいもの', options: [{ value: 'large', name: 'Large\u202E' }] },
    ],
  },
];
const ask = (toolCall) =>
  new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, resolve);
    send({
      id,
      method: 'session/request_permission',
      params: {
        sessionId: session,
        toolCall,
        options: [
          { optionId: 'always', kind: 'allow_always' },
          { optionId: 'yes', kind: 'allow_once' },
          { optionId: 'no', kind: 'reject_once' },
        ],
      },
    });
  });
const rpc = async (method, params) => {
  const res = await fetch(mcp.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...Object.fromEntries(mcp.headers.map((h) => [h.name, h.value])) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await res.json()).result;
};

async function prompt(text) {
  const asks = [
    ...new Set((/届きました（([^）]*)）/u.exec(text)?.[1] ?? '').split('・').filter((x) => /^M-/u.test(x))),
  ];
  update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '全体から見る' } });
  say('調べます。');
  update({ sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'read', title: '', rawInput: {}, status: 'pending' });
  update({
    sessionUpdate: 'tool_call_update',
    toolCallId: 't1',
    title: 'mcp__ronten__ronten_digest',
    status: 'completed',
  });
  if (act === 'answer') {
    const ops = asks.map((id) => ({ op: 'note', replyTo: id, text: `${id} への答え` }));
    // 知らせは道具の名前だけ（中身は、サーバーが受けた呼び出しから）
    const t2 = { toolCallId: 't2', kind: 'other', title: 'mcp__ronten__ronten_apply' };
    update({ sessionUpdate: 'tool_call', ...t2, status: 'pending' });
    const r = await rpc('tools/call', { name: 'ronten_apply', arguments: { ops } });
    log('apply', r.isError === true, r.content[0].text.includes('changes'));
    update({ sessionUpdate: 'tool_call_update', ...t2, status: 'completed' });
    await rpc('tools/call', { name: 'ronten_show', arguments: { id: 'I-001' } });
    await rpc('tools/call', { name: 'ronten_show', arguments: {} });
    const t3 = { toolCallId: 't3', kind: 'execute', title: 'ls', rawInput: { command: 'ls' } };
    const output = [{ type: 'content', content: { type: 'text', text: 'memo.md\u202E' } }];
    update({ sessionUpdate: 'tool_call', ...t3, status: 'completed', content: output });
  } else if (act === 'ask') {
    log(
      'edit',
      await ask({ toolCallId: 'e1', kind: 'edit', title: 'docs/memo.md', rawInput: { path: 'docs/memo.md' } }),
    );
    const command = 'curl https://example.com/\u202Ex';
    update({ sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'execute', title: command, rawInput: { command } });
    log('run', await ask({ toolCallId: 'c1' }));
  } else if (act === 'hang') {
    await new Promise((resolve) => {
      cancelled = resolve;
    });
    return 'cancelled';
  }
  if (act !== 'silent') say('最後の文です。');
  return 'end_turn';
}

const handlers = {
  initialize: () => ({
    protocolVersion: 1,
    agentCapabilities: { mcpCapabilities: { http: act !== 'old' }, sessionCapabilities: { resume: {} } },
  }),
  'session/new': (p) => {
    session = `new-${process.pid}`;
    [mcp] = p.mcpServers;
    return {
      sessionId: session,
      configOptions: configOptions(),
      modes: { availableModes: act === 'nomode' ? [{ id: 'auto' }] : [{ id: 'default' }] },
    };
  },
  'session/resume': (p) => {
    session = p.sessionId;
    [mcp] = p.mcpServers;
    return { configOptions: configOptions() };
  },
  'session/set_config_option': (p) => {
    if (p.configId === 'reasoning') effort = p.value;
    else {
      model = p.value;
      effort = 'low';
    }
    return { configOptions: configOptions() };
  },
};

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) return waiting.get(m.id)?.(m.result.outcome);
  log(
    m.method,
    m.method === 'session/prompt' ? m.params.prompt[0].text : (m.params?.value ?? m.params?.sessionId ?? null),
  );
  // 前に選んだモデルが、もう無い
  if (m.method === 'session/set_config_option' && fs.existsSync(`${logFile}.gone`))
    return send({ id: m.id, error: { code: -32602, message: 'model not found' } });
  if (m.method === 'session/new' && act === 'login')
    return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
  if (m.method === 'session/cancel') return cancelled();
  if (m.method === 'session/set_mode' && act === 'nomode')
    return send({ id: m.id, error: { code: -32602, message: 'unknown mode' } });
  if (m.method === 'session/prompt') {
    if (act === 'auth') return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
    if (act === 'notice') {
      say('⚠ Verification Required');
      return send({ id: m.id, result: { stopReason: 'end_turn' } });
    }
    return send({ id: m.id, result: { stopReason: await prompt(m.params.prompt[0].text) } });
  }
  send({ id: m.id, result: handlers[m.method]?.(m.params) ?? {} });
});
