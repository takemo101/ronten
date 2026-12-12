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
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import {
  type AccessError,
  type AccessIdentity,
  AccessKeysUnavailable,
  accessUserName,
  ackBodySchema,
  ackOps,
  applyHostAiInput,
  applyHostOp,
  authenticateApiKey,
  authenticateBasic,
  createKey,
  deleteKey,
  describeHostError,
  type HostError,
  handleRpc,
  hostMaterialReader,
  hostOps,
  hostStatus,
  hostView,
  humanOpSchema,
  invariant,
  isAccessUser,
  isThrottled,
  keyAddBodySchema,
  listKeys,
  MATERIAL_ID,
  type McpReply,
  mcpInternalError,
  mcpParseError,
  missingPlaceholder,
  openCopy,
  parseHostInput,
  publishBodySchema,
  publishCopy,
  pullOnHost,
  type Result,
  renderPage,
  SUPPORTED_VERSIONS,
  throttleKey,
  verifyAccessJwt,
} from '../shared';
import { HttpError, LIMITS, readJson } from './body';
import type { HostDeps } from './deps';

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

const ASSET_NAME = /^[\w.-]+\.(js|css|woff2|woff|ttf|svg)$/u;
const ASSET_TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  svg: 'image/svg+xml',
};

/** Cloudflare Access がログインのあとに付ける Cookie（JWT） */
const ACCESS_COOKIE = 'CF_Authorization';
const WWW_AUTHENTICATE = 'Basic realm="ronten", charset="UTF-8"';
const defaultClientIp = (req: Request): string => req.headers.get('cf-connecting-ip') ?? 'unknown';

type FailStatus = 400 | 401 | 403 | 404 | 409 | 429;

function statusOf(e: HostError): FailStatus {
  switch (e.kind) {
    case 'invalid':
    case 'key-limit':
      return 400;
    case 'not-found':
    case 'unpublished':
      return 404;
    case 'pending':
    case 'version':
      return 409;
    case 'unauthorized':
      return 401;
    case 'throttled':
      return 429;
  }
}

type AppEnv = { Variables: { user: string } };

/** ホスト型のアプリ（Hono） */
export type HostApp = Hono<AppEnv>;

