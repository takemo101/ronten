// テスト用の偽の pi（RPC モード）。argv[2] が振る舞い、argv[3] が起きたことを書くファイル。渡された拡張（-e）は、本当に読み込んで使う。

import fs from 'node:fs';
import { createRequire } from 'node:module';

const [, , act, logFile, ...args] = process.argv;
const after = (name) => args[args.indexOf(name) + 1];
const sessionId = after('--session-id');
const seen = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '');
const log = (...a) => fs.appendFileSync(logFile, `${JSON.stringify(a)}\n`);
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const messageCount = seen().includes(sessionId) ? 2 : 0;

const tools = new Map();
const commands = [];
const gates = [];
const dialogs = new Map();
let seq = 0;
const dialog = (method, title, message) =>
  new Promise((resolve) => {
    const id = `ui-${++seq}`;
    dialogs.set(id, resolve);
    send({ type: 'extension_ui_request', id, method, title, message });
  });
const pi = {
  on: (event, handler) => event === 'tool_call' && gates.push(handler),
  registerTool: (tool) => tools.set(tool.name, tool),
  registerCommand: (name) => commands.push({ name, source: 'extension' }),
};
const extension = after('-e');
const ready = act === 'nogate' ? Promise.resolve() : createRequire(import.meta.url)(extension).default(pi);

/** pi と同じ順：始まりの知らせ → 道具の前の確認 → 実行 → 終わりの知らせ */
async function call(toolName, input) {
  const toolCallId = `call-${++seq}`;
  send({ type: 'tool_execution_start', toolCallId, toolName, args: input });
  let blocked = false;
  for (const gate of gates)
    if ((await gate({ toolCallId, toolName, input }, { ui: { confirm: (t, m) => dialog('confirm', t, m) } }))?.block)
      blocked = true;
  log(toolName, blocked ? 'blocked' : 'ran');
  if (!blocked) await tools.get(toolName)?.execute(toolCallId, input);
  send({ type: 'tool_execution_end', toolCallId, toolName, isError: blocked });
}

async function run() {
  const say = (delta) => send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta } });
  if (act === 'error') {
    send({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: '混んでいます' } });
    return send({ type: 'agent_settled', aborted: false });
  }
  log('token', process.env.RONTEN_MCP_TOKEN ?? null);
  log('user-dialog', await dialog('confirm', '利用者の拡張の確認', ''));
  await call('ronten_digest', {});
  await call('edit', { path: 'docs/memo.md' });
  await call('bash', { command: 'ls' });
  say('前半\u2028');
  say('後半です。');
  send({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } });
  send({ type: 'agent_settled', aborted: false });
}

const MODELS = [
  { provider: 'a', id: 'x/1', name: 'X1' },
  { provider: 'b', id: 'y', name: 'Y' },
];
let model = MODELS[0];
let level = 'low';
const handlers = {
  get_state: () => ({ sessionId, messageCount, model, thinkingLevel: level }),
  get_available_thinking_levels: () => ({ levels: model.id === 'y' ? ['off'] : ['off', 'low', 'high'] }),
  set_thinking_level: (m) => {
    level = m.level;
    log('set_thinking_level', level);
  },
  get_available_models: () => ({ models: MODELS }),
  set_model: (m) => {
    model = MODELS.find((x) => x.id === m.modelId);
    log('set_model', `${m.provider}|${m.modelId}`);
  },
  get_commands: () => ({ commands }),
  prompt: () => ({ disposition: 'started' }),
};
let rest = '';
process.stdin.setEncoding('utf8').on('data', async (chunk) => {
  const lines = (rest + chunk).split('\n');
  rest = lines.pop();
  await ready;
  for (const line of lines) {
    const m = JSON.parse(line);
    if (m.type === 'extension_ui_response') dialogs.get(m.id)(m.cancelled === true ? 'cancelled' : m.confirmed);
    else {
      if (m.type === 'prompt') log('prompt', sessionId);
      send({ type: 'response', id: m.id, command: m.type, success: true, data: handlers[m.type]?.(m) });
      if (m.type === 'prompt') void run();
    }
  }
});
process.stdin.on('end', () => process.exit(0));
