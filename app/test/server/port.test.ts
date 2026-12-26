// 案件ごとの決まったポート：同じパスは同じ候補・範囲の内・使われていれば次の候補・すべて使われていれば空きポート。
// 127.0.0.1 の実際のソケットで試す。
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { PORT_MAX, PORT_MIN, PORT_TRIES, portCandidates } from '../../src/server/port';
import { startServer } from '../../src/server/serve';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

/** 閉じる（終わるまで待つ） */
function close(s: net.Server): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  s.close(() => resolve());
  return promise;
}

/** ポートを塞ぐ。すでにほかが使っていれば null */
function squat(port: number): Promise<net.Server | null> {
  const { promise, resolve, reject } = Promise.withResolvers<net.Server | null>();
  const s = net.createServer();
  s.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? resolve(null) : reject(e)));
  s.listen(port, '127.0.0.1', () => {
    cleanups.push(() => close(s));
    resolve(s);
  });
  return promise;
}

const publicDir = path.join(os.tmpdir(), 'ronten-no-public');

async function start(ports: readonly number[]): Promise<number> {
  const running = await startServer({ root: os.tmpdir(), publicDir, ports, version: '0.0.0' });
  cleanups.push(() => running.close());
  return running.port;
}

test('同じパスは同じ候補、違うパスは違う候補。どれも範囲の内で、続けて巡る', () => {
  const a = portCandidates('/tmp/案件-a');
  expect(portCandidates('/tmp/案件-a')).toEqual(a);
  expect(portCandidates('/tmp/案件-b')).not.toEqual(a);
  expect(a).toHaveLength(PORT_TRIES);
  for (const p of a) expect(p >= PORT_MIN && p <= PORT_MAX).toBe(true);
  for (let i = 1; i < a.length; i++) expect(a[i]).toBe(a[i - 1] === PORT_MAX ? PORT_MIN : (a[i - 1] ?? 0) + 1);
});

test('最初の候補が使われていれば次の候補で起こす', async () => {
  const [first, second] = portCandidates(`/tmp/ronten-port-${process.pid}`);
  if (first === undefined || second === undefined) throw new Error('候補が無い');
  expect(await squat(first)).not.toBeNull();
  expect(await start([first, second])).toBe(second);
});

test('候補がすべて使われていれば、空いているポートで起こす', async () => {
  const s = await squat(0);
  if (!s) throw new Error('塞げない');
  const taken = (s.address() as AddressInfo).port;
  const port = await start([taken]);
  expect(port).not.toBe(taken);
  expect(port).toBeGreaterThan(0);
});
