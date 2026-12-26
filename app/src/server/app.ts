// 画面のサーバー（Hono）。要求を受けて応答を返すだけなので、`app.request()` でポートを開かずに試せる。
//
//   GET  /?t=<token>   合言葉を Cookie（HttpOnly・SameSite=Strict）に移して / へ 302
//   GET  /             画面（mode: "live"）
//   GET  /api/state    View（案件のまとめは、画面が view から組む）
//   POST /api/op       HumanOp → {ok, view}（受信箱に積む。エージェントの次の `pull` が受け取る）
//   GET  /api/material/:id  資料の本文 → {ok, text}（無い ID・本文のファイルが無いは 404）
//   GET  /api/ping     CLI の疎通の確認
//   GET  /api/agent    画面から動かすエージェントの今（agentViewSchema）
//   POST /api/agent/select {agent}・/settings（選べるモデル・考える深さを読む）・/setting {kind, value}・/run・/stop・/answer {request, allow} → {ok, agent}
//   POST /mcp          そのエージェントの道具（JSON-RPC。起動ごとのエージェント用の合言葉。画面の合言葉では入れない）
//   GET  /assets/:file 画面の重い部品（図・数式の chunk とフォント）。`<publicDir>/assets/` の中だけ。合言葉は要らない
//
// 守り：Host が 127.0.0.1:<port> / localhost:<port> 以外は 403。POST の Origin が付いていて自分でなければ 403。
// 合言葉は Cookie か、CLI 用のヘッダ `x-ronten-token`（/assets は案件のデータではなく、コードとフォントなので要らない）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { pageAssetType } from '../host/page-assets';
import { bodyTooLargeMessage, readBodyBytes } from '../host/request-body';
import {
  AGENT_SETTING_KINDS,
  agentIdSchema,
  type Clock,
  handleMcp,
  humanOpSchema,
  MATERIAL_ID,
  mcpParseError,
  renderPage,
} from '../shared';
import { materialReader } from '../store/materials';
import { parseJsonWith } from '../store/parse';
import { applyHuman, type ProjectData, projectView, readProject } from '../store/project';
import type { AgentRunner } from './agent/runner';
import { agentMcp } from './agent/tools';
import { loadTemplate } from './html';

/** 本文の上限 */
export const BODY_LIMIT = 1024 * 1024;

export interface AppOptions {
  readonly root: string;
  readonly token: string;
  /** 待ち受けているポート。Host・Origin の検査と Cookie の名前に使う */
  readonly port: number;
  /** 画面の雛形（app.html）の置き場 */
  readonly publicDir: string;
  readonly clock: Clock;
  /** 画面から動かすエージェント。省くと、その経路は無い */
  readonly agent?: {
    readonly runner: AgentRunner;
    /** エージェントが `/mcp` に入る合言葉（画面の合言葉とは別。AI の op だけ） */
    readonly token: string;
    readonly version: string;
    readonly skillDir: string;
  };
}

const selectSchema = z.object({ agent: agentIdSchema.nullable() });
const settingSchema = z.object({ kind: z.enum(AGENT_SETTING_KINDS), value: z.string() });
const answerSchema = z.object({ request: z.number().int(), allow: z.boolean() });

const sha256 = (s: string): Buffer => crypto.createHash('sha256').update(s).digest();

