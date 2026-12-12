// ホスト型のアプリが使うもの（ポートと組み立ての材料）。Workers（Durable Object）でも Node（host dev）でも、同じアプリにこれを渡す。
import type { AccessKeys, HostAuthSetting, HostCore } from '../shared';

/** 静的アセット（app.html と assets/）。Workers は ASSETS バインディング、Node はファイル。無ければ undefined */
export interface HostAssets {
  /** `app.html`・`assets/<名前>` */
  get(name: string): Promise<Response | undefined>;
}

export interface HostDeps {
  readonly core: HostCore;
  readonly assets: HostAssets;
  /** 認証の方式（hostAuthSetting で読んだもの） */
  readonly auth: HostAuthSetting;
  /** Access の公開鍵（JWKS）の入手先。auth.mode が access のときは必須 */
  readonly accessKeys?: AccessKeys;
  /** ronten の版（MCP の serverInfo）。無ければ 0.0.0-dev */
  readonly version?: string;
  /**
   * 総当たり対策のための接続元。Workers は `cf-connecting-ip`（Cloudflare が付け直す）。
   * 信頼できる値が無いときは全員が同じ「不明」になる（安全な側：全員で回数を分け合う）
   */
  readonly clientIp?: (req: Request, env: unknown) => string;
}
