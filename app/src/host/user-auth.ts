// 社内の人の認証（Basic か Cloudflare Access）のミドルウェア。通った人の名前を `user` に置く。
// 失敗は 401・Access で名簿に無い人は 403（理由は出さない）・試行が多すぎれば 429・認証の設定が欠けていれば 503。
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import {
  type AccessError,
  type AccessIdentity,
  AccessKeysUnavailable,
  accessUserName,
  authenticateBasic,
  describeHostError,
  invariant,
  isAccessUser,
  isThrottled,
  type Result,
  throttleKey,
  verifyAccessJwt,
} from '../shared';
import type { HostDeps } from './deps';

/** アプリの変数：認証を通った人（Basic のユーザー名か Access のメールアドレス） */
export type HostAppEnv = { Variables: { user: string } };

/** Cloudflare Access がログインのあとに付ける Cookie（JWT） */
const ACCESS_COOKIE = 'CF_Authorization';
const WWW_AUTHENTICATE = 'Basic realm="ronten", charset="UTF-8"';

const authReply = (c: Context, status: 401 | 403 | 429 | 503, message: string, headers?: Record<string, string>) =>
  c.req.path.startsWith('/api/')
    ? c.json({ ok: false, errors: [message] }, status, headers)
    : c.text(`${message}\n`, status, headers);

export function requireUser(deps: HostDeps, ipOf: (c: Context) => string): MiddlewareHandler<HostAppEnv> {
  const { core, auth } = deps;
  const nowMs = (): number => Date.parse(core.clock.now());
  return async (c, next) => {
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
}