export function createHostApp(deps: HostDeps): HostApp {
  const { core, auth } = deps;
  invariant(
    auth.mode !== 'access' || deps.accessKeys !== undefined,
    'access には accessKeys（公開鍵の入手先）が要ります',
  );
  const ipOf = (c: Context): string => (deps.clientIp ?? defaultClientIp)(c.req.raw, c.env);
  const nowMs = (): number => Date.parse(core.clock.now());

  const failJson = (c: Context, e: HostError): Response =>
    c.json(
      {
        ok: false,
        ...(e.kind === 'pending' || e.kind === 'version' ? { kind: e.kind } : {}),
        errors: describeHostError(e),
      },
      statusOf(e),
    );
  const invalid = (c: Context, errors: readonly string[]): Response => failJson(c, { kind: 'invalid', errors });

  const app = new Hono<AppEnv>();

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

  /* ---------- MCP（API キー。Basic・Access は受けない） ---------- */
  // POST だけ。認証は Bearer rtk_…（無い・不正・期限切れ・削除済みは区別せず 401）。CORS は開けない。
  // 権限（read・write）はツールで分ける（write のツールは write のキーだけ）
  app.all('/mcp', async (c) => {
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
            const { state, config } = opened.value.copy;
            return {
              ok: true,
              value: {
                state,
                config,
                materials: await hostMaterialReader(core),
                now: core.clock.now(),
                host: await hostStatus(core),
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
  });

  /* ---------- 社内の人：Basic か Cloudflare Access（失敗は 401・Access で名簿に無い人は 403。理由は出さない） ---------- */
  const authReply = (c: Context, status: 401 | 403 | 429 | 503, message: string, headers?: Record<string, string>) =>
    c.req.path.startsWith('/api/')
      ? c.json({ ok: false, errors: [message] }, status, headers)
      : c.text(`${message}\n`, status, headers);

  const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (auth.mode === 'misconfigured') return authReply(c, 503, `ronten: ${auth.reason}`);
    if (auth.mode === 'basic') {
      const key = throttleKey('basic', ipOf(c));
      if (await isThrottled(core.store.attempts, key, nowMs()))
        return authReply(c, 429, describeHostError({ kind: 'throttled' }).join(''), { 'retry-after': '600' });
      const user = authenticateBasic(auth.users, c.req.header('authorization'));
      if (user === undefined) {
        await core.store.attempts.record(key, nowMs());
        return authReply(c, 401, '認証が必要です', { 'www-authenticate': WWW_AUTHENTICATE });
      }
      c.set('user', user);
      return next();
    }
    // Access：JWT（ヘッダー、無ければ Cookie）を公開鍵で検証してから名簿と照らす。検証の前にヘッダーを信用しない
    invariant(deps.accessKeys !== undefined, '到達しない：Access の公開鍵の入手先');
    const token = c.req.header('cf-access-jwt-assertion') ?? getCookie(c, ACCESS_COOKIE);
    if (token === undefined || token === '') return authReply(c, 401, '認証が必要です');
    let verified: Result<AccessIdentity, AccessError>;
    try {
      verified = await verifyAccessJwt(token, auth, deps.accessKeys, nowMs());
    } catch (e) {
      if (!(e instanceof AccessKeysUnavailable)) throw e;
      console.error('ronten host:', e);
      return authReply(c, 503, 'ronten: Access の公開鍵を取得できません。しばらくしてから、やり直してください');
    }
    if (!verified.ok) return authReply(c, 401, '認証が必要です');
    if (!isAccessUser(auth.users, verified.value)) return authReply(c, 403, 'このホストを使う権限がありません');
    c.set('user', accessUserName(verified.value));
    return next();
  };
  app.use('*', requireUser);

  app.get('/favicon.ico', (c) => c.body(null, 204));

  app.get('/assets/:file', async (c) => {
    const name = c.req.param('file');
    const ext = ASSET_NAME.exec(name)?.[1];
    const type = ext === undefined ? undefined : ASSET_TYPES[ext];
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

  /** 失敗の最初の 1 つで応答する（ユースケースの失敗は 1 つずつ） */
  const failFirst = (c: Context, errors: readonly HostError[]): Response =>
    failJson(c, errors[0] ?? { kind: 'invalid', errors: ['不明な失敗です'] });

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
  app.get('/api/host/status', async (c) => c.json(await hostStatus(core)));

  app.get('/api/host/ops', async (c) => {
    const raw = c.req.query('after') ?? '0';
    if (!/^\d{1,15}$/.test(raw)) return invalid(c, ['after は 0 以上の整数にしてください']);
    return c.json(await hostOps(core, Number(raw)));
  });

  app.post('/api/host/publish', async (c) => {
    const body = parseHostInput(publishBodySchema, await readJson(c, LIMITS.publish), '本文');
    if (!body.ok) return invalid(c, body.errors);
    const r = await publishCopy(core, body.value);
    return r.ok ? c.json(r.value) : failFirst(c, r.errors);
  });

  app.post('/api/host/ack', async (c) => {
    const body = parseHostInput(ackBodySchema, await readJson(c, LIMITS.small), '本文');
    if (!body.ok) return invalid(c, body.errors);
    return c.json(await ackOps(core, body.value.through));
  });

  app.get('/api/host/keys', async (c) => c.json({ keys: await listKeys(core) }));

  app.post('/api/host/keys', async (c) => {
    const body = parseHostInput(keyAddBodySchema, await readJson(c, LIMITS.small), '本文');
    if (!body.ok) return invalid(c, body.errors);
    const r = await createKey(core, body.value);
    return r.ok ? c.json(r.value) : failFirst(c, r.errors);
  });

  app.delete('/api/host/keys/:id', async (c) => {
    const r = await deleteKey(core, c.req.param('id'));
    return r.ok ? c.json({ ok: true }) : failFirst(c, r.errors);
  });

  app.all('/api/*', (c) => c.json({ ok: false, errors: ['見つかりません'] }, 404));
  return app;
}
