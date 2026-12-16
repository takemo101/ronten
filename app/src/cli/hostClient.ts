// ホストの手元の CLI 向けの HTTP（/api/host/*）。認証のヘッダー（Basic か Access のサービストークン）と X-Requested-With を付け、
// 応答を境界で一度だけ zod で parse する。秘密（パスワード・トークン）はヘッダーにだけ使い、エラー文に出さない。
import { z } from 'zod';
import {
  type AckResult,
  ackResultSchema,
  fail,
  type HostKey,
  type HostOpEntry,
  type HostStatus,
  hostConflictSchema,
  hostFailureSchema,
  hostOpsSchema,
  hostStatusSchema,
  type KeyCreated,
  type KeyScope,
  keyCreatedSchema,
  keyListSchema,
  ok,
  type PublishBody,
  type PublishResult,
  publishResultSchema,
  type Result,
} from '../shared';
import { HOST_AUTHS, type HostAuth } from '../store/host';
import { parseJsonWith } from '../store/parse';

/** 認証の方式（--auth・RONTEN_AUTH の値） */
export function parseHostAuth(text: string): Result<HostAuth, string> {
  const auth = HOST_AUTHS.find((a) => a === text.trim());
  return auth ? ok(auth) : fail(`--auth は basic か access です（"${text}"）`);
}

/** 手元の CLI がホストに入る証明（環境変数から。保存しない） */
export type HostCredentials =
  | { readonly kind: 'basic'; readonly user: string; readonly password: string }
  | { readonly kind: 'access'; readonly clientId: string; readonly clientSecret: string };

/** 証明を環境変数から読む。足りなければ、どの変数が要るかを返す */
export function credentialsFrom(
  auth: HostAuth,
  env: (name: string) => string | undefined,
): Result<HostCredentials, string> {
  if (auth === 'basic') {
    const user = env('RONTEN_HOST_USER');
    const password = env('RONTEN_HOST_PASSWORD');
    return user && password
      ? ok({ kind: 'basic', user, password })
      : fail('ホストに入るユーザー名とパスワードを、環境変数 RONTEN_HOST_USER・RONTEN_HOST_PASSWORD で渡してください');
  }
  const clientId = env('RONTEN_HOST_ACCESS_CLIENT_ID');
  const clientSecret = env('RONTEN_HOST_ACCESS_CLIENT_SECRET');
  return clientId && clientSecret
    ? ok({ kind: 'access', clientId, clientSecret })
    : fail(
        'Cloudflare Access のサービストークンを、環境変数 RONTEN_HOST_ACCESS_CLIENT_ID・RONTEN_HOST_ACCESS_CLIENT_SECRET で渡してください',
      );
}

const LOOPBACK: Readonly<Record<string, true>> = { localhost: true, '127.0.0.1': true, '[::1]': true };

/** ホストの URL を `https://host[/base]`（末尾の / なし）にそろえる。http は手元（127.0.0.1・localhost）だけ（パスワードを平文で送らない） */
export function normalizeHostUrl(text: string): Result<string, string> {
  if (!URL.canParse(text)) return fail(`--url を読めません：${JSON.stringify(text)}（https://… の形で）`);
  const u = new URL(text);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && Object.hasOwn(LOOPBACK, u.hostname)))
    return fail(
      `--url は https:// で始めてください（http:// は手元の 127.0.0.1・localhost だけ）：${JSON.stringify(text)}`,
    );
  if (u.username || u.password) return fail('--url にユーザー名・パスワードを入れないでください（環境変数で渡します）');
  return ok(`${u.origin}${u.pathname.replace(/\/+$/, '')}`);
}

/** ホストの失敗。conflict は publish の 409（pending＝まだ取り込んでいない op がある／version＝状態の版が違う） */
export interface HostFailure {
  readonly conflict?: 'pending' | 'version';
  readonly errors: readonly string[];
}

type Api<T> = Promise<Result<T, HostFailure>>;

const failed = (errors: readonly string[], conflict?: HostFailure['conflict']): Result<never, HostFailure> =>
  fail(conflict === undefined ? { errors } : { conflict, errors });

