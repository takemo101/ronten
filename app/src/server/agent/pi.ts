// pi の RPC（`pi --mode rpc`：1 行 1 つの JSON の命令・応答・出来事）と ACP の訳し役。接続（connection.ts）と 1 回の流れ（runner.ts）は、
// 相手が pi でも ACP のまま。pi には道具の前の確認も HTTP の MCP の渡し口も無いので、起動のたびに小さな拡張を読ませる：
//   ronten の道具を足し、ほかのすべての道具（利用者の拡張が足したものも）の前に confirm を出す → ここで ACP の確認に訳す。
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Json = Readonly<Record<string, unknown>>;

/** 訳した結果：相手へ書く行と、こちら（ACP）へ届けるもの */
export interface Translated {
  readonly toAgent?: readonly Json[];
  readonly toClient?: readonly Json[];
}
export interface Dialect {
  outgoing(message: Json): Translated;
  incoming(record: Json): Translated;
}

/** ACP を話さない相手を起こすときに足すもの */
export interface Bridge {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly dialect: Dialect;
  /** 起動が済んだら、読ませたファイルを消す */
  dispose(): void;
}

const GATE = 'ronten-gate';

/** pi に読ませる拡張。確認を先に置く（道具の一覧を取れずに終わっても、確認の無い pi を動かさない：GATE の命令が最後） */
const EXTENSION = `
export default async function (pi) {
  const url = process.env.RONTEN_MCP_URL;
  const token = process.env.RONTEN_MCP_TOKEN;
  // pi が動かすコマンドには渡さない
  delete process.env.RONTEN_MCP_URL;
  delete process.env.RONTEN_MCP_TOKEN;
  const own = new Set();
  pi.on('tool_call', async (event, ctx) => {
    if (own.has(event.toolName)) return;
    let allowed = false;
    try {
      const detail = JSON.stringify({ id: event.toolCallId, input: event.input ?? {} });
      allowed = await ctx.ui.confirm('${GATE}:' + event.toolName, detail);
    } catch {
      allowed = false;
    }
    if (allowed !== true) return { block: true, reason: 'ronten: この操作は許可されていません' };
  });
  const rpc = async (method, params, signal) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal,
    });
    const body = await res.json();
    if (!body.result) throw new Error(body.error?.message ?? 'ronten: HTTP ' + res.status);
    return body.result;
  };
  for (const tool of (await rpc('tools/list', {})).tools) {
    own.add(tool.name);
    pi.registerTool({
      name: tool.name,
      label: tool.name,
      description: tool.description,
      promptSnippet: tool.description.split('\\n')[0],
      parameters: tool.inputSchema,
      async execute(_id, args, signal) {
        const r = await rpc('tools/call', { name: tool.name, arguments: args }, signal);
        if (r.isError) throw new Error(r.content.map((c) => c.text).join('\\n'));
        return { content: r.content, details: {} };
      },
    });
  }
  pi.registerCommand('${GATE}', { description: 'ronten', handler: async () => {} });
}
`;

const get = (o: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>(
    (v, k) => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[k] : undefined),
    o,
  );

/** pi の組み込みの道具 → ACP の種類（ほかは other ＝人に聞く） */
const KINDS: Readonly<Record<string, string>> = {
  read: 'read',
  ls: 'read',
  grep: 'read',
  find: 'read',
  write: 'edit',
  edit: 'edit',
  bash: 'execute',
};

function toolCall(id: unknown, name: string, input: unknown): Json {
  const kind = KINDS[name] ?? 'other';
  // 場所を省いた ls・grep・find は、案件の全体
  const file = get(input, 'path') ?? (kind === 'read' && name !== 'read' ? '.' : undefined);
  const command = get(input, 'command');
  return {
    toolCallId: id,
    kind,
    name,
    title: typeof command === 'string' ? command : typeof file === 'string' ? `${name} ${file}` : name,
    rawInput: input,
    ...(typeof file === 'string' ? { locations: [{ path: file }] } : {}),
  };
}

/** 送った命令ごとの、応答が来たときにすること */
type Step = (record: Json) => Translated;

