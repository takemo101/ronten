// 書き込みの排他：`.ronten/lock` に、持ち主の pid と印（取るたびにちがう値）を書く。持ち主の pid が死んでいれば取り直す。
// 待ちには上限がある。捨てられた排他を消すのは、取り直しの札（`lock.reclaim.tmp`）を取った者だけ（見てから消すまでの間に、
// ほかの者が消して取り直した排他を、続けて消さないため）。札を取ったら、排他をもう一度見て、まだ捨てられたものなら消す。
// 札の持ち主が落ちていれば、札も同じやり方で取り直す。離すときは、自分の印の排他だけを消す。
// 取ったら、前の書き込みが途中で落ちて残したコミットを先に終える（commit.ts）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { finishCommit } from './commit';
import { Fault } from './fault';
import { errnoOf, readIfExists } from './files';
import { lockFile } from './paths';
import { ensureRontenDir } from './repository';

const LOCK_WAIT_MS = 10_000;
const RETRY_MS = 50;
/** pid が書かれる前に落ちたロック（中身が空）は、これより古ければ取り直す */
const EMPTY_LOCK_STALE_MS = 5_000;

/** 差し替え口（テストが、時刻・印・取り直しの順を決める） */
export interface LockSeams {
  /** 今の時刻（ms）。待ちの上限と、空の排他の古さに使う */
  readonly nowMs?: () => number;
  /** 自分の印（排他の中身で、pid のあとに書く。取るたびにちがう値） */
  readonly mark?: () => string;
  /** 捨てられた排他を見つけて、消しにかかる前（テストが、ここでほかの者を動かす） */
  readonly onAbandoned?: () => void;
}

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

/** 排他（または札）のファイルを、中身 owner（`<pid> <印>`）で作る。もうあれば false */
function tryTake(file: string, owner: string): boolean {
  try {
    fs.writeFileSync(file, owner, { flag: 'wx' });
    return true;
  } catch (e) {
    if (errnoOf(e) === 'EEXIST') return false;
    throw e;
  }
}

/** 排他（または札）の今：無い・持ち主が居る・捨てられた（持ち主の pid が死んでいる／pid が書かれる前に落ちて古い） */
type Seen = 'none' | 'held' | 'abandoned';

function inspect(file: string, nowMs: number): Seen {
  const raw = readIfExists(file);
  if (raw === undefined) return 'none';
  const text = raw.toString('utf8').trim();
  if (text === '') {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (st === undefined) return 'none';
    return nowMs - st.mtimeMs > EMPTY_LOCK_STALE_MS ? 'abandoned' : 'held';
  }
  // 前の版の排他は pid だけ（印が無い）
  return isAlive(Number(text.split(/\s+/)[0])) ? 'held' : 'abandoned';
}

/** 自分（owner）の排他（または札）だけを消す。ほかの者が取り直したあとのものは消さない */
function release(file: string, owner: string): void {
  if (readIfExists(file)?.toString('utf8').trim() === owner) fs.rmSync(file, { force: true });
}

/**
 * 捨てられたと見た file を、取り直しの札を取って消す。すぐ取り直してよければ true（消した・もう無い・落ちた者の札を消した）、
 * 待つなら false（ほかの者が消しにかかっている・見たあとに、ほかの者が取り直した）
 */
function removeAbandoned(file: string, owner: string, nowMs: () => number): boolean {
  const guard = `${file}.reclaim.tmp`;
  if (!tryTake(guard, owner)) {
    const seen = inspect(guard, nowMs());
    if (seen === 'held') return false;
    return seen === 'none' || removeAbandoned(guard, owner, nowMs);
  }
  try {
    // 札を持つ間は、ほかの者は file を消せない。見直して、まだ捨てられたものなら消す
    const seen = inspect(file, nowMs());
    if (seen === 'held') return false;
    if (seen === 'abandoned') fs.rmSync(file, { force: true });
    return true;
  } finally {
    release(guard, owner);
  }
}

/** 排他を取り、残ったコミットを終えてから fn を動かし、必ず外す */
export async function withLock<T>(
  root: string,
  fn: () => T | Promise<T>,
  waitMs = LOCK_WAIT_MS,
  seams: LockSeams = {},
): Promise<T> {
  ensureRontenDir(root);
  const file = lockFile(root);
  const nowMs = seams.nowMs ?? Date.now;
  const owner = `${process.pid} ${seams.mark?.() ?? crypto.randomBytes(8).toString('hex')}`;
  const deadline = nowMs() + waitMs;
  while (!tryTake(file, owner)) {
    const seen = inspect(file, nowMs());
    if (seen === 'none') continue;
    if (seen === 'abandoned') {
      seams.onAbandoned?.();
      if (removeAbandoned(file, owner, nowMs)) continue;
    }
    if (nowMs() > deadline)
      throw new Fault(`${file} を ${Math.round(waitMs / 1000)} 秒待っても取れません（ほかの書き込みが終わりません）`);
    await sleep(RETRY_MS);
  }
  try {
    finishCommit(root);
    return await fn();
  } finally {
    release(file, owner);
  }
}
