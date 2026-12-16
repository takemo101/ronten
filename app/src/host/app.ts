// ホスト型（Cloudflare Workers）の HTTP（Hono）。薄く：検査 → ユースケース（shared/host）→ 応答。`node:*` を使わない（Workers でも Node でも動く）。
// `app.request()` で、ポートを開かずに試せる。経路と認証の契約は docs/design.md「ホスト型」。
//
//   社内の人（Basic か Cloudflare Access）：
//     GET  /                    画面（mode: "host"）
//     GET  /api/state           View（host 欄つき）
//     POST /api/op              HumanOp（ask_ai を除く）→ {ok, changes, view}。写しに適用して列に積む
//     GET  /api/material/:id    資料の本文 → {ok, text}
//     GET  /api/whoami          {ok, user}
//     GET  /assets/:file        画面の重い部品（図・数式の chunk とフォント）
//     GET  /api/host/status・GET /api/host/ops?after=・POST /api/host/publish・POST /api/host/ack
//     POST・GET /api/host/keys・DELETE /api/host/keys/:id
//   MCP（API キー。Basic・Access は受けない）：POST /mcp（Bearer rtk_…。read は読むだけ、write は AI の op も写しに書く）
//
// 守り：どの応答にも no-store・nosniff・Referrer-Policy: same-origin。書き込みは Origin があれば自分のオリジンだけ、
// `/api/` の書き込みは `X-Requested-With: ronten` も要る。認証の設定が欠けていれば、すべて 503。
//
// 組み立て：MCP の経路は mcp-route.ts、手元の CLI の管理の経路（/api/host/…）は cli-routes.ts、人の認証は user-auth.ts。
// ミドルウェアの順（応答の見出し → CSRF → MCP（API キー）→ 人の認証 → 経路）は、下の createHostApp に書いた順のとおり。
import { type Context, Hono } from 'hono';
import {
  applyHostOp,
  describeHostError,
  hostView,
  humanOpSchema,
  invariant,
  MATERIAL_ID,
  missingPlaceholder,
  openCopy,
  parseHostInput,
  renderPage,
} from '../shared';
import { HttpError, LIMITS, readJson } from './body';
import { hostCliRoutes } from './cli-routes';
import type { HostDeps } from './deps';
import { mcpRoute } from './mcp-route';
import { pageAssetType } from './page-assets';
import { failFirst, failJson, invalid, statusOf } from './reply';
import { type HostAppEnv, requireUser } from './user-auth';

/** 画面の CSP：画面は 1 つの HTML にスクリプトを埋めてある（'unsafe-inline'）。重い部品とフォントは同じオリジンの /assets。通信は同じオリジンだけ */
const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const defaultClientIp = (req: Request): string => req.headers.get('cf-connecting-ip') ?? 'unknown';

/** ホスト型のアプリ（Hono） */
export type HostApp = Hono<HostAppEnv>;

