// 画面のサーバー（Hono）。要求を受けて応答を返すだけなので、`app.request()` でポートを開かずに試せる。
//
//   GET  /?t=<token>   合言葉を Cookie（HttpOnly・SameSite=Strict）に移して / へ 302
//   GET  /             画面（mode: "live"）
//   GET  /api/state    View（案件のまとめは、画面が view から組む）
//   POST /api/op       HumanOp → {ok, view}（受信箱に積む。エージェントの次の `pull` が受け取る）
//   GET  /api/material/:id  資料の本文 → {ok, text}（無い ID・本文のファイルが無いは 404）
//   GET  /api/ping     CLI の疎通の確認
//   GET  /assets/:file 画面の重い部品（図・数式の chunk とフォント）。`<publicDir>/assets/` の中だけ。合言葉は要らない
//
// 守り：Host が 127.0.0.1:<port> / localhost:<port> 以外は 403。POST の Origin が付いていて自分でなければ 403。
// 合言葉は Cookie か、CLI 用のヘッダ `x-ronten-token`（/assets は案件のデータではなく、コードとフォントなので要らない）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Context, Hono } from 'hono';
import { type Clock, humanOpSchema, MATERIAL_ID } from '../shared';
import { materialReader } from '../store/materials';
import { parseJsonWith } from '../store/parse';
import { applyHuman, type ProjectData, projectView, readProject } from '../store/project';
import { loadTemplate, renderPage } from './html';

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
}

const sha256 = (s: string): Buffer => crypto.createHash('sha256').update(s).digest();

/** 配る部品の名前（区切りの無い 1 つの名前）と、拡張子 → Content-Type */
const ASSET_NAME = /^[\w.-]+\.(js|css|woff2|woff|ttf|svg)$/u;
const ASSET_TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  svg: 'image/svg+xml',
};

export function createApp(opts: AppOptions): Hono {
  const { root, token, port, publicDir, clock } = opts;
  const cookieName = `ronten_t_${port}`;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  const tokenHash = sha256(token);
  const sameToken = (v: string | null | undefined): boolean =>
    typeof v === 'string' && crypto.timingSafeEqual(sha256(v), tokenHash);
  const cookieOf = (c: Context): string | undefined => {
    for (const part of (c.req.header('cookie') ?? '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === cookieName) return part.slice(i + 1).trim();
    }
    return undefined;
  };
  const authed = (c: Context): boolean => sameToken(cookieOf(c)) || sameToken(c.req.header('x-ronten-token'));

  const viewOf = (data: ProjectData) => projectView(root, data, 'live', clock.now());
  const failure = (c: Context, errors: readonly string[], status: 400 | 401 | 403 | 404 | 413 = 400): Response =>
    c.json({ ok: false, errors }, status);

  /** 本文を上限まで読む（ストリームで読み、超えたらそこで読むのをやめて 413。長さの宣言は信じない） */
  async function readBody(c: Context): Promise<{ ok: true; text: string } | { ok: false; res: Response }> {
    const tooLarge = () => ({ ok: false, res: failure(c, ['本文が大きすぎます（1MB まで）'], 413) }) as const;
    const declared = Number(c.req.header('content-length'));
    if (Number.isFinite(declared) && declared > BODY_LIMIT) return tooLarge();
    const stream = c.req.raw.body;
    if (stream === null) return { ok: true, text: '' };
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > BODY_LIMIT) {
        await reader.cancel();
        return tooLarge();
      }
      chunks.push(value);
    }
    return { ok: true, text: Buffer.concat(chunks).toString('utf8') };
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
    const ext = ASSET_NAME.exec(name)?.[1];
    const type = ext === undefined ? undefined : ASSET_TYPES[ext];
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
      return c.text('合言葉がありません。ronten open が返した URL（?t= つき）から開き直してください\n', 401);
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
    const view = viewOf(r.value);
    if (!view.ok) return failure(c, view.errors);
    return c.json({ ok: true, changes: r.value.changes, view: view.value });
  });

  app.all('/api/*', (c) => failure(c, ['見つかりません'], 404));
  app.notFound((c) => c.json({ ok: false, errors: ['見つかりません'] }, 404));
  return app;
}
