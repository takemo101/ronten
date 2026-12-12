// 認証の方式の設定（変数 `RONTEN_AUTH`・`RONTEN_ACCESS_TEAM`・`RONTEN_ACCESS_AUD`・シークレット `RONTEN_USERS`）を、境界で一度だけ読む。
// 欠けている・読めない設定は `misconfigured`（すべての経路が 503。理由は 1 行。秘密は含めない）。
import type { AccessConfig } from './access-jwt';
import { type BasicUser, parseAccessUsers, parseBasicUsers } from './users';

export type HostAuthSetting =
  | { readonly mode: 'basic'; readonly users: readonly BasicUser[] }
  | ({ readonly mode: 'access'; readonly users: ReadonlySet<string> } & AccessConfig)
  | { readonly mode: 'misconfigured'; readonly reason: string };

export interface HostAuthVars {
  readonly auth?: string | undefined;
  readonly team?: string | undefined;
  readonly aud?: string | undefined;
  /** `RONTEN_USERS` の中身 */
  readonly users?: string | undefined;
}

/** チーム名：URL の一部になるので、英数字とハイフンだけ（先頭は英数字・63 字まで） */
export const ACCESS_TEAM_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/;

const misconfigured = (reason: string): HostAuthSetting => ({ mode: 'misconfigured', reason });

export function hostAuthSetting(vars: HostAuthVars): HostAuthSetting {
  const auth = (vars.auth ?? '').trim();
  if (auth === '' || auth === 'basic') {
    const users = parseBasicUsers(vars.users ?? '');
    if (users.length === 0) return misconfigured('RONTEN_USERS に、`名前:パスワード` の行が 1 つもありません');
    return { mode: 'basic', users };
  }
  if (auth !== 'access') return misconfigured('RONTEN_AUTH は basic か access にしてください');
  const team = (vars.team ?? '').trim();
  if (team === '') return misconfigured('RONTEN_ACCESS_TEAM が設定されていません');
  if (!ACCESS_TEAM_PATTERN.test(team))
    return misconfigured('RONTEN_ACCESS_TEAM は英数字とハイフンだけのチーム名にしてください');
  const aud = (vars.aud ?? '').trim();
  if (aud === '') return misconfigured('RONTEN_ACCESS_AUD が設定されていません');
  const users = parseAccessUsers(vars.users ?? '');
  if (users.size === 0)
    return misconfigured('RONTEN_USERS に、メールアドレスか token:<クライアント ID> が 1 つもありません');
  return { mode: 'access', team: team.toLowerCase(), aud, users };
}
