// MCP の JSON-RPC 2.0（Streamable HTTP の、ステートレス・JSON 返し。oshiete から移した）：ホストの MCP（host/mcp.ts）と、
// 画面のサーバーが動かすエージェントへの MCP（server/agent/tools.ts）で同じ。ツールの答えの先頭には、いつもデータの注意。
// プロトコルの誤りは JSON-RPC の error。業務の失敗はツールの結果（isError）。
import { z } from 'zod';
import { parseHostInput } from './host/parse';
import { DATA_NOTICE } from './notice';
import type { Result } from './result';

export const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
const LATEST_VERSION = SUPPORTED_VERSIONS[0];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export type ToolOutcome = Result<string, string>;

/** ツール。D は呼ぶときに渡すもの（写し・案件の場所など） */
export interface McpTool<D> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  /** 何も変えない */
  readonly readOnly: boolean;
  call(deps: D, args: unknown): Promise<ToolOutcome>;
}

export interface McpServer<D> {
  readonly version: string;
  readonly instructions: string;
  /** 見せる（呼べる）ツール */
  readonly tools: readonly McpTool<D>[];
  /** 見せていないツールを呼んだときの断りの文（知らない名前なら undefined） */
  readonly refuse?: (name: string) => string | undefined;
}

export interface McpReply {
  readonly status: number;
  readonly body?: unknown;
}

export const parseToolArgs = <T>(schema: z.ZodType<T>, args: unknown): Result<T, string> =>
  parseHostInput(schema, args ?? {}, 'arguments');

export const mcpJson = (v: unknown): string => JSON.stringify(v, null, 2);

const rpcError = (id: unknown, code: number, message: string, status = 200): McpReply => ({
  status,
  body: { jsonrpc: '2.0', id: id ?? null, error: { code, message } },
});
const rpcResult = (id: unknown, result: unknown): McpReply => ({ status: 200, body: { jsonrpc: '2.0', id, result } });

/** 答え：先頭にデータの注意 */
function toolResult(outcome: ToolOutcome): unknown {
  const text = outcome.ok ? outcome.value : outcome.errors.join('\n');
  return {
    content: [{ type: 'text', text: `${DATA_NOTICE}\n\n${text}` }],
    ...(outcome.ok ? {} : { isError: true }),
  };
}

const callParams = z.object({ name: z.string(), arguments: z.unknown().optional() });
const initializeParams = z.object({ protocolVersion: z.string() });

async function dispatch<D>(
  server: McpServer<D>,
  deps: D,
  id: unknown,
  method: string,
  params: unknown,
): Promise<McpReply> {
  switch (method) {
    case 'initialize': {
      const p = initializeParams.safeParse(params);
      if (!p.success) return rpcError(id, INVALID_PARAMS, 'protocolVersion が必要です');
      const requested = SUPPORTED_VERSIONS.find((v) => v === p.data.protocolVersion);
      return rpcResult(id, {
        protocolVersion: requested ?? LATEST_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'ronten', version: server.version },
        instructions: server.instructions,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, {
        tools: server.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.readOnly, destructiveHint: false },
        })),
      });
    case 'tools/call': {
      const p = callParams.safeParse(params);
      if (!p.success) return rpcError(id, INVALID_PARAMS, 'name（ツール名）が必要です');
      const tool = server.tools.find((t) => t.name === p.data.name);
      if (tool !== undefined) return rpcResult(id, toolResult(await tool.call(deps, p.data.arguments)));
      const refused = server.refuse?.(p.data.name);
      return refused === undefined
        ? rpcError(id, INVALID_PARAMS, `ツール ${p.data.name} はありません`)
        : rpcResult(id, toolResult({ ok: false, errors: [refused] }));
    }
    default:
      return rpcError(id, METHOD_NOT_FOUND, `メソッド ${method} は使えません`);
  }
}

const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string().optional(),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  params: z.unknown().optional(),
});

/** 受けた JSON（本文）を JSON-RPC として処理する。通知（id なし）・クライアントからの応答は 202（本文なし） */
export async function handleMcp<D>(server: McpServer<D>, deps: D, body: unknown): Promise<McpReply> {
  if (Array.isArray(body)) return rpcError(null, INVALID_REQUEST, 'バッチは受けません', 400);
  const message = envelope.safeParse(body);
  if (!message.success) return rpcError(null, INVALID_REQUEST, 'JSON-RPC 2.0 の要求ではありません', 400);
  const { method, id, params } = message.data;
  // クライアントからの応答（method が無く result・error がある）は受けるだけ
  if (method === undefined)
    return typeof body === 'object' && body !== null && ('result' in body || 'error' in body)
      ? { status: 202 }
      : rpcError(id, INVALID_REQUEST, 'method が必要です', 400);
  if (id === undefined) return { status: 202 };
  return dispatch(server, deps, id, method, params);
}

export const mcpParseError = (): McpReply => rpcError(null, PARSE_ERROR, '本文が JSON として読めません', 400);
export const mcpInternalError = (): McpReply => rpcError(null, INTERNAL_ERROR, 'サーバーの内部エラーです', 500);
