import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { withLock } from '../../src/store/lock';
import { lockFile } from '../../src/store/paths';
import { tempDir } from '../support/project';

/** 動いていない pid（OS の pid の上限より大きい） */
const DEAD_PID = 999_999_999;

/** `.ronten/` がある、空のプロジェクト */
function emptyRoot(): string {
  const root = tempDir();
  fs.mkdirSync(path.join(root, '.ronten'));
  return root;
}

/** `.ronten/` に残った、排他と取り直しの札のファイル */
const lockFiles = (root: string): string[] =>
  fs.readdirSync(path.join(root, '.ronten')).filter((name) => name.startsWith('lock'));

/** 1 度だけ動く */
function once(f: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    f();
  };
}

describe('排他', () => {
  test('死んだ pid のロックは取り直す。生きている pid のロックは待ちの上限でエラー', async () => {
    const root = emptyRoot();
    fs.writeFileSync(lockFile(root), String(DEAD_PID));
    await expect(withLock(root, () => 'done')).resolves.toBe('done');
    expect(fs.existsSync(lockFile(root))).toBe(false);
    fs.writeFileSync(lockFile(root), String(process.pid));
    await expect(withLock(root, () => 'never', 200)).rejects.toThrow(/取れません/);
    fs.rmSync(lockFile(root));
  });

  test('捨てられた排他を 2 人が取り直しにかかり、その間に書く者が消して取っても、入れるのは 1 人ずつ', async () => {
    const root = emptyRoot();
    fs.writeFileSync(lockFile(root), String(DEAD_PID));
    const entered: string[] = [];
    let inside = 0;
    let most = 0;
    const work = (name: string) => async () => {
      inside += 1;
      most = Math.max(most, inside);
      entered.push(name);
      await sleep(20);
      if (name === 'W') {
        // 遅れて続けた 2 人は、書く者の排他を消していない
        expect(fs.readFileSync(lockFile(root), 'utf8')).toBe(`${process.pid} w`);
      }
      inside -= 1;
    };
    // 順：B が捨てられたと見る → R も捨てられたと見る → 書く者 W が消して取る → R・B が続ける
    let r: Promise<void> | undefined;
    let w: Promise<void> | undefined;
    const b = withLock(root, work('B'), undefined, {
      mark: () => 'b',
      onAbandoned: once(() => {
        r = withLock(root, work('R'), undefined, {
          mark: () => 'r',
          onAbandoned: once(() => {
            w = withLock(root, work('W'), undefined, { mark: () => 'w' });
          }),
        });
      }),
    });
    await Promise.all([b, r, w]);
    expect(most).toBe(1);
    expect(entered[0]).toBe('W');
    expect([...entered].sort()).toEqual(['B', 'R', 'W']);
    expect(lockFiles(root)).toEqual([]);
  });

  test('取り直しの途中で落ちた者の札が残っていても、札ごと取り直す', async () => {
    const root = emptyRoot();
    fs.writeFileSync(lockFile(root), `${DEAD_PID} gone`);
    fs.writeFileSync(`${lockFile(root)}.reclaim.tmp`, `${DEAD_PID - 1} gone-too`);
    await expect(withLock(root, () => 'done', 500)).resolves.toBe('done');
    expect(lockFiles(root)).toEqual([]);
  });

  test('pid が書かれる前に落ちた（空の）排他は、古くなってから取り直す', async () => {
    const root = emptyRoot();
    fs.writeFileSync(lockFile(root), '');
    await expect(withLock(root, () => 'early', 100)).rejects.toThrow(/取れません/);
    const later = { nowMs: () => Date.now() + 6_000 };
    await expect(withLock(root, () => 'later', 100, later)).resolves.toBe('later');
    expect(lockFiles(root)).toEqual([]);
  });

  test('離すときは自分の排他だけを消す（手で消されて、ほかの者が取ったあとは残す）', async () => {
    const root = emptyRoot();
    const held = Promise.withResolvers<string>();
    let second: Promise<string> | undefined;
    await withLock(root, () => {
      fs.rmSync(lockFile(root));
      second = withLock(root, () => held.promise);
    });
    await expect(withLock(root, () => 'third', 100)).rejects.toThrow(/取れません/);
    held.resolve('second');
    await expect(second).resolves.toBe('second');
    expect(lockFiles(root)).toEqual([]);
  });
});
