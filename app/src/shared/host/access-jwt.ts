// Cloudflare Access の JWT の検証（oshiete から移した）。WebCrypto だけ（RSASSA-PKCS1-v1_5・SHA-256＝`RS256`）。Node 22 と Workers の両方で動く。
// ヘッダーも Cookie も、ここで検証してからでないと、信用しない（`workers.dev` の URL は、Access を通らずに直接開けるため）。
// 失敗の理由（`AccessError`）は、ログ・テストのためのもの。応答の本文には出さない。
import { z } from 'zod';
import { fail, ok, type Result } from '../result';
import { fromBase64Url, utf8 } from './encoding';

/** 公開鍵を取る先の、設定 */
export interface AccessConfig {
  /** チーム名（`<team>.cloudflareaccess.com` の `<team>`） */
  readonly team: string;
  /** Access のアプリケーションの AUD タグ */
  readonly aud: string;
}

/** 検証できた、呼び出し元 */
export type AccessIdentity =
  | { readonly kind: 'person'; readonly email: string }
  /** サービストークン（CLI 用）。`clientId` は、JWT の `common_name` */
  | { readonly kind: 'token'; readonly clientId: string };

export type AccessError =
  | { readonly kind: 'malformed' }
  | { readonly kind: 'unsupported-alg' }
  | { readonly kind: 'unknown-key' }
  | { readonly kind: 'bad-signature' }
  | { readonly kind: 'wrong-issuer' }
  | { readonly kind: 'wrong-audience' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'not-yet-valid' }
  | { readonly kind: 'no-identity' };

/** JWKS の 1 つの鍵（`kid` で選ぶ） */
export type AccessJwk = JsonWebKey & { readonly kid?: string };

/** 公開鍵（JWKS）の入手先（ポート）。実装は、`host/access-keys.ts`（キャッシュつきの fetch） */
export interface AccessKeys {
  /** `refresh: true` は、「いまの鍵に、`kid` が無かった」ときの取り直し。実装は、回数を絞ってよい */
  jwks(team: string, opts: { readonly refresh: boolean }): Promise<readonly AccessJwk[]>;
}

/** 公開鍵を取れない（ネットワーク・Cloudflare の不調）。認証の失敗ではない */
export class AccessKeysUnavailable extends Error {
  override readonly name = 'AccessKeysUnavailable';
}

export const ACCESS_LEEWAY_SECONDS = 60;
export const accessIssuer = (team: string): string => `https://${team}.cloudflareaccess.com`;

const headerSchema = z.object({ alg: z.string(), kid: z.string().optional() });
const claimsSchema = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nbf: z.number().optional(),
  email: z.string().optional(),
  common_name: z.string().optional(),
});

/** base64url の JSON を、zod で読む。読めなければ undefined */
function parsePart<T extends z.ZodType>(part: string, schema: T): z.output<T> | undefined {
  const bytes = fromBase64Url(part);
  if (bytes === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // 壊れた JWT（外からの入力）。読めなかったものとして返す
    return undefined;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

async function signatureValid(jwk: JsonWebKey, signature: Uint8Array<ArrayBuffer>, signed: string): Promise<boolean> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey('jwk', jwk, RS256, false, ['verify']);
  } catch {
    // 読めない公開鍵（JWKS は、外からの入力）。この鍵では、確かめられない
    return false;
  }
  return crypto.subtle.verify(RS256.name, key, signature, utf8(signed));
}

/** `kid` に合う鍵。なければ、1 度だけ取り直す（取り直しの回数は、`AccessKeys` が絞る） */
async function keyOf(kid: string, team: string, keys: AccessKeys): Promise<AccessJwk | undefined> {
  const cached = (await keys.jwks(team, { refresh: false })).find((k) => k.kid === kid);
  if (cached !== undefined) return cached;
  return (await keys.jwks(team, { refresh: true })).find((k) => k.kid === kid);
}

/**
 * JWT を検証する：`alg` は `RS256` だけ・署名・`iss`・`aud`・`exp`・`nbf`（猶予 60 秒）。
 * 人は `email`、サービストークンは `common_name`。`AccessKeysUnavailable` は、そのまま投げる（認証の失敗ではない）。
 */
export async function verifyAccessJwt(
  token: string,
  cfg: AccessConfig,
  keys: AccessKeys,
  nowMs: number,
): Promise<Result<AccessIdentity, AccessError>> {
  const parts = token.split('.');
  const [h, p, s] = parts;
  if (parts.length !== 3 || h === undefined || p === undefined || s === undefined) return fail({ kind: 'malformed' });
  const header = parsePart(h, headerSchema);
  if (header === undefined) return fail({ kind: 'malformed' });
  if (header.alg !== 'RS256') return fail({ kind: 'unsupported-alg' });
  const signature = fromBase64Url(s);
  if (signature === undefined || header.kid === undefined) return fail({ kind: 'malformed' });
  const jwk = await keyOf(header.kid, cfg.team, keys);
  if (jwk === undefined) return fail({ kind: 'unknown-key' });
  if (!(await signatureValid(jwk, signature, `${h}.${p}`))) return fail({ kind: 'bad-signature' });

  // 署名が正しいので、中身は、Cloudflare が書いたもの。あとは、この Worker 宛てか・期限内かを確かめる
  const claims = parsePart(p, claimsSchema);
  if (claims === undefined) return fail({ kind: 'malformed' });
  if (claims.iss !== accessIssuer(cfg.team)) return fail({ kind: 'wrong-issuer' });
  if (!(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(cfg.aud))
    return fail({ kind: 'wrong-audience' });
  const nowSeconds = nowMs / 1000;
  if (nowSeconds > claims.exp + ACCESS_LEEWAY_SECONDS) return fail({ kind: 'expired' });
  if (claims.nbf !== undefined && nowSeconds < claims.nbf - ACCESS_LEEWAY_SECONDS)
    return fail({ kind: 'not-yet-valid' });
  if (claims.email !== undefined && claims.email !== '') return ok({ kind: 'person', email: claims.email });
  if (claims.common_name !== undefined && claims.common_name !== '') {
    return ok({ kind: 'token', clientId: claims.common_name });
  }
  return fail({ kind: 'no-identity' });
}
