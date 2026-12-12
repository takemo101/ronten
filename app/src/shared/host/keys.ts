// API キー：`/mcp` に入る鍵。形は `rtk_` ＋ 32 バイトの乱数の base64url（43 文字）。保存するのは SHA-256 のハッシュだけ
// （平文は作った応答だけ）。権限は read（読むツールだけ）か write（読む＋AI の op。人の決める op は無い）。
// 期限つき（無期限もある）。削除すると、すぐ使えなくなる。
// 秘密・ハッシュは、ログ・エラーに出さない。
import { fail, invariant, ok, type Result } from '../result';
import { sha256Hex } from '../sha256';
import type { HostCore } from './core';
import { toBase64Url, toHex } from './encoding';
import type { HostError } from './errors';
import type { StoredKey } from './ports';
import { isThrottled, throttleKey } from './throttle';
import type { HostKey, KeyAddBody, KeyCreated } from './wire';

/** 1 つのホストに持てるキーの数 */
export const API_KEYS_MAX = 50;
/** `/mcp` の回数の制限：キーごとに 1 分に 120 回 */
export const MCP_RATE_LIMIT = 120;
export const MCP_RATE_WINDOW_MS = 60_000;
/** `lastUsedAt` の更新は、この間隔より近ければ間引く */
const TOUCH_INTERVAL_MS = 60_000;

const SECRET_PREFIX = 'rtk_';
const SECRET_FORMAT = /^rtk_[A-Za-z0-9_-]{43}$/;
const KEY_ID = /^key_[0-9a-f]{32}$/;
const BEARER = /^Bearer +(\S+)$/i;

export const isApiKeySecret = (s: string): boolean => SECRET_FORMAT.test(s);
export const hashApiKey = (secret: string): string => sha256Hex(`ronten-key\u0000${secret}`);

const statusOf = (k: Pick<StoredKey, 'expiresAt'>, now: string): HostKey['status'] =>
  k.expiresAt !== null && Date.parse(k.expiresAt) <= Date.parse(now) ? 'expired' : 'active';

const shownKey = (k: StoredKey, now: string): HostKey => ({
  id: k.id,
  name: k.name,
  prefix: k.prefix,
  scope: k.scope,
  createdAt: k.createdAt,
  expiresAt: k.expiresAt,
  lastUsedAt: k.lastUsedAt,
  status: statusOf(k, now),
});

export async function listKeys(core: HostCore): Promise<HostKey[]> {
  const now = core.clock.now();
  return (await core.store.listKeys()).map((k) => shownKey(k, now));
}

/** 作る（期限は未来の時刻だけ。null は無期限） */
export function createKey(core: HostCore, body: KeyAddBody): Promise<Result<KeyCreated, HostError>> {
  return core.serial(async () => {
    const now = core.clock.now();
    let expiresAt: string | null = null;
    if (body.expiresAt !== null) {
      const ms = Date.parse(body.expiresAt);
      if (ms <= Date.parse(now))
        return fail({ kind: 'invalid', errors: ['expiresAt：期限は未来の時刻にしてください'] });
      expiresAt = new Date(ms).toISOString();
    }
    if ((await core.store.listKeys()).length >= API_KEYS_MAX) return fail({ kind: 'key-limit', max: API_KEYS_MAX });
    const secret = `${SECRET_PREFIX}${toBase64Url(core.random.bytes(32))}`;
    invariant(isApiKeySecret(secret), '乱数から作った API キーが形に合いません');
    const stored: StoredKey = {
      id: `key_${toHex(core.random.bytes(16))}`,
      name: body.name,
      keyHash: hashApiKey(secret),
      prefix: secret.slice(0, SECRET_PREFIX.length + 6),
      scope: body.scope,
      createdAt: now,
      expiresAt,
      lastUsedAt: null,
    };
    invariant(await core.store.addKey(stored), 'API キーのハッシュが重なりました（乱数の異常）');
    return ok({ ok: true, key: shownKey(stored, now), secret });
  });
}

/** 消す（すぐ使えなくなる） */
export function deleteKey(core: HostCore, id: string): Promise<Result<true, HostError>> {
  return core.serial(async () => {
    if (!KEY_ID.test(id) || !(await core.store.deleteKey(id)))
      return fail({ kind: 'not-found', what: `API キー ${id}` });
    return ok(true);
  });
}

/**
 * `Authorization: Bearer rtk_…` を確かめる。無い・形が違う・知らない・期限切れ・削除済みは区別せず unauthorized。
 * 失敗は IP ごとに数え（10 分で 20 回を超えたら throttled）、通ったキーは 1 分に 120 回まで
 */
export async function authenticateApiKey(
  core: HostCore,
  authorization: string | undefined,
  ip: string,
): Promise<Result<StoredKey, HostError>> {
  const now = core.clock.now();
  const nowMs = Date.parse(now);
  const failKey = throttleKey('mcp-auth', ip);
  if (await isThrottled(core.store.attempts, failKey, nowMs)) return fail({ kind: 'throttled' });
  const secret = authorization === undefined ? undefined : BEARER.exec(authorization)?.[1];
  const key =
    secret !== undefined && isApiKeySecret(secret) ? await core.store.findKeyByHash(hashApiKey(secret)) : undefined;
  if (key === undefined || statusOf(key, now) === 'expired') {
    await core.store.attempts.record(failKey, nowMs);
    return fail({ kind: 'unauthorized' });
  }
  const rateKey = throttleKey('mcp', key.id);
  if ((await core.store.attempts.count(rateKey, nowMs - MCP_RATE_WINDOW_MS)) >= MCP_RATE_LIMIT)
    return fail({ kind: 'throttled' });
  await core.store.attempts.record(rateKey, nowMs);
  if (key.lastUsedAt === null || nowMs - Date.parse(key.lastUsedAt) >= TOUCH_INTERVAL_MS)
    await core.store.touchKey(key.id, now);
  return ok(key);
}
