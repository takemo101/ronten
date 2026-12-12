// Cloudflare Access：JWT を公開鍵で検証してから名簿（RONTEN_USERS）と照らす。検証できない・名簿に無い・設定が欠けたものを拒む。
import { describe, expect, test } from 'vitest';
import { type AccessJwk, type AccessKeys, AccessKeysUnavailable } from '../../src/shared';
import { makeHarness, publishBody } from './harness';

const TEAM = 'mihon';
const AUD = 'aud-tag-123';
const ISS = `https://${TEAM}.cloudflareaccess.com`;
const ALG = {
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
};

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const enc = (v: unknown): string => b64url(new TextEncoder().encode(JSON.stringify(v)));

async function keyPair(kid: string) {
  const pair = (await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid } as AccessJwk;
  return { privateKey: pair.privateKey, jwk };
}

async function sign(
  privateKey: CryptoKey,
  kid: string,
  claims: Record<string, unknown>,
  alg = 'RS256',
): Promise<string> {
  const head = `${enc({ alg, kid })}.${enc(claims)}`;
  const sig = new Uint8Array(await crypto.subtle.sign(ALG.name, privateKey, new TextEncoder().encode(head)));
  return `${head}.${b64url(sig)}`;
}

const NOW_S = Date.parse('2026-04-01T09:00:00.000Z') / 1000;
const claims = (extra: Record<string, unknown> = {}) => ({
  iss: ISS,
  aud: [AUD],
  exp: NOW_S + 600,
  email: 'sato@example.com',
  ...extra,
});

async function setup(unavailable = false) {
  const good = await keyPair('k1');
  const accessKeys: AccessKeys = {
    async jwks() {
      if (unavailable) throw new AccessKeysUnavailable('取れません');
      return [good.jwk];
    },
  };
  const h = makeHarness({
    auth: { auth: 'access', team: TEAM, aud: AUD, users: 'Sato@Example.com\ntoken:cli-123' },
    accessKeys,
  });
  return { h, good };
}

const jwtHeader = (token: string) => ({ authorization: null, headers: { 'cf-access-jwt-assertion': token } });

describe('Access', () => {
  test('名簿の人（大文字小文字を問わない）とサービストークンは入れ、by はメールアドレス・token:<ID>', async () => {
    const { h, good } = await setup();
    const person = await sign(good.privateKey, 'k1', claims());
    expect((await h.call('/api/host/publish', { ...jwtHeader(person), json: publishBody() })).status).toBe(200);
    expect(await (await h.call('/api/whoami', jwtHeader(person))).json()).toEqual({
      ok: true,
      user: 'sato@example.com',
    });
    const service = await sign(good.privateKey, 'k1', claims({ email: undefined, common_name: 'cli-123' }));
    expect(await (await h.call('/api/whoami', jwtHeader(service))).json()).toEqual({ ok: true, user: 'token:cli-123' });
    // Cookie でも入れる
    expect(
      (await h.call('/api/whoami', { authorization: null, headers: { cookie: `CF_Authorization=${person}` } })).status,
    ).toBe(200);
  });

  test('JWT が無い・壊れている・別の鍵・期限切れ・別の AUD・別の発行元・RS256 でないものは 401。名簿に無い人は 403', async () => {
    const { h, good } = await setup();
    const other = await keyPair('k1');
    expect((await h.call('/api/state', { authorization: null })).status).toBe(401);
    const rejected = [
      'not.a.jwt',
      await sign(other.privateKey, 'k1', claims()),
      await sign(good.privateKey, 'k1', claims({ exp: NOW_S - 120 })),
      await sign(good.privateKey, 'k1', claims({ aud: ['other'] })),
      await sign(good.privateKey, 'k1', claims({ iss: 'https://evil.cloudflareaccess.com' })),
      await sign(good.privateKey, 'k1', claims(), 'HS256'),
      await sign(good.privateKey, 'k9', claims()),
    ];
    for (const token of rejected) expect((await h.call('/api/state', jwtHeader(token))).status).toBe(401);
    // Basic の資格は Access では使えない
    expect((await h.call('/api/state')).status).toBe(401);
    const stranger = await sign(good.privateKey, 'k1', claims({ email: 'other@example.com' }));
    expect((await h.call('/api/state', jwtHeader(stranger))).status).toBe(403);
  });

  test('公開鍵が取れなければ 503。設定が欠ければ 503', async () => {
    const { h, good } = await setup(true);
    const token = await sign(good.privateKey, 'k1', claims());
    expect((await h.call('/api/state', jwtHeader(token))).status).toBe(503);
    const noAud = makeHarness({
      auth: { auth: 'access', team: TEAM, users: 'a@example.com' },
      accessKeys: { jwks: async () => [] },
    });
    expect((await noAud.call('/api/state', jwtHeader(token))).status).toBe(503);
  });
});