export function createApp(opts: AppOptions): Hono {
  const { root, token, port, publicDir, clock, agent } = opts;
  const cookieName = `ronten_t_${port}`;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  const tokenHash = sha256(token);
  const sameAs = (hash: Buffer, v: string | null | undefined): boolean =>
    typeof v === 'string' && crypto.timingSafeEqual(sha256(v), hash);
  const sameToken = (v: string | null | undefined): boolean => sameAs(tokenHash, v);
  const cookieOf = (c: Context): string | undefined => {
    for (const part of (c.req.header('cookie') ?? '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === cookieName) return part.slice(i + 1).trim();
    }
    return undefined;
  };
  const authed = (c: Context): boolean => sameToken(cookieOf(c)) || sameToken(c.req.header('x-ronten-token'));

  // 画面から動かすエージェントを選んでいれば、つながっている（頼めばすぐ動く）
  const viewOf = (data: ProjectData) =>
    projectView(root, data, 'live', clock.now(), agent !== undefined && agent.runner.view().selected !== null);
  const failure = (c: Context, errors: readonly string[], status: 400 | 401 | 403 | 404 | 413 = 400): Response =>
    c.json({ ok: false, errors }, status);

  /** 本文を上限まで読む（超えたら 413）。文字は先頭の BOM も文字のまま読む（JSON としては読めない） */
  async function readBody(c: Context): Promise<{ ok: true; text: string } | { ok: false; res: Response }> {
    const bytes = await readBodyBytes(c.req.raw, BODY_LIMIT);
    if (bytes === undefined) return { ok: false, res: failure(c, [bodyTooLargeMessage(BODY_LIMIT)], 413) };
    return { ok: true, text: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8') };
  }

  const app = new Hono();

  app.use('*', async (c, next) => {
    c.header('cache-control', 'no-store');
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'no-referrer');
    if (!hosts.has((c.req.header('host') ?? '').toLowerCase())) return c.text('Host が正しくありません\n', 403);
    const origin = c.req.header('origin');
    if (c.req.method === 'POST' && origin !== undefined && !origins.has(origin))
      return c.text('Origin が正しくありません\n', 403);
    await next();
  });

  app.onError((err, c) => c.json({ ok: false, errors: [`サーバーの内部エラー：${err.message}`] }, 500));

  app.get('/favicon.ico', (c) => c.body(null, 204));

  app.get('/assets/:file', (c) => {
    const name = c.req.param('file');
    const type = pageAssetType(name);
    if (type === undefined) return c.text('見つかりません\n', 404);
    const file = path.join(publicDir, 'assets', name);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return c.text('見つかりません\n', 404);
    c.header('content-type', type);
    return c.body(fs.readFileSync(file));
  });

  app.get('/', (c) => {
    const t = c.req.query('t');
    if (t !== undefined && sameToken(t)) {
      c.header('set-cookie', `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/`);
      return c.redirect('/', 302);
    }
    if (!authed(c))
      return c.text(
        '合言葉がありません（このブラウザでまだ開いていないか、画面のサーバーを起動し直しました）。会話で「画面を開いて」と言うか、ronten open が返した URL（?t= つき）から開き直してください\n',
        401,
      );
    const data = readProject(root, clock.now());
    if (!data.ok) return c.text(`${data.errors.join('\n')}\n`, 400);
    const view = viewOf(data.value);
    if (!view.ok) return c.text(`${view.errors.join('\n')}\n`, 400);
    const page = renderPage(loadTemplate(publicDir), data.value.config.name || 'ronten', {
      mode: 'live',
      view: view.value,
    });
    return c.html(page);
  });

  if (agent) {
    const mcp = agentMcp(agent.version);
    const mcpHash = sha256(`Bearer ${agent.token}`);
    app.post('/mcp', async (c) => {
      if (!sameAs(mcpHash, c.req.header('authorization'))) return failure(c, ['認証が必要です'], 401);
      const body = await readBody(c);
      if (!body.ok) return body.res;
      let json: unknown;
      try {
        json = JSON.parse(body.text);
      } catch {
        return c.json(mcpParseError().body, 400);
      }
      const reply = await handleMcp(mcp, { root, clock, skillDir: agent.skillDir, watch: agent.runner.watch }, json);
      return reply.body === undefined
        ? new Response(null, { status: reply.status })
        : new Response(JSON.stringify(reply.body), {
            status: reply.status,
            headers: { 'content-type': 'application/json' },
          });
    });
    app.all('/mcp', (c) => c.text('Method Not Allowed\n', 405, { allow: 'POST' }));
  }

  app.use('/api/*', async (c, next) => {
    if (!authed(c)) return failure(c, ['合言葉がありません（ronten open が返した URL から開き直してください）'], 401);
    await next();
  });

  app.get('/api/ping', (c) => c.json({ ok: true, pid: process.pid }));

  app.get('/api/material/:id', (c) => {
    const id = c.req.param('id');
    const data = readProject(root, clock.now());
    if (!data.ok) return failure(c, data.errors);
    const material = MATERIAL_ID.test(id) ? data.value.state.materials[id] : undefined;
    if (!material) return failure(c, [`資料 ${id} はありません`], 404);
    const body = materialReader(root)(material.id);
    if (body === null) return failure(c, [`資料 ${id} の本文のファイルがありません`], 404);
    return c.json({ ok: true, text: body.text });
  });

  app.get('/api/state', (c) => {
    const data = readProject(root, clock.now());
    if (!data.ok) return failure(c, data.errors);
    const view = viewOf(data.value);
    return view.ok ? c.json(view.value) : failure(c, view.errors);
  });

  app.post('/api/op', async (c) => {
    const body = await readBody(c);
    if (!body.ok) return body.res;
    const op = parseJsonWith(humanOpSchema, body.text, '本文');
    if (!op.ok) return failure(c, op.errors);
    const r = await applyHuman(root, op.value, clock);
    if (!r.ok) return failure(c, r.errors);
    if (op.value.op === 'ask_ai') agent?.runner.poke('ask');
    if (op.value.op === 'clear_ai') agent?.runner.forget();
    const view = viewOf(r.value);
    if (!view.ok) return failure(c, view.errors);
    return c.json({ ok: true, changes: r.value.changes, view: view.value });
  });

  if (agent) {
    const { runner } = agent;
    const now = (c: Context) => c.json({ ok: true, agent: runner.view() });
    app.get('/api/agent', now);
    app.post('/api/agent/select', async (c) => {
      const body = await readBody(c);
      if (!body.ok) return body.res;
      const input = parseJsonWith(selectSchema, body.text, '本文');
      if (!input.ok) return failure(c, input.errors);
      const why = runner.select(input.value.agent);
      return why === null ? now(c) : failure(c, [why]);
    });
    app.post('/api/agent/settings', async (c) => {
      await runner.loadSettings();
      return now(c);
    });
    app.post('/api/agent/setting', async (c) => {
      const body = await readBody(c);
      if (!body.ok) return body.res;
      const input = parseJsonWith(settingSchema, body.text, '本文');
      if (!input.ok) return failure(c, input.errors);
      const why = await runner.selectSetting(input.value.kind, input.value.value);
      return why === null ? now(c) : failure(c, [why]);
    });
    app.post('/api/agent/run', (c) => {
      runner.poke('continue');
      return now(c);
    });
    app.post('/api/agent/stop', (c) => {
      runner.stop();
      return now(c);
    });
    app.post('/api/agent/answer', async (c) => {
      const body = await readBody(c);
      if (!body.ok) return body.res;
      const input = parseJsonWith(answerSchema, body.text, '本文');
      if (!input.ok) return failure(c, input.errors);
      return runner.answer(input.value.request, input.value.allow)
        ? now(c)
        : failure(c, ['もう答えの要らない確認です']);
    });
  }

  app.all('/api/*', (c) => failure(c, ['見つかりません'], 404));
  app.notFound((c) => c.json({ ok: false, errors: ['見つかりません'] }, 404));
  return app;
}
