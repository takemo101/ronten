// `.ronten/` の読み書き：設定・状態・往復の記録・読み終えた版の本文・サーバーの情報。
import fs from 'node:fs';
import { z } from 'zod';
import {
  aiOpSchema,
  type Config,
  configSchema,
  describeHumanOp,
  emptyState,
  fail,
  humanOpSchema,
  invariant,
  ok,
  type Result,
  type RoundRecord,
  requestId,
  retiredOpSchema,
  STATE_VERSION,
  type State,
  stateSchema,
} from '../shared';
import { errnoOf, readIfExists, writeFileAtomic } from './files';
import { parseJsonWith, parseWith } from './parse';
import { configFile, portFile, rontenDir, roundFile, roundsDir, serverFile, snapFile, stateFile } from './paths';

export function loadConfig(root: string): Result<Config, string> {
  const raw = readIfExists(configFile(root));
  if (raw === undefined) return fail(`${configFile(root)} がありません。先に init してください`);
  return parseJsonWith(configSchema, raw.toString('utf8'), 'config.json');
}

/** 状態。まだ無ければ空の状態。前の版は upgradeState で今の版にして読む */
export function loadState(root: string): Result<State, string> {
  const raw = readIfExists(stateFile(root));
  if (raw === undefined) return ok(emptyState());
  const json = parseJsonWith(z.unknown(), raw.toString('utf8'), 'state.json');
  return json.ok ? upgradeState(json.value) : json;
}

// ---------- 状態の版の移行（ここだけに置く。内側は今の版の形だけを扱う。設計原則 7） ----------

type JsonObject = Record<string, unknown>;
const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 配列の要素・表の値のうち、オブジェクトのもの */
const objectsIn = (v: unknown): JsonObject[] =>
  (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []).filter(isObject);
/** 無い欄だけを埋める */
function fill(o: JsonObject, values: JsonObject): void {
  for (const [key, value] of Object.entries(values)) if (o[key] === undefined) o[key] = value;
}

/** 版 2 → 3：版 2 の間に足し、読むときに既定値で埋めていた欄を、書いて持つ形にする（JSON.parse したての値を直す） */
function upgradeFrom2(s: JsonObject): JsonObject {
  const evidenceIn = (list: unknown): void => {
    for (const e of objectsIn(list)) fill(e, { outdated: false });
  };
  if (isObject(s.seq)) fill(s.seq, { letter: 0 });
  fill(s, { letters: {} });
  for (const item of objectsIn(s.items)) {
    fill(item, { background: '', letter: null });
    evidenceIn(item.evidence);
  }
  for (const answer of objectsIn(s.answers)) if (isObject(answer.evidence)) evidenceIn([answer.evidence]);
  for (const intake of objectsIn(s.intakes)) fill(intake, { letter: null });
  for (const issue of objectsIn(s.issues)) {
    fill(issue, { wantConclusion: null });
    // 時刻を持たないわかっていることは、論点を作ったときに置く（やり取りの時間順）
    for (const d of objectsIn(issue.decided)) {
      if (d.at === undefined || d.at === '') d.at = issue.created;
      evidenceIn(d.evidence);
    }
    if (isObject(issue.conclusion)) evidenceIn(issue.conclusion.evidence);
  }
  for (const rule of objectsIn(s.rules)) fill(rule, { why: '' });
  for (const message of objectsIn(s.messages)) fill(message, { issue: null, item: null });
  // 受信箱の変更の文は、parse したあとに作る（upgradeState）
  for (const entry of objectsIn(s.inbox)) fill(entry, { change: '' });
  s.version = 3;
  return s;
}

/**
 * 版 3 → 4：メモの問い（`kind: 'ask'`）は依頼（Q-…）に、その答え（`kind: 'answer'`）は依頼の答えに移し、
 * 覚え書き（`note`）だけをメモに残す。質問に「削除した」（`hidden`）を足す
 */
