// サーバーを動かす側（CLI）：裏で起こす・動いているかの確認・止める。
import cp from 'node:child_process';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Fault } from '../store/fault';
import { isAlive } from '../store/lock';
import { readServerInfo, removeServerInfo, type ServerInfo } from '../store/repository';

/** サーバーの起こし方：`<command> <args...> serve --root <root>` */
export interface Launcher {
  readonly command: string;
  readonly args: readonly string[];
}

/** 画面の URL の頭（合言葉なし。会話に添えるリンクに使う：画面を 1 度開いたブラウザなら Cookie で開ける） */
export const serverOrigin = (info: ServerInfo): string => `http://127.0.0.1:${info.port}`;

/** 画面を開く URL（合言葉つき）。hash は開く場所（`#/S-012`。合言葉を Cookie に移す転送のあとも、ブラウザが引き継ぐ） */
export const serverUrl = (info: ServerInfo, hash = ''): string => `${serverOrigin(info)}/?t=${info.token}${hash}`;

/** 合言葉つきの GET /api/ping */
function ping(info: ServerInfo): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const req = http.get(
    { host: '127.0.0.1', port: info.port, path: '/api/ping', headers: { 'x-ronten-token': info.token }, timeout: 1000 },
    (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    },
  );
  req.on('error', () => resolve(false));
  req.on('timeout', () => req.destroy(new Error('サーバーが応答しません')));
  return promise;
}

/** 動いているサーバー（プロセスが生きていて、合言葉で疎通できる）。無ければ undefined */
export async function runningServer(root: string): Promise<ServerInfo | undefined> {
  const info = readServerInfo(root);
  return info && isAlive(info.pid) && (await ping(info)) ? info : undefined;
}

/** 動いていなければ裏で起こして、server.json が書かれるのを待つ。動いていればそれを返す */
export async function ensureServer(
  root: string,
  launcher: Launcher,
): Promise<{ readonly info: ServerInfo; readonly reused: boolean }> {
  const cur = await runningServer(root);
  if (cur) return { info: cur, reused: true };
  removeServerInfo(root);
  const child = cp.spawn(launcher.command, [...launcher.args, 'serve', '--root', root], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();
  for (let i = 0; i < 100; i++) {
    await sleep(100);
    const info = readServerInfo(root);
    if (info && (await ping(info))) return { info, reused: false };
  }
  throw new Fault(`サーバーを起動できませんでした（ronten serve --root "${root}" を前で動かして確かめてください）`);
}

/** 止める。止めたか（動いていなければ false） */
export function stopServer(root: string): boolean {
  const info = readServerInfo(root);
  let stopped = false;
  if (info && isAlive(info.pid)) {
    process.kill(info.pid, 'SIGTERM');
    stopped = true;
  }
  removeServerInfo(root);
  return stopped;
}