export function piDialect(): Dialect {
  const steps = new Map<string, Step>();
  let sent = 0;
  let session: unknown = null;
  let messages = 0;
  let models: readonly unknown[] = [];
  let model = '';
  let levels: readonly unknown[] = [];
  let level = '';
  /** 答えを待っている session/prompt の番号 */
  let prompting: unknown;
  let stop = 'end_turn';
  let failure: string | null = null;

  const command = (type: string, fields: Json, step?: Step): Translated => {
    const id = `ronten-${++sent}`;
    if (step) steps.set(id, step);
    return { toAgent: [{ ...fields, id, type }] };
  };
  const reply = (id: unknown, result: unknown): Translated => ({ toClient: [{ id, result }] });
  const fail = (id: unknown, message: unknown): Translated => {
    const text = String(message ?? 'エラー');
    // 鍵・ログインの無いときの pi の文
    const code = /no api key|not logged in|\/login|unauthorized|\b401\b/iu.test(text) ? -32000 : -32603;
    return { toClient: [{ id, error: { code, message: text } }] };
  };
  const update = (fields: Json): Translated => ({
    toClient: [{ method: 'session/update', params: { sessionId: session, update: fields } }],
  });

  const modelId = (m: unknown): string => `${get(m, 'provider')}/${get(m, 'id')}`;
  /** モデルの一覧を ACP の設定項目の形で */
  const configOptions = () => [
    {
      id: 'model',
      category: 'model',
      currentValue: model,
      options: models.map((m) => ({ value: modelId(m), name: `${get(m, 'name')}（${get(m, 'provider')}）` })),
    },
    // 考えないモデルは ["off"] だけを返す
    ...(levels.length > 1
      ? [
          {
            id: 'effort',
            category: 'thought_level',
            currentValue: level,
            options: levels.map((l) => ({ value: String(l), name: String(l) })),
          },
        ]
      : []),
  ];
  /** いまのモデル・考える深さと、選べる深さ（モデルで変わる）を読み直してから、続ける */
  const refresh = (then: () => Translated): Translated =>
    command('get_available_thinking_levels', {}, (r) => {
      const found = get(r, 'data', 'levels');
      levels = Array.isArray(found) ? found : [];
      return command('get_state', {}, (state) => {
        model = modelId(get(state, 'data', 'model'));
        level = String(get(state, 'data', 'thinkingLevel') ?? '');
        return then();
      });
    });

  const requests: Readonly<Record<string, (id: unknown, params: unknown) => Translated>> = {
    // 起きたか → 確認の拡張が読み込まれたか
    initialize: (id) =>
      command('get_state', {}, (state) => {
        if (state.success !== true) return fail(id, state.error);
        session = get(state, 'data', 'sessionId');
        messages = Number(get(state, 'data', 'messageCount') ?? 0);
        return command('get_commands', {}, (r) => {
          const found = get(r, 'data', 'commands');
          if (!Array.isArray(found) || !found.some((c) => get(c, 'name') === GATE))
            return fail(id, '確認を求める拡張を読み込めないので、動かしません');
          return command('get_available_models', {}, (list) => {
            const available = get(list, 'data', 'models');
            models = Array.isArray(available) ? available : [];
            return refresh(() =>
              reply(id, {
                protocolVersion: 1,
                agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } },
              }),
            );
          });
        });
      }),
    // 会話は起動の引数（--session-id）で決まっている
    'session/new': (id) => reply(id, { sessionId: session, configOptions: configOptions() }),
    'session/resume': (id, params) =>
      get(params, 'sessionId') === session && messages > 0
        ? reply(id, { configOptions: configOptions() })
        : fail(id, '前の会話がありません'),
    'session/set_config_option': (id, params) => {
      const value = get(params, 'value');
      const done: Step = (r) =>
        r.success === true ? refresh(() => reply(id, { configOptions: configOptions() })) : fail(id, r.error);
      if (get(params, 'configId') === 'effort')
        // pi は、知らない段階も成功と答える
        return levels.includes(value)
          ? command('set_thinking_level', { level: value }, done)
          : fail(id, 'この深さは一覧にありません');
      const found = models.find((m) => modelId(m) === value);
      if (found === undefined) return fail(id, 'モデルが一覧にありません');
      return command('set_model', { provider: get(found, 'provider'), modelId: get(found, 'id') }, done);
    },
    'session/prompt': (id, params) => {
      const blocks = get(params, 'prompt');
      prompting = id;
      stop = 'end_turn';
      failure = null;
      const message = (Array.isArray(blocks) ? blocks : []).map((b) => get(b, 'text')).join('\n\n');
      return command('prompt', { message }, (r) => {
        const handled = get(r, 'data', 'disposition') === 'handled'; // 利用者の拡張が受けて、走り出さなかった
        if (r.success === true && !handled) return {};
        prompting = undefined;
        return handled ? reply(id, { stopReason: 'end_turn' }) : fail(id, r.error);
      });
    },
  };

  /** 拡張の出した画面。こちらの確認だけを ACP の確認にし、ほか（利用者の拡張のもの）は取りやめで返す（待たせない） */
  const dialog = (record: Json): Translated => {
    const { id, method, title, message } = record;
    if (!['confirm', 'select', 'input', 'editor'].includes(String(method))) return {};
    if (method !== 'confirm' || typeof title !== 'string' || !title.startsWith(`${GATE}:`))
      return { toAgent: [{ type: 'extension_ui_response', id, cancelled: true }] };
    const asked: unknown = JSON.parse(String(message)); // こちらの拡張が書いた JSON
    return {
      toClient: [
        {
          id,
          method: 'session/request_permission',
          params: {
            sessionId: session,
            toolCall: toolCall(get(asked, 'id'), title.slice(GATE.length + 1), get(asked, 'input')),
            options: [
              { optionId: 'yes', kind: 'allow_once' },
              { optionId: 'no', kind: 'reject_once' },
            ],
          },
        },
      ],
    };
  };

  const events: Readonly<Record<string, (record: Json) => Translated>> = {
    response(record) {
      const id = String(record.id);
      const step = steps.get(id);
      steps.delete(id);
      return step?.(record) ?? {};
    },
    message_update(record) {
      const text = get(record, 'assistantMessageEvent', 'delta');
      return get(record, 'assistantMessageEvent', 'type') === 'text_delta' && typeof text === 'string'
        ? update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
        : {};
    },
    // やり直して直ることがあるので、最後のものを見る
    message_end(record) {
      if (get(record, 'message', 'role') !== 'assistant') return {};
      const reason = get(record, 'message', 'stopReason');
      failure = reason === 'error' ? String(get(record, 'message', 'errorMessage') ?? 'エラー') : null;
      stop = reason === 'length' ? 'max_tokens' : 'end_turn';
      return {};
    },
    tool_execution_start: (r) =>
      update({
        sessionUpdate: 'tool_call',
        status: 'in_progress',
        ...toolCall(r.toolCallId, String(r.toolName), r.args),
      }),
    tool_execution_end: (r) =>
      update({
        sessionUpdate: 'tool_call_update',
        toolCallId: r.toolCallId,
        status: r.isError === true ? 'failed' : 'completed',
      }),
    extension_ui_request: dialog,
    agent_settled(record) {
      if (prompting === undefined) return {};
      const id = prompting;
      prompting = undefined;
      if (record.aborted === true) return reply(id, { stopReason: 'cancelled' });
      return failure === null ? reply(id, { stopReason: stop }) : fail(id, failure);
    },
  };

  return {
    outgoing(m) {
      const { method, id } = m;
      if (typeof method !== 'string') {
        const chosen = get(m, 'result', 'outcome', 'optionId') === 'yes';
        return { toAgent: [{ type: 'extension_ui_response', id, confirmed: chosen }] };
      }
      if (method === 'session/cancel') return command('abort', {});
      return requests[method]?.(id, m.params) ?? fail(id, `method not found: ${method}`);
    },
    incoming: (record) => events[String(record.type)]?.(record) ?? {},
  };
}

/** 前の会話の番号（無ければ新しい番号）で起こす。番号の会話が残っていなければ、pi がその番号で新しく始める */
export function piBridge(before: string | null, mcp: { readonly url: string; readonly token: string }): Bridge {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronten-pi-'));
  const file = path.join(dir, 'gate.js');
  fs.writeFileSync(file, EXTENSION, { mode: 0o600 });
  return {
    args: ['--session-id', before ?? randomUUID(), '-e', file],
    env: { RONTEN_MCP_URL: mcp.url, RONTEN_MCP_TOKEN: mcp.token },
    dialect: piDialect(),
    dispose: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
