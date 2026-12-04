// サーバーの起動：127.0.0.1 で、app.ts を Node の HTTP サーバーに載せる。合言葉は起動ごとに作る。
// ポートは前回のものを先に試す（画面の出どころが同じになり、ブラウザに覚えた「前に見たところ」が続く）。使われていれば空いているもの。
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import type { Clock } from '../shared';
import { errnoOf } from '../store/files';
import { readLastPort, readServerInfo, removeServerInfo, writeLastPort, writeServerInfo } from '../store/repository';
import { createApp } from './app';

export const systemClock: Clock = { now: () => new Date().toISOString() };

export interface RunningServer {
  readonly port: number;
  readonly token: string;
  close(): Promise<void>;
}

export interface StartOptions {
  readonly root: string;
  readonly publicDir: string;
  readonly clock?: Clock;
  /** 先に試すポート（使われていれば空いているもの） */
  readonly port?: number;
}

/** 127.0.0.1 で待ち受ける。port が使われていれば失敗する */
async function listen(server: http.Server, port: number): Promise<void> {
  const listening = Promise.withResolvers<void>();
  const onError = (e: Error): void => listening.reject(e);
  server.once('error', onError);
  server.listen(port, '127.0.0.1', () => {
    server.off('error', onError);
    listening.resolve();
  });
  return listening.promise;
}

export async function startServer(opts: StartOptions): Promise<RunningServer> {
  const token = crypto.randomBytes(24).toString('hex');
  const server = http.createServer();
  if (opts.port === undefined) await listen(server, 0);
  else
    await listen(server, opts.port).catch((e: unknown) => {
      // 前回のポートが使われている（Fault）：空いているポートで起こす
      if (errnoOf(e) !== 'EADDRINUSE') throw e;
      return listen(server, 0);
    });
  const { port } = server.address() as AddressInfo;
  const app = createApp({ root: opts.root, token, port, publicDir: opts.publicDir, clock: opts.clock ?? systemClock });
  const listener = getRequestListener((req) => app.fetch(req));
  server.on('request', (incoming, outgoing) => {
    // node-server は Host から URL を組み、おかしな Host を 400 で断る。Host の検査は app が行う（403）ので、URL は自分の待ち受け先にそろえる
    let u: URL;
    try {
      u = new URL(incoming.url ?? '/', 'http://localhost');
    } catch {
      outgoing.writeHead(400).end();
      return;
    }
    incoming.url = `http://127.0.0.1:${port}${u.pathname}${u.search}`;
    void listener(incoming, outgoing);
  });
  return {
    port,
    token,
    close: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      server.close(() => resolve());
      server.closeAllConnections();
      return promise;
    },
  };
}

export async function runServer(opts: StartOptions): Promise<RunningServer> {
  const running = await startServer({ ...opts, port: opts.port ?? readLastPort(opts.root) });
  writeLastPort(opts.root, running.port);
  writeServerInfo(opts.root, {
    pid: process.pid,
    port: running.port,
    token: running.token,
    startedAt: new Date().toISOString(),
  });
  const shutdown = (): void => {
    if (readServerInfo(opts.root)?.pid === process.pid) removeServerInfo(opts.root);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return running;
}
