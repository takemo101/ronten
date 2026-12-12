// ホストに入れる人の名簿（シークレット `RONTEN_USERS`。1 行 1 つ）。
//   basic：`名前:パスワード` か `名前:sha256=<パスワードの SHA-256 の 16 進>`。照合は定数時間（全員と同じ手間で比べる）
//   access：メールアドレス（人）か `token:<クライアント ID>`（サービストークン。CLI 用）。大文字小文字は区別しない
// 読めない行（`#` で始まる・空の行を除く）は使わない（その人は入れない）。`hostUsersProblems` が行の誤りを先に知らせる（deploy の前）。
import type { AccessIdentity } from './access-jwt';
import { equalBytes, fromBase64Url, fromHex, sha256Of } from './encoding';

export type HostAuthMode = 'basic' | 'access';

export interface BasicUser {
  readonly user: string;
  /** パスワードの SHA-256 */
  readonly digest: Uint8Array;
}

const SHA256_FORM = /^sha256=([0-9a-fA-F]{64})$/;
const TOKEN_PREFIX = 'token:';

/** 名簿の行（空の行と `#` の行を除く）と行番号 */
const entriesOf = (text: string): { readonly line: number; readonly text: string }[] =>
  text
    .split(/\r?\n/)
    .map((t, i) => ({ line: i + 1, text: t.trim() }))
    .filter((e) => e.text !== '' && !e.text.startsWith('#'));

/** basic の 1 行。読めなければ理由 */
function basicEntry(text: string): BasicUser | string {
  const at = text.indexOf(':');
  if (at <= 0) return '`名前:パスワード` の形ではありません';
  const user = text.slice(0, at);
  const secret = text.slice(at + 1);
  if (secret === '') return 'パスワードが空です';
  if (secret.startsWith('sha256=')) {
    const hex = SHA256_FORM.exec(secret)?.[1];
    const digest = hex === undefined ? undefined : fromHex(hex);
    return digest === undefined ? '`sha256=` の後ろが 64 桁の 16 進ではありません' : { user, digest };
  }
  return { user, digest: sha256Of(secret) };
}

/** access の 1 行（小文字にした形）。読めなければ理由 */
function accessEntry(text: string): string | { readonly entry: string } {
  const entry = text.toLowerCase();
  if (/\s/.test(entry)) return '空白を含みます';
  if (entry.startsWith(TOKEN_PREFIX)) return entry.length > TOKEN_PREFIX.length ? { entry } : '`token:` の後ろが空です';
  return /^[^@]+@[^@]+$/.test(entry) ? { entry } : 'メールアドレスか `token:<クライアント ID>` ではありません';
}

export function parseBasicUsers(text: string): readonly BasicUser[] {
  return entriesOf(text).flatMap((e) => {
    const u = basicEntry(e.text);
    return typeof u === 'string' ? [] : [u];
  });
}

export function parseAccessUsers(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const e of entriesOf(text)) {
    const a = accessEntry(e.text);
    if (typeof a !== 'string') out.add(a.entry);
  }
  return out;
}

/** 名簿の誤り（行番号つき。秘密は出さない）。空の配列なら使える。1 人もいなければそれも誤り */
export function hostUsersProblems(auth: HostAuthMode, text: string): string[] {
  const entries = entriesOf(text);
  const problems: string[] = [];
  for (const e of entries) {
    const r = auth === 'basic' ? basicEntry(e.text) : accessEntry(e.text);
    if (typeof r === 'string') problems.push(`RONTEN_USERS の ${e.line} 行目：${r}`);
  }
  if (entries.length === 0)
    problems.push(
      auth === 'basic'
        ? 'RONTEN_USERS に、`名前:パスワード` の行が 1 つもありません'
        : 'RONTEN_USERS に、メールアドレスか `token:<クライアント ID>` の行が 1 つもありません',
    );
  return problems;
}

/** `Authorization: Basic …` を名前とパスワードにする */
function credentialsOf(header: string | undefined): { user: string; password: string } | undefined {
  const m = /^Basic +([A-Za-z0-9+/_=-]+)$/i.exec(header ?? '');
  if (m?.[1] === undefined) return undefined;
  // Basic は標準の base64（`+` `/`）。base64url の読み取りに合わせて直す
  const bytes = fromBase64Url(m[1].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  if (bytes === undefined) return undefined;
  const decoded = new TextDecoder().decode(bytes);
  const at = decoded.indexOf(':');
  return at < 0 ? undefined : { user: decoded.slice(0, at), password: decoded.slice(at + 1) };
}

/** 合う人がいれば、その名前。全員と同じ手間で比べる（途中で止めない） */
export function authenticateBasic(users: readonly BasicUser[], header: string | undefined): string | undefined {
  const given = credentialsOf(header);
  if (given === undefined) return undefined;
  const userDigest = sha256Of(given.user);
  const passwordDigest = sha256Of(given.password);
  let found: string | undefined;
  for (const u of users) {
    const sameUser = equalBytes(sha256Of(u.user), userDigest);
    const samePassword = equalBytes(u.digest, passwordDigest);
    if (sameUser && samePassword) found ??= u.user;
  }
  return found;
}

/** 照合のキー（小文字）。人の email が `token:` で始まるものは、サービストークンと取り違えないよう、どの行とも合わせない */
function accessKeyOf(identity: AccessIdentity): string | undefined {
  if (identity.kind === 'token') return `${TOKEN_PREFIX}${identity.clientId.toLowerCase()}`;
  const email = identity.email.toLowerCase();
  return email.startsWith(TOKEN_PREFIX) ? undefined : email;
}

export function isAccessUser(users: ReadonlySet<string>, identity: AccessIdentity): boolean {
  const key = accessKeyOf(identity);
  return key !== undefined && users.has(key);
}

/** 画面と op の by に出す名前（メールアドレス・`token:<クライアント ID>`） */
export const accessUserName = (identity: AccessIdentity): string =>
  identity.kind === 'person' ? identity.email : `${TOKEN_PREFIX}${identity.clientId}`;
