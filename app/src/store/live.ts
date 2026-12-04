// ライブ：エージェントが `pull --wait` で画面を待っている間だけ、`.ronten/ai-waiting` に pid を書く。
// 画面はこれを見て「AI とつながっています」と出す。持ち主の pid が死んでいれば、待っていない扱い。
import fs from 'node:fs';
import { readIfExists, writeFileAtomic } from './files';
import { isAlive } from './lock';
import { aiWaitingFile } from './paths';

/** AI がいま待っているか */
export function aiWaiting(root: string): boolean {
  const pid = Number(readIfExists(aiWaitingFile(root))?.toString('utf8').trim());
  return Number.isInteger(pid) && pid > 0 && isAlive(pid);
}

export function markAiWaiting(root: string, pid: number): void {
  writeFileAtomic(aiWaitingFile(root), `${pid}\n`);
}

/** 自分が書いた印だけを消す（別の pull が待ち始めていたら残す） */
export function clearAiWaiting(root: string, pid: number): void {
  const file = aiWaitingFile(root);
  if (Number(readIfExists(file)?.toString('utf8').trim()) === pid) fs.rmSync(file, { force: true });
}
