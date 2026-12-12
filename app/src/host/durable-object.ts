// Durable Object `RontenHostDurableObject`：案件 1 つの写しを持つ（Worker は、すべての要求を名前 "ronten" の 1 つに渡す）。
// アプリ（Hono）はこの中で動く：状態の書き手は、この 1 つ（hostCore の serial で、書き込みを 1 つずつ）。保存は ctx.storage（SQLite）。
import { hostAuthSetting, hostCore } from '../shared';
import { createAccessKeys } from './access-keys';
import { createHostApp, type HostApp } from './app';
import type { HostAssets } from './deps';
import { DurableHostStore, type DurableStorageLike } from './durable-store';
import { EMBEDDED_VERSION } from './embedded';

/** Worker と Durable Object が受ける env（バインディングと変数・シークレット） */
export interface HostEnv {
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
  readonly RONTEN_AUTH?: string;
  readonly RONTEN_ACCESS_TEAM?: string;
  readonly RONTEN_ACCESS_AUD?: string;
  readonly RONTEN_USERS?: string;
}

export interface DurableStateLike {
  readonly storage: DurableStorageLike;
}

/** ASSETS の中のファイル（`html_handling: none`・`run_worker_first` なので名前のとおりに取れる） */
export const assetsOf = (binding: HostEnv['ASSETS']): HostAssets => ({
  async get(name) {
    const res = await binding.fetch(new Request(`https://assets.invalid/${name}`));
    return res.ok ? res : undefined;
  },
});

export class RontenHostDurableObject {
  private readonly app: HostApp;

  constructor(state: DurableStateLike, env: HostEnv) {
    this.app = createHostApp({
      core: hostCore(new DurableHostStore(state.storage), { now: () => new Date().toISOString() }),
      assets: assetsOf(env.ASSETS),
      auth: hostAuthSetting({
        auth: env.RONTEN_AUTH,
        team: env.RONTEN_ACCESS_TEAM,
        aud: env.RONTEN_ACCESS_AUD,
        users: env.RONTEN_USERS,
      }),
      accessKeys: createAccessKeys({ nowMs: () => Date.now() }),
      version: EMBEDDED_VERSION,
    });
  }

  fetch(request: Request): Promise<Response> {
    return Promise.resolve(this.app.fetch(request));
  }
}