/** HTTP の状態ごとの案内（ホストが返した理由に添える） */
function statusHint(status: number, auth: HostAuth): string {
  if (status === 401 || (status >= 300 && status < 400))
    return auth === 'basic'
      ? 'ホストに入れません（RONTEN_HOST_USER・RONTEN_HOST_PASSWORD を確かめてください）'
      : 'ホストに入れません（Cloudflare Access のサービストークンと、ホストの RONTEN_USERS の token:<クライアント ID> を確かめてください）';
  if (status === 403) return 'ホストに断られました（この人・この操作は許されていません）';
  if (status === 404)
    return 'ホストにこの経路がありません（ronten host init --force と host deploy でホストを新しくしてください）';
  if (status === 429) return '認証の失敗が続いたので、しばらく入れません（10 分ほど待ってください）';
  if (status === 503) return 'ホストの設定が足りません（host deploy で RONTEN_USERS・Access の設定を渡してください）';
  return `ホストが失敗を返しました（HTTP ${status}）`;
}

export class HostClient {
  readonly #base: string;
  readonly #auth: HostAuth;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #fetch: typeof globalThis.fetch;

  constructor(base: string, credentials: HostCredentials, fetchFn: typeof globalThis.fetch) {
    this.#base = base;
    this.#auth = credentials.kind;
    this.#headers =
      credentials.kind === 'basic'
        ? {
            authorization: `Basic ${Buffer.from(`${credentials.user}:${credentials.password}`, 'utf8').toString('base64')}`,
          }
        : { 'cf-access-client-id': credentials.clientId, 'cf-access-client-secret': credentials.clientSecret };
    this.#fetch = fetchFn;
  }

  async #call<T>(method: 'GET' | 'POST' | 'DELETE', route: string, schema: z.ZodType<T>, body?: unknown): Api<T> {
    const headers: Record<string, string> = { ...this.#headers, 'x-requested-with': 'ronten' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    // 直列化の失敗は ronten の不具合（内部エラー）。受け止めるのは通信と、応答の本文を読む失敗だけ
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let res: Response;
    try {
      res = await this.#fetch(`${this.#base}${route}`, { method, headers, body: payload, redirect: 'manual' });
    } catch (e) {
      return failed([`ホスト ${this.#base} に届きません：${e instanceof Error ? e.message : String(e)}`]);
    }
    let text: string;
    try {
      text = await res.text();
    } catch (e) {
      return failed([`ホスト ${this.#base} の応答を読めません：${e instanceof Error ? e.message : String(e)}`]);
    }
    if (res.ok) {
      const parsed = parseJsonWith(schema, text, `ホストの応答（${route}）`);
      return parsed.ok ? parsed : failed(parsed.errors);
    }
    if (res.status === 409) {
      const conflict = parseJsonWith(hostConflictSchema, text, 'ホストの応答（409）');
      if (conflict.ok) return failed(conflict.value.errors, conflict.value.kind);
    }
    const reason = parseJsonWith(hostFailureSchema, text, 'ホストの応答');
    return failed([statusHint(res.status, this.#auth), ...(reason.ok ? reason.value.errors : [])]);
  }

  status(): Api<HostStatus> {
    return this.#call('GET', '/api/host/status', hostStatusSchema);
  }

  async ops(after: number): Api<readonly HostOpEntry[]> {
    const r = await this.#call('GET', `/api/host/ops?after=${after}`, hostOpsSchema);
    return r.ok ? ok(r.value.ops) : r;
  }

  publish(body: PublishBody): Api<PublishResult> {
    return this.#call('POST', '/api/host/publish', publishResultSchema, body);
  }

  ack(through: number): Api<AckResult> {
    return this.#call('POST', '/api/host/ack', ackResultSchema, { through });
  }

  /** expiresAt：未来の時刻（ISO 8601）か null（無期限） */
  addKey(name: string, scope: KeyScope, expiresAt: string | null): Api<KeyCreated> {
    return this.#call('POST', '/api/host/keys', keyCreatedSchema, { name, scope, expiresAt });
  }

  async listKeys(): Api<readonly HostKey[]> {
    const r = await this.#call('GET', '/api/host/keys', keyListSchema);
    return r.ok ? ok(r.value.keys) : r;
  }

  async deleteKey(id: string): Api<true> {
    const r = await this.#call('DELETE', `/api/host/keys/${encodeURIComponent(id)}`, deletedSchema);
    return r.ok ? ok(true) : r;
  }
}

/** DELETE /api/host/keys/:id の応答 */
const deletedSchema = z.object({ ok: z.literal(true) });