function upgradeFrom3(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { request: 0 });
  const requests: JsonObject = {};
  for (const item of objectsIn(s.items)) fill(item, { hidden: false });
  const asks: { issue: unknown; memo: JsonObject; answer: JsonObject | undefined }[] = [];
  for (const issue of objectsIn(s.issues)) {
    const memos = objectsIn(issue.memos);
    for (const memo of memos)
      if (memo.kind === 'ask')
        asks.push({ issue: issue.id, memo, answer: memos.find((m) => m.kind === 'answer' && m.replyTo === memo.id) });
    issue.memos = memos.filter((m) => m.kind === 'note').map((m) => ({ id: m.id, at: m.at, text: m.text }));
  }
  // 番号は問いを書いた順
  asks.sort(
    (a, b) => String(a.memo.at).localeCompare(String(b.memo.at)) || String(a.memo.id).localeCompare(String(b.memo.id)),
  );
  let n = 0;
  for (const { issue, memo, answer } of asks) {
    n += 1;
    const id = requestId(n);
    requests[id] = {
      id,
      issue,
      item: null,
      text: memo.text,
      at: memo.at,
      answer: answer ? { text: answer.text, at: answer.at, changed: [] } : null,
    };
  }
  if (isObject(s.seq)) s.seq.request = n;
  s.requests = requests;
  // 版 2 からの受信箱のメモの問いは、もうメモではないので、ここで文を作る（ほかの op の文は parse のあとに作る）
  for (const entry of objectsIn(s.inbox))
    if (entry.change === '' && isObject(entry.op) && entry.op.op === 'memo' && entry.op.ask === true)
      entry.change = `${String(entry.op.issue)}で AI に聞いた：「${String(entry.op.text)}」`;
  s.version = 4;
  return s;
}

/** 版 4 → 5：決まり（facts）を足す。確定済みの論点は「結論を決まりに分ける」（AI の番）になる */
function upgradeFrom4(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { fact: 0 });
  fill(s, { facts: {} });
  s.version = 5;
  return s;
}

/** 版 5 → 6：取り込みに「取り消した」（withdrawn）を足す */
function upgradeFrom5(s: JsonObject): JsonObject {
  for (const intake of objectsIn(s.intakes)) fill(intake, { withdrawn: null });
  s.version = 6;
  return s;
}

/** 版 6 → 7：論点に食い違い（conflict）を足す（今までの論点は、食い違いの論点ではない） */
function upgradeFrom6(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) fill(issue, { conflict: null });
  s.version = 7;
  return s;
}

/**
 * 版 7 → 8：決まりに移した記録（movedFrom）、確認事項に AI の取り下げ（withdrawn）、論点に AI が取り下げたわかっていること・外した関連
 * （withdrawn）を足す（今までのものは、移していない・取り下げていない）。決まりの取り下げ（withdrawn）は状態の語が増えただけ
 */
function upgradeFrom7(s: JsonObject): JsonObject {
  for (const fact of objectsIn(s.facts)) fill(fact, { movedFrom: [] });
  for (const item of objectsIn(s.items)) fill(item, { withdrawn: null });
  for (const issue of objectsIn(s.issues)) fill(issue, { withdrawn: { decided: [], links: [] } });
  s.version = 8;
  return s;
}

/**
 * 版 8 → 9：結論に行（facts）を足す（前の版の結論は行を持たない＝null。確定していれば「結論を決まりに分ける」のまま）。
 * 食い違いは論点に付けたものの並び（conflicts）にする：前の版の食い違いの論点（conflict）は、その論点に付いた 1 つの未決の食い違い
 * （note は札の note かひとこと・根拠はわかっていることに残っているので空・付けた時刻は論点を作った時刻）。結論が確定すれば決着する（前の版どおり）。
 * 決まりの状態の語（draft）が増えたのは、移行が要らない
 */
