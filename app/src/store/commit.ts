// 書き込みの束（コミット）：1 回の操作で書くファイル（読み終えた版の本文 → 資料の本文 → 往復の記録 → 状態）を、途中で落ちても壊れないように書く。
// 先に全部を一時ファイルに書き、コミットの記録（`.ronten/commit.json`：rename する組の一覧）を書いてから順に rename し、最後に記録を消す。
// 記録が残っていれば（rename の途中で落ちた）、次に排他を取ったときに rename を続けて終える（ロールフォワード。lock.ts）。
// 済んだと確かめられない組があれば、記録を残して止める（利用者が中身を確かめる）。
// 記録が書かれる前に落ちたときは、元のファイルはどれも変わっていない。排他の中だけで呼ぶ。
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { invariant } from '../shared';
import { Fault } from './fault';
import { errnoOf, readIfExists, tmpFileOf, writeFileAtomic } from './files';
import { parseJsonWith } from './parse';
import { commitFile, rontenDir } from './paths';

/** 書くファイル 1 つ（`.ronten/` の中の絶対パスと中身） */
export interface FileWrite {
  readonly file: string;
  readonly data: string;
}

/** 記録のパスは `.ronten/` からの相対（`/` 区切り）。外を指す記録は読まない */
const recordSchema = z.object({
  renames: z.array(z.object({ from: z.string(), to: z.string() })),
});

const toRecordPath = (root: string, file: string): string =>
  path.relative(rontenDir(root), file).split(path.sep).join('/');

/** `.ronten/` の中を指す相対パスか */
const insideRonten = (rel: string): boolean =>
  rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** 一時ファイルに書き、コミットの記録を書く（rename はまだ）。記録の前に失敗したら、一時ファイルを消して投げる */
export function stageCommit(root: string, writes: readonly FileWrite[]): void {
  const renames: { from: string; to: string }[] = [];
  try {
    for (const w of writes) {
      const rel = toRecordPath(root, w.file);
      invariant(insideRonten(rel), `コミットで書くファイル ${w.file} が .ronten/ の外です`);
      fs.mkdirSync(path.dirname(w.file), { recursive: true });
      const tmp = tmpFileOf(w.file);
      renames.push({ from: toRecordPath(root, tmp), to: rel });
      fs.writeFileSync(tmp, w.data);
    }
    writeFileAtomic(commitFile(root), `${JSON.stringify({ renames }, null, 2)}\n`);
  } catch (e) {
    for (const r of renames) fs.rmSync(path.join(rontenDir(root), r.from), { force: true });
    throw e;
  }
}

/**
 * 残ったコミットの記録があれば、rename を続けて終え、記録を消す。済んだ組（一時ファイルが無く、書く先がある）は飛ばす。
 * 済んだと確かめられない組（一時ファイルも書く先も無い・書く先の置き場が無い）があれば、記録を残して止める
 */
export function finishCommit(root: string): void {
  const file = commitFile(root);
  const raw = readIfExists(file);
  if (raw === undefined) return;
  const record = parseJsonWith(recordSchema, raw.toString('utf8'), '.ronten/commit.json');
  if (!record.ok)
    throw new Fault(`書き込みの途中の記録が読めません（${record.errors.join('・')}）。中身を確かめて消してください`);
  const outside = record.value.renames.filter((r) => !insideRonten(r.from) || !insideRonten(r.to));
  if (outside.length)
    throw new Fault(`書き込みの途中の記録 ${file} が .ronten/ の外を指しています。中身を確かめて消してください`);
  const dir = rontenDir(root);
  for (const { from, to } of record.value.renames) {
    const fromFile = path.join(dir, ...from.split('/'));
    const toFile = path.join(dir, ...to.split('/'));
    try {
      fs.renameSync(fromFile, toFile);
    } catch (e) {
      if (errnoOf(e) !== 'ENOENT') throw e;
      if (fs.existsSync(fromFile))
        throw new Fault(
          `書き込みの途中の記録 ${file} の続きを書けません（${to} の置き場がありません）。中身を確かめて消してください`,
        );
      if (!fs.existsSync(toFile))
        throw new Fault(
          `書き込みの途中の記録 ${file} の続きを書けません（一時ファイル ${from} も、書く先の ${to} もありません）。中身を確かめて消してください`,
        );
      // 一時ファイルが無く、書く先がある組は、落ちる前に rename が済んでいる
    }
  }
  fs.rmSync(file, { force: true });
}

/** まとめて書く：一時ファイル → 記録 → rename → 記録を消す。書くものが無ければ何もしない */
export function commitWrites(root: string, writes: readonly FileWrite[]): void {
  if (writes.length === 0) return;
  stageCommit(root, writes);
  finishCommit(root);
}
