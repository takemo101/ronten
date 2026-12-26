// `.ronten/` の出し入れ：設定・状態・往復の記録・読み終えた版の本文・サーバーの情報。
// 設定・状態・往復・本文は書く中身（FileWrite）を作るだけで、書くのはコミット（commit.ts。排他の中で、まとめて）。
// 前の版の状態の移行は migrate/。
import fs from 'node:fs';
import { z } from 'zod';
import {
  type Config,
  configSchema,
  emptyState,
  fail,
  ok,
  pastOpSchema,
  type Result,
  type RoundRecord,
  type State,
} from '../shared';
import type { FileWrite } from './commit';
import { errnoOf, readIfExists, writeFileAtomic } from './files';
import { upgradeState } from './migrate';
import { parseJsonWith } from './parse';
import { configFile, portFile, rontenDir, roundFile, roundsDir, serverFile, snapFile, stateFile } from './paths';

export function loadConfig(root: string): Result<Config, string> {
  const raw = readIfExists(configFile(root));
  if (raw === undefined) return fail(`${configFile(root)} がありません。先に init してください`);
  return parseJsonWith(configSchema, raw.toString('utf8'), 'config.json');
}

/** 設定の中身（init が書く） */
export const configWrite = (root: string, config: Config): FileWrite => ({
  file: configFile(root),
  data: `${JSON.stringify(config, null, 2)}\n`,
});

/** 状態。まだ無ければ空の状態。前の版は upgradeState で今の版にして読む（now は空の状態と移行が使う時刻） */
export function loadState(root: string, now: string): Result<State, string> {
  const raw = readIfExists(stateFile(root));
  if (raw === undefined) return ok(emptyState(now));
  const json = parseJsonWith(z.unknown(), raw.toString('utf8'), 'state.json');
  return json.ok ? upgradeState(json.value, now) : json;
}

export const stateWrite = (root: string, state: State): FileWrite => ({
  file: stateFile(root),
  data: `${JSON.stringify(state, null, 2)}\n`,
});

const GITIGNORE = 'server.json\nlock\nsnap/\nport\nai-waiting\ncommit.json\nagent.json\n*.tmp\nhost-dev/\n';

/** `.ronten/` と、その `.gitignore` を用意する */
export function ensureRontenDir(root: string): void {
  fs.mkdirSync(rontenDir(root), { recursive: true });
  const file = `${rontenDir(root)}/.gitignore`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, GITIGNORE);
}

// ---------- 往復の記録 ----------

const roundSchema = z.object({
  n: z.number().int().min(1),
  by: z.enum(['ai', 'human']),
  at: z.string(),
  ops: z.array(pastOpSchema),
  message: z.string().nullable(),
  changes: z.array(z.string()),
  hostBy: z.array(z.string().nullable()).optional(),
});

/** 新しい往復の記録の中身。同じ番号の記録が既にあればエラー（追記だけ。状態と記録の番号の食い違い） */
export function roundWrite(root: string, round: RoundRecord): Result<FileWrite, string> {
  const file = roundFile(root, round.n);
  if (fs.existsSync(file)) return fail(`往復の記録 ${file} が既にあります（状態と記録の番号が食い違っています）`);
  return ok({ file, data: `${JSON.stringify(round, null, 2)}\n` });
}

/** `after` より後ろの往復を、番号の順に */
export function readRounds(root: string, after: number): Result<RoundRecord[], string> {
  let names: string[];
  try {
    names = fs.readdirSync(roundsDir(root));
  } catch (e) {
    if (errnoOf(e) === 'ENOENT') return ok([]);
    throw e;
  }
  const rounds: RoundRecord[] = [];
  const errors: string[] = [];
  for (const name of names.filter((n) => /^\d{6}\.json$/.test(n)).sort()) {
    if (Number(name.slice(0, 6)) <= after) continue;
    const r = parseJsonWith(roundSchema, fs.readFileSync(`${roundsDir(root)}/${name}`, 'utf8'), `rounds/${name}`);
    if (r.ok) rounds.push(r.value);
    else errors.push(...r.errors);
  }
  return errors.length ? fail(...errors) : ok(rounds);
}

// ---------- 読み終えた版の本文 ----------

/** 読み終えた版の本文の中身（ハッシュの名前なので、既にあれば書かない＝null） */
export function snapWrite(root: string, hash: string, lines: readonly string[]): FileWrite | null {
  const file = snapFile(root, hash);
  return fs.existsSync(file) ? null : { file, data: lines.join('\n') };
}

export function readSnap(root: string, hash: string): string[] | undefined {
  const raw = readIfExists(snapFile(root, hash));
  return raw === undefined ? undefined : raw.toString('utf8').split('\n');
}

// ---------- サーバーの情報（合言葉を含むので 0600）と前回のポート。案件のデータではないので、コミットに入れず、起きるたびに書き直す ----------

const serverInfoSchema = z.object({
  pid: z.number().int(),
  port: z.number().int(),
  token: z.string(),
  startedAt: z.string(),
});
export type ServerInfo = z.infer<typeof serverInfoSchema>;

export function writeServerInfo(root: string, info: ServerInfo): void {
  writeFileAtomic(serverFile(root), `${JSON.stringify(info)}\n`, 0o600);
}

/** 無い・壊れている → undefined（動いているサーバーは無い扱い。起こし直せば書き直される） */
export function readServerInfo(root: string): ServerInfo | undefined {
  const raw = readIfExists(serverFile(root));
  if (raw === undefined) return undefined;
  const r = parseJsonWith(serverInfoSchema, raw.toString('utf8'), 'server.json');
  return r.ok ? r.value : undefined;
}

export function removeServerInfo(root: string): void {
  fs.rmSync(serverFile(root), { force: true });
}

/** 前回のポート。無い・壊れている → undefined（空いているポートで起こす） */
export function readLastPort(root: string): number | undefined {
  const n = Number(readIfExists(portFile(root))?.toString('utf8').trim());
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
}

export function writeLastPort(root: string, port: number): void {
  writeFileAtomic(portFile(root), `${port}\n`);
}