export function createHostApp(deps: HostDeps): HostApp {
  const { core, auth } = deps;
  invariant(
    auth.mode !== 'access' || deps.accessKeys !== undefined,
    'access には accessKeys（公開鍵の入手先）が要ります',
  );
  const ipOf = (c: Context): string => (deps.clientIp ?? defaultClientIp)(c.req.raw, c.env);

  const app = new Hono<HostAppEnv>();

  // どの応答にも付ける（応答の作り方に依らず、最後に複製して付ける）
  app.use('*', async (c, next) => {
    await next();
    const res = new Response(c.res.body, c.res);
    res.headers.set('x-content-type-options', 'nosniff');
    // no-referrer だと、Chrome は同じオリジンのフォームの POST に `Origin: null` を付ける。外へは送らない
    res.headers.set('referrer-policy', 'same-origin');
    if (!res.headers.has('cache-control')) res.headers.set('cache-control', 'no-store');
    c.res = res;
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ ok: false, errors: [err.message] }, err.status);
    // 保存先の破損・配備の誤り（Defect・Fault）。詳細は応答に出さない（ログへ。秘密は含まれない）
    console.error('ronten host:', err);
    return c.json({ ok: false, errors: ['サーバーの内部エラーです'] }, 500);
  });
  app.notFound((c) => c.json({ ok: false, errors: ['見つかりません'] }, 404));

  /* ---------- CSRF：書き込みは自分のオリジンから。`/api/` は独自のヘッダーも要る ---------- */
  app.use('*', async (c, next) => {
    const reads = c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS';
    if (!reads) {
      const origin = c.req.header('origin');
      if (origin !== undefined && origin !== new URL(c.req.url).origin)
        return c.json({ ok: false, errors: ['Origin が正しくありません'] }, 403);
      if (c.req.path.startsWith('/api/') && c.req.header('x-requested-with') !== 'ronten')
        return c.json({ ok: false, errors: ['X-Requested-With: ronten のヘッダーが必要です'] }, 403);
    }
    await next();
  });

  /* ---------- MCP（API キー。人の認証より前に置く：Basic・Access は受けない） ---------- */
  app.all('/mcp', mcpRoute(deps, ipOf));

  /* ---------- ここから先は社内の人だけ（Basic か Cloudflare Access） ---------- */
  app.use('*', requireUser(deps, ipOf));

  app.get('/favicon.ico', (c) => c.body(null, 204));

  app.get('/assets/:file', async (c) => {
    const name = c.req.param('file');
    const type = pageAssetType(name);
    const got = type === undefined ? undefined : await deps.assets.get(`assets/${name}`);
    if (type === undefined || got === undefined || !got.ok) return c.text('見つかりません\n', 404);
    // 中身は秘密ではない（画面の部品）が、社内の人だけに配る。共有のキャッシュには置かない
    return new Response(got.body, {
      status: 200,
      headers: { 'content-type': type, 'cache-control': 'private, max-age=3600' },
    });
  });

  /* ---------- 画面 ---------- */
  /** 画面の雛形（app.html）。無いのは配備の誤り（Defect） */
  const pageTemplate = async (): Promise<string> => {
    const template = await deps.assets.get('app.html');
    invariant(template?.ok, '画面（app.html）の静的アセットがありません');
    const text = await template.text();
    const missing = missingPlaceholder(text);
    invariant(missing === undefined, `画面（app.html）に ${missing} がありません`);
    return text;
  };

  app.get('/', async (c) => {
    const opened = await openCopy(core);
    if (!opened.ok) {
      const e = opened.errors[0] ?? { kind: 'unpublished' };
      return c.text(`${describeHostError(e).join('\n')}\n`, statusOf(e));
    }
    const view = await hostView(core, opened.value, c.get('user'));
    const page = renderPage(await pageTemplate(), opened.value.copy.config.name || 'ronten', { mode: 'host', view });
    return c.html(page, 200, { 'content-security-policy': PAGE_CSP });
  });

  app.get('/api/whoami', (c) => c.json({ ok: true, user: c.get('user') }));

  app.get('/api/state', async (c) => {
    const opened = await openCopy(core);
    if (!opened.ok) return failFirst(c, opened.errors);
    return c.json(await hostView(core, opened.value, c.get('user')));
  });

  app.post('/api/op', async (c) => {
    const op = parseHostInput(humanOpSchema, await readJson(c, LIMITS.op), '本文');
    if (!op.ok) return invalid(c, op.errors);
    const r = await applyHostOp(core, op.value, c.get('user'));
    if (!r.ok) return failFirst(c, r.errors);
    return c.json({ ok: true, changes: r.value.changes, view: await hostView(core, r.value, c.get('user')) });
  });

  app.get('/api/material/:id', async (c) => {
    const id = c.req.param('id');
    const opened = await openCopy(core);
    if (!opened.ok) return failFirst(c, opened.errors);
    const known = MATERIAL_ID.test(id) && Object.hasOwn(opened.value.copy.state.materials, id);
    const body = known ? await core.store.readMaterial(id) : undefined;
    if (body === undefined) return failJson(c, { kind: 'not-found', what: `資料 ${id} の本文` });
    return c.json({ ok: true, text: body.text });
  });

  /* ---------- 手元の CLI ---------- */
  app.route('/api/host', hostCliRoutes(core));

  app.all('/api/*', (c) => c.json({ ok: false, errors: ['見つかりません'] }, 404));
  return app;
}
