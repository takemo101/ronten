// サーバーの起動：127.0.0.1 で、app.ts を Node の HTTP サーバーに載せる。合言葉は起動ごとに作る。
// ポートは、前回のもの → 案件のパスから決まる候補（port.ts）→ 空いているもの、の順に試す。同じ案件は同じポート（＝同じオリジン）になり、
// ブラウザに覚えた設定（知らせ・通知の許可・外観）が続く。案件を作り直しても、同じパスなら同じ候補。
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import type { Clock } from '../shared';
import { errnoOf } from '../store/files';
import { readLastPort, readServerInfo, removeServerInfo, writeLastPort, writeServerInfo } from '../store/repository';
import { createAgentRunner } from './agent/runner';
import { createApp } from './app';
import { portCandidates } from './port';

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
  /** ronten の版（エージェントに名乗る） */
  readonly version: string;
  /** 先に試すポート（使われていれば次の候補。最後は空いているもの） */
  readonly ports?: readonly number[];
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

/** 候補を順に試し、最初に待ち受けられたもので起こす。どれも使われていれば空いているもの */
async function listenFirstFree(server: http.Server, ports: readonly number[]): Promise<void> {
  for (const port of ports) {
    const ok = await listen(server, port).then(
      () => true,
      (e: unknown) => {
        // 使われている（Fault）：次の候補へ。それ以外の失敗は止める
        if (errnoOf(e) !== 'EADDRINUSE') throw e;
        return false;
      },
    );
    if (ok) return;
  }
  await listen(server, 0);
}

export async function startServer(opts: StartOptions): Promise<RunningServer> {
  const token = crypto.randomBytes(24).toString('hex');
  const server = http.createServer();
  await listenFirstFree(server, opts.ports ?? []);
  const { port } = server.address() as AddressInfo;
  const clock = opts.clock ?? systemClock;
  const agentToken = crypto.randomBytes(24).toString('hex');
  const runner = createAgentRunner({
    root: opts.root,
    clock,
    version: opts.version,
    mcp: { url: `http://127.0.0.1:${port}/mcp`, token: agentToken },
  });
  const app = createApp({
    root: opts.root,
    token,
    port,
    publicDir: opts.publicDir,
    clock,
    // 手順（SKILL.md・references/）は、画面の雛形（public/）の隣
    agent: { runner, token: agentToken, version: opts.version, skillDir: path.dirname(opts.publicDir) },
  });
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
      runner.close();
      const { promise, resolve } = Promise.withResolvers<void>();
      server.close(() => resolve());
      server.closeAllConnections();
      return promise;
    },
  };
}

export async function runServer(opts: StartOptions): Promise<RunningServer> {
  const last = readLastPort(opts.root);
  const ports = opts.ports ?? [
    ...new Set([...(last === undefined ? [] : [last]), ...portCandidates(fs.realpathSync(opts.root))]),
  ];
  const running = await startServer({ ...opts, ports });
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
