// ホスト型を Node で動かす（`ronten host dev`・テスト）：同じ Hono のアプリ（host/app.ts）を 127.0.0.1 で待ち受ける。
// 保存はファイル（`<dir>/host.json`。shared のメモリの HostStore を、書くたびに一時ファイル → rename で書き出す）。
// 静的アセット（app.html・assets/）は publicDir から読む。置き場（dir）は呼ぶ側が渡す（`.ronten/host-dev/`）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { createAccessKeys, parseJwks } from '../host/access-keys';
import { createHostApp } from '../host/app';
import type { HostAssets } from '../host/deps';
import { EMBEDDED_VERSION } from '../host/embedded';
import {
  type AccessKeys,
  AccessKeysUnavailable,
  emptyHostData,
  type HostData,
  hostAuthSetting,
  hostCore,
  InMemoryHostStore,
  parseHostData,
} from '../shared';
import { Fault } from '../store/fault';
import { readIfExists, writeFileAtomic } from '../store/files';
import { systemClock } from './serve';

export interface HostDevOptions {
  /** 保存の置き場（`.ronten/host-dev/`） */
  readonly dir: string;
  /** 0 なら空いているポート */
  readonly port: number;
  /** app.html と assets/ の置き場 */
  readonly publicDir: string;
  /** `RONTEN_USERS` の中身（basic：`名前:パスワード`、access：メールアドレス・`token:<クライアント ID>`） */
  readonly users: string;
  /** `RONTEN_AUTH`（basic｜access。省くと basic） */
  readonly auth?: string;
  readonly accessTeam?: string;
  readonly accessAud?: string;
  /** 公開鍵（JWKS）の JSON のファイル。テスト・デモ用で、あれば Cloudflare から取らずにこれを使う（Worker はこの道を持たない） */
  readonly accessJwksFile?: string;
}

export interface RunningHostDev {
  readonly url: string;
  close(): Promise<void>;
}

function fileAssets(publicDir: string): HostAssets {
  const root = path.resolve(publicDir);
  return {
    async get(name) {
      const file = path.resolve(root, name);
      if (!file.startsWith(root + path.sep)) return undefined;
      const body = readIfExists(file);
      return body === undefined ? undefined : new Response(new Uint8Array(body));
    },
  };
}

/** 保存のファイル（無ければ空）。JSON として読めない・形が違うのは保存先の破損 */
function loadData(file: string): HostData {
  const raw = readIfExists(file);
  if (raw === undefined) return emptyHostData();
  let json: unknown;
  try {
    json = JSON.parse(raw.toString('utf8'));
  } catch (e) {
    throw new Fault(`ホストの保存 ${file} が読めません：${e instanceof Error ? e.message : String(e)}`);
  }
  const data = parseHostData(json, 'host.json');
  if (!data.ok) throw new Fault(`ホストの保存 ${file} が壊れています：${data.errors.join('／')}`);
  return data.value;
}

/** JWKS のファイル（テスト・デモ用）。読むたびにファイルから（鍵を差し替えて試せる） */
function fileAccessKeys(file: string): AccessKeys {
  return {
    async jwks() {
      const raw = readIfExists(file);
      let json: unknown;
      try {
        json = raw === undefined ? undefined : JSON.parse(raw.toString('utf8'));
      } catch (e) {
        throw new AccessKeysUnavailable(`JWKS のファイルを読めません：${path.basename(file)}`, { cause: e });
      }
      const keys = parseJwks(json);
      if (keys === undefined)
        throw new AccessKeysUnavailable(`JWKS のファイルの形式が正しくありません：${path.basename(file)}`);
      return keys;
    },
  };
}

/** 接続元（Node のソケット）。Workers の cf-connecting-ip に当たる */
function remoteAddressOf(env: unknown): string {
  if (typeof env === 'object' && env !== null && 'incoming' in env) {
    const { incoming } = env;
    if (incoming instanceof http.IncomingMessage) return incoming.socket.remoteAddress ?? 'unknown';
  }
  return 'unknown';
}

export async function startHostDev(opts: HostDevOptions): Promise<RunningHostDev> {
  fs.mkdirSync(opts.dir, { recursive: true });
  const file = path.join(opts.dir, 'host.json');
  // 秘密（キーのハッシュ）を含むので、自分だけが読める形で書く
  const store = new InMemoryHostStore(loadData(file), (data) => writeFileAtomic(file, JSON.stringify(data), 0o600));
  const app = createHostApp({
    core: hostCore(store, systemClock),
    assets: fileAssets(opts.publicDir),
    auth: hostAuthSetting({ auth: opts.auth, team: opts.accessTeam, aud: opts.accessAud, users: opts.users }),
    accessKeys:
      opts.accessJwksFile === undefined
        ? createAccessKeys({ nowMs: () => Date.now() })
        : fileAccessKeys(opts.accessJwksFile),
    version: EMBEDDED_VERSION,
    clientIp: (_req, env) => remoteAddressOf(env),
  });
  const server = http.createServer(getRequestListener((req, env) => app.fetch(req, env)));
  const listening = Promise.withResolvers<void>();
  server.once('error', listening.reject);
  server.listen(opts.port, '127.0.0.1', () => listening.resolve());
  await listening.promise;
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Fault('待ち受けのポートを取得できません');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => {
      const closed = Promise.withResolvers<void>();
      server.close(() => closed.resolve());
      server.closeAllConnections();
      return closed.promise;
    },
  };
}
