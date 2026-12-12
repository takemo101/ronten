// Cloudflare Access の公開鍵（JWKS）を、`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` から取る（ポート `AccessKeys` のアダプタ）。
// 1 時間キャッシュ。`kid` が見つからないときの取り直し（`refresh: true`）は、1 分に 1 回まで（失敗した試みも数える）。
// 取れないとき：古い鍵が残っていればそれを使い、なければ `AccessKeysUnavailable`（認証の失敗ではない）。
import { z } from 'zod';
import { type AccessJwk, type AccessKeys, AccessKeysUnavailable, accessIssuer } from '../shared';

export const ACCESS_KEYS_TTL_MS = 60 * 60 * 1000;
export const ACCESS_KEYS_REFRESH_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

const jwksSchema = z.object({ keys: z.array(z.unknown()) });
const rsaKeySchema = z.object({ kty: z.literal('RSA'), kid: z.string(), n: z.string(), e: z.string() }).loose();

/** JWKS の JSON から、RSA の公開鍵だけを読む（`kid`・`n`・`e` があるもの）。形が違えば undefined */
export function parseJwks(json: unknown): readonly AccessJwk[] | undefined {
  const parsed = jwksSchema.safeParse(json);
  if (!parsed.success) return undefined;
  return parsed.data.keys.flatMap((key) => {
    const rsa = rsaKeySchema.safeParse(key);
    return rsa.success ? [rsa.data] : [];
  });
}

export const accessCertsUrl = (team: string): string => `${accessIssuer(team)}/cdn-cgi/access/certs`;

interface Cached {
  /** 最後に取れた鍵（まだ 1 度も取れていなければ undefined） */
  keys: readonly AccessJwk[] | undefined;
  /** 最後に取りに行った時刻（成功も失敗も） */
  triedAt: number;
  /** 最後に取れた時刻 */
  fetchedAt: number | undefined;
}

export interface AccessKeysOptions {
  readonly nowMs: () => number;
  /** 既定は、グローバルの `fetch` */
  readonly fetch?: typeof fetch;
}

export function createAccessKeys(opts: AccessKeysOptions): AccessKeys {
  const doFetch = opts.fetch ?? fetch;
  const cache = new Map<string, Cached>();
  const inFlight = new Map<string, Promise<readonly AccessJwk[]>>();

  async function download(team: string): Promise<readonly AccessJwk[]> {
    let res: Response;
    try {
      res = await doFetch(accessCertsUrl(team), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (e) {
      throw new AccessKeysUnavailable('Access の公開鍵を取得できません', { cause: e });
    }
    if (!res.ok) throw new AccessKeysUnavailable(`Access の公開鍵を取得できません（${res.status}）`);
    const keys = parseJwks(await res.json().catch(() => undefined));
    if (keys === undefined) throw new AccessKeysUnavailable('Access の公開鍵の形式が正しくありません');
    return keys;
  }

  /** 取りに行く（同時の要求は、1 回にまとめる）。失敗しても、試した時刻は残す。古い鍵があれば、それを返す */
  function reload(team: string, previous: Cached | undefined): Promise<readonly AccessJwk[]> {
    const running = inFlight.get(team);
    if (running !== undefined) return running;
    const triedAt = opts.nowMs();
    const job = download(team)
      .then((keys) => {
        cache.set(team, { keys, triedAt, fetchedAt: triedAt });
        return keys;
      })
      .catch((e: unknown) => {
        cache.set(team, { keys: previous?.keys, triedAt, fetchedAt: previous?.fetchedAt });
        if (previous?.keys !== undefined) return previous.keys;
        throw e;
      })
      .finally(() => inFlight.delete(team));
    inFlight.set(team, job);
    return job;
  }

  return {
    async jwks(team, { refresh }) {
      const now = opts.nowMs();
      const hit = cache.get(team);
      // 試したばかり（1 分以内）なら、取り直さない：要求のたびに、Cloudflare を叩かない
      const justTried = hit !== undefined && now - hit.triedAt < ACCESS_KEYS_REFRESH_MS;
      if (hit?.keys === undefined) {
        if (justTried) throw new AccessKeysUnavailable('Access の公開鍵を取得できません');
        return reload(team, hit);
      }
      const expired = hit.fetchedAt === undefined || now - hit.fetchedAt >= ACCESS_KEYS_TTL_MS;
      return (expired || refresh) && !justTried ? reload(team, hit) : hit.keys;
    },
  };
}