function upgradeFrom8(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) {
    if (isObject(issue.conclusion)) fill(issue.conclusion, { facts: null });
    const old = issue.conflict;
    if (isObject(old)) {
      const flag = objectsIn(issue.flags).find((f) => f.type === 'conflict');
      const note = typeof flag?.note === 'string' && flag.note ? flag.note : issue.gist;
      issue.conflicts = [
        { ...old, note: typeof note === 'string' ? note : '', evidence: [], at: issue.created, resolved: null },
      ];
    } else fill(issue, { conflicts: [] });
    delete issue.conflict;
  }
  s.version = 9;
  return s;
}

/** 版 n → n+1 の移行（キーは前の版）。版を上げたら、ここに足す */
const UPGRADES: Readonly<Record<number, (s: JsonObject) => JsonObject>> = {
  2: upgradeFrom2,
  3: upgradeFrom3,
  4: upgradeFrom4,
  5: upgradeFrom5,
  6: upgradeFrom6,
  7: upgradeFrom7,
  8: upgradeFrom8,
};

/**
 * 読んだ状態（JSON）を今の版（STATE_VERSION）の形にして parse する。前の版は 1 版ずつ上げる。
 * 版 1 は移行を作らず、作り直しを促す（判断 14）。
 * 往復の記録（rounds/）の op は、その時の op の形で読む。op を消す・改名するときは、記録の読み方もここに足す（`retiredOpSchema`）
 */
export function upgradeState(raw: unknown): Result<State, string> {
  const given = isObject(raw) ? raw.version : undefined;
  if (!isObject(raw) || typeof given !== 'number' || (given !== STATE_VERSION && UPGRADES[given] === undefined))
    return fail(
      `state.json の形が古い（version ${String(given)}）。ronten ${STATE_VERSION} の形ではありません。.ronten/state.json と .ronten/rounds/ を消して作り直してください`,
    );
  let json = raw;
  for (let v = given; v < STATE_VERSION; v++) {
    const upgrade = UPGRADES[v];
    invariant(upgrade, `版 ${v} からの移行がありません`);
    json = upgrade(json);
  }
  const parsed = parseWith(stateSchema, json, 'state.json');
  if (!parsed.ok || given !== 2) return parsed;
  // 版 2 は受信箱の文を pull のときに作っていた。同じく、今の状態で作る
  const state = parsed.value;
  for (const entry of state.inbox) if (entry.change === '') entry.change = describeHumanOp(state, entry.op, entry.at);
  return ok(state);
}

export function saveState(root: string, state: State): void {
  writeFileAtomic(stateFile(root), `${JSON.stringify(state, null, 2)}\n`);
}

const GITIGNORE = 'server.json\nlock\nsnap/\nport\nai-waiting\n';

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
  ops: z.array(z.union([aiOpSchema, humanOpSchema, retiredOpSchema])),
  message: z.string().nullable(),
  changes: z.array(z.string()),
});

export const roundExists = (root: string, n: number): boolean => fs.existsSync(roundFile(root, n));

/** 往復を書く。同じ番号の記録が既にあればエラー（追記だけ） */
export function writeRound(root: string, round: RoundRecord): Result<number, string> {
  const file = roundFile(root, round.n);
  fs.mkdirSync(roundsDir(root), { recursive: true });
  try {
    fs.writeFileSync(file, `${JSON.stringify(round, null, 2)}\n`, { flag: 'wx' });
  } catch (e) {
    if (errnoOf(e) === 'EEXIST') return fail(`往復の記録 ${file} が既にあります（状態と記録の番号が食い違っています）`);
    throw e;
  }
  return ok(round.n);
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

export function saveSnap(root: string, hash: string, lines: readonly string[]): void {
  const file = snapFile(root, hash);
  if (!fs.existsSync(file)) writeFileAtomic(file, lines.join('\n'));
}

export function readSnap(root: string, hash: string): string[] | undefined {
  const raw = readIfExists(snapFile(root, hash));
  return raw === undefined ? undefined : raw.toString('utf8').split('\n');
}

// ---------- サーバーの情報（合言葉を含むので 0600） ----------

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
