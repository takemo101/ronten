// MCP の経路（POST /mcp）。認証は API キー（Bearer rtk_…）だけで、Basic・Access は受けない。
// 無い・不正・期限切れ・削除済みのキーは区別せず 401。CORS は開けない。権限（read・write）はツールで分ける（write のツールは write のキーだけ）。
import type { Context } from 'hono';
import {
  applyHostAiInput,
  authenticateApiKey,
  describeHostError,
  handleRpc,
  hostMaterialReader,
  hostStatus,
  type McpReply,
  mcpInternalError,
  mcpParseError,
  openCopy,
  pullOnHost,
  SUPPORTED_VERSIONS,
} from '../shared';
import { HttpError, LIMITS, readJson } from './body';
import type { HostDeps } from './deps';

export function mcpRoute(deps: HostDeps, ipOf: (c: Context) => string): (c: Context) => Promise<Response> {
  const { core } = deps;
  return async (c) => {
    if (c.req.method !== 'POST') return c.text('Method Not Allowed\n', 405, { allow: 'POST' });
    const key = await authenticateApiKey(core, c.req.header('authorization'), ipOf(c));
    if (!key.ok) {
      const throttled = key.errors.some((e) => e.kind === 'throttled');
      return throttled
        ? c.json({ ok: false, errors: describeHostError({ kind: 'throttled' }) }, 429, { 'retry-after': '60' })
        : c.json({ ok: false, errors: ['認証が必要です'] }, 401, { 'www-authenticate': 'Bearer' });
    }
    const version = c.req.header('mcp-protocol-version');
    if (version !== undefined && !SUPPORTED_VERSIONS.some((v) => v === version))
      return c.json(
        { ok: false, errors: [`プロトコルの版 ${version} は使えません（${SUPPORTED_VERSIONS.join('・')}）`] },
        400,
      );
    let body: unknown;
    try {
      body = await readJson(c, LIMITS.op);
    } catch (e) {
      // 本文が JSON でない：JSON-RPC の parse error で伝える（上限を超えたものは onError の 413）
      if (!(e instanceof HttpError) || e.status !== 400) throw e;
      return c.json(mcpParseError().body, 400);
    }
    let reply: McpReply;
    try {
      reply = await handleRpc(
        {
          version: deps.version ?? '0.0.0-dev',
          scope: key.value.scope,
          copy: async () => {
            const opened = await openCopy(core);
            if (!opened.ok) return opened;
            const { state, config, conversationBasis } = opened.value.copy;
            return {
              ok: true,
              value: {
                state,
                config,
                conversationBasis,
                materials: await hostMaterialReader(core),
                now: core.clock.now(),
                host: await hostStatus(core),
                origin: new URL(c.req.url).origin,
              },
            };
          },
          pull: () => pullOnHost(core),
          apply: (input) => applyHostAiInput(core, input, key.value.name),
        },
        body,
      );
    } catch (fault) {
      console.error('ronten host mcp:', fault);
      reply = mcpInternalError();
    }
    return reply.body === undefined
      ? new Response(null, { status: reply.status })
      : new Response(JSON.stringify(reply.body), {
          status: reply.status,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
  };
}
