// 書き込みの排他：`.ronten/lock` に pid を書く。持ち主の pid が死んでいれば取り直す。待ちには上限がある。
// 取ったら、前の書き込みが途中で落ちて残したコミットを先に終える（commit.ts）。
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { finishCommit } from './commit';
import { Fault } from './fault';
import { errnoOf, readIfExists } from './files';
import { lockFile } from './paths';
import { ensureRontenDir } from './repository';

export const LOCK_WAIT_MS = 10_000;
const RETRY_MS = 50;
/** pid が書かれる前に落ちたロック（中身が空）は、これより古ければ取り直す */
const EMPTY_LOCK_STALE_MS = 5_000;

/** そのプロセスが動いているか（シグナル 0 は確かめるだけ。EPERM は別のユーザーのプロセスが動いている） */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errnoOf(e) === 'EPERM';
  }
}

function tryTake(file: string): boolean {
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
    return true;
  } catch (e) {
    if (errnoOf(e) === 'EEXIST') return false;
    throw e;
  }
}

/** 持ち主が居ないロックか */
function isAbandoned(file: string): boolean {
  const raw = readIfExists(file);
  if (raw === undefined) return true;
  const text = raw.toString('utf8').trim();
  if (text === '') {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    return st === undefined || Date.now() - st.mtimeMs > EMPTY_LOCK_STALE_MS;
  }
  return !isAlive(Number(text));
}

/** 排他を取り、残ったコミットを終えてから fn を動かし、必ず外す */
export async function withLock<T>(root: string, fn: () => T | Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T> {
  ensureRontenDir(root);
  const file = lockFile(root);
  const deadline = Date.now() + waitMs;
  while (!tryTake(file)) {
    if (isAbandoned(file)) {
      fs.rmSync(file, { force: true });
      continue;
    }
    if (Date.now() > deadline)
      throw new Fault(`${file} を ${Math.round(waitMs / 1000)} 秒待っても取れません（ほかの書き込みが終わりません）`);
    await sleep(RETRY_MS);
  }
  try {
    finishCommit(root);
    return await fn();
  } finally {
    fs.rmSync(file, { force: true });
  }
}
