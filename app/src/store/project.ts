// 対象プロジェクトの操作（状態の書き手はここだけ）：排他を取って、読んで、適用して、書くものをまとめて 1 つのコミットで書く（commit.ts）。
import fs from 'node:fs';
import path from 'node:path';
import {
  type AiApplyContext,
  type AiOp,
  type Applied,
  type ApplyInput,
  applyAiInput,
  applyHumanOp,
  buildDigest,
  buildView,
  type Clock,
  type Config,
  checkState,
  configSchema,
  emptyState,
  fail,
  type HumanOp,
  ok,
  RECENT_ROUNDS,
  type Result,
  type RoundRecord,
  type State,
  sendInbox,
  type View,
} from '../shared';
import { commitWrites, type FileWrite } from './commit';
import { currentHashOf, evidenceResolver, type SourceReader, sourceReader } from './evidence';
import { aiWaiting } from './live';
import { withLock } from './lock';
import { isProjectFile, materialFileWrites, materialHash, materialReader } from './materials';
import { configFile, sourcePath, stateFile } from './paths';
import { kindOf } from './render';
import { configWrite, loadConfig, loadState, readRounds, roundWrite, snapWrite, stateWrite } from './repository';
import { type ScanSummary, scanSources } from './scan';

export interface ProjectData {
  readonly config: Config;
  readonly state: State;
}

/** 設定と状態を読む。now は状態がまだ無いときの空の状態と、前の版からの移行が使う時刻 */
export function readProject(root: string, now: string): Result<ProjectData, string> {
  const config = loadConfig(root);
  if (!config.ok) return config;
  const state = loadState(root, now);
  if (!state.ok) return state;
  return ok({ config: config.value, state: state.value });
}

/** 最近の往復（画面の「最近の変化」に出す RECENT_ROUNDS 件。古い順。buildView が新しい順に並べる） */
function recentRounds(root: string, state: State): Result<RoundRecord[], string> {
  return readRounds(root, Math.max(0, state.seq.round - RECENT_ROUNDS));
}

/** 画面の形（最近の往復つき・AI が待っているか。agent は、画面から動かすエージェントを選んでいるか）。CLI の build・サーバーが使う */
export function projectView(
  root: string,
  data: ProjectData,
  mode: View['mode'],
  now: string,
  agent = false,
): Result<View, string> {
  const rounds = recentRounds(root, data.state);
  if (!rounds.ok) return rounds;
  return ok(
    buildView(data.state, data.config, {
      mode,
      now,
      rounds: rounds.value,
      aiLive: mode === 'live' && (agent || aiWaiting(root)),
      materials: materialReader(root),
    }),
  );
}

/** `init`：設定の雛形（configSchema の既定値。name はフォルダ名）と、空の状態（人の名簿に「私」だけ）。設定があれば止まる */
export function initProject(
  root: string,
  now: string,
): Promise<Result<{ readonly file: string; readonly config: Config }, string>> {
  return withLock(root, () => {
    const file = configFile(root);
    if (fs.existsSync(file)) return fail(`${file} は既にあります`);
    const config = configSchema.parse({ name: path.basename(path.resolve(root)) });
    const writes = [configWrite(root, config)];
    // 状態だけが残っている（設定を消して作り直す）ときは、状態をそのまま使う
    if (!fs.existsSync(stateFile(root))) writes.push(stateWrite(root, emptyState(now)));
    commitWrites(root, writes);
    return ok({ file, config });
  });
}

/** `scan` */
export function scanProject(root: string, clock: Clock): Promise<Result<ScanSummary, string>> {
  return withLock(root, () => {
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) return data;
    const state = structuredClone(data.value.state);
    const summary = scanSources(root, data.value.config, state, sourceReader(root), now);
    commitWrites(root, [stateWrite(root, state)]);
    return ok(summary);
  });
}

export interface ApplyOutcome {
  readonly round: number;
  readonly changes: readonly string[];
}

/** AI の op の適用の文脈：資料のファイルと照合し、資料の本文のファイルを読む（`apply` と、`host pull` の AI の項目） */
export function aiApplyContext(root: string, state: State, now: string, read: SourceReader): AiApplyContext {
  return {
    now,
    hash: materialHash,
    resolveEvidence: evidenceResolver(state, read),
    currentHash: currentHashOf(state, read),
    isFile: isProjectFile(root),
    materialBody: materialReader(root),
  };
}

/** mark_read で読み終えた版の本文を残す書き込み（次に資料が変わったとき、差分で渡す）。同じ版は 1 つ */
export function readSnapWrites(root: string, ops: readonly AiOp[], next: State, read: SourceReader): FileWrite[] {
  const writes: FileWrite[] = [];
  for (const op of ops) {
    if (op.op !== 'mark_read') continue;
    const rendered = read(op.path, next.sources[op.path]?.kind ?? kindOf(op.path))?.rendered();
    const snap = rendered?.readable ? snapWrite(root, op.hash, rendered.lines) : null;
    if (snap !== null && !writes.some((w) => w.file === snap.file)) writes.push(snap);
  }
  return writes;
}

/** `apply`：すべて検査してから、読み終えた版の本文・資料の本文・往復の記録・状態を 1 つのコミットで書く。1 つでも失敗したら何も書かない */
export function applyAi(root: string, input: ApplyInput, clock: Clock): Promise<Result<ApplyOutcome, string>> {
  return withLock(root, () => {
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) return data;
    const { state } = data.value;
    const read = sourceReader(root);
    const applied = applyAiInput(state, input, aiApplyContext(root, state, now, read));
    if (!applied.ok) return applied;
    const next = applied.value.state;
    const n = next.seq.round;
    const round = roundWrite(root, {
      n,
      by: 'ai',
      at: now,
      ops: input.ops,
      message: input.message?.trim() || null,
      changes: applied.value.changes,
    });
    if (!round.ok) return round;
    const writes = readSnapWrites(root, input.ops, next, read);
    writes.push(...materialFileWrites(root, next, applied.value.materialWrites), round.value, stateWrite(root, next));
    commitWrites(root, writes);
    return ok({ round: n, changes: applied.value.changes });
  });
}

/** 画面の人の op：適用してすぐ書き（資料の本文と状態を 1 つのコミットで）、受信箱に積む */
export function applyHuman(root: string, op: HumanOp, clock: Clock): Promise<Result<Applied & ProjectData, string>> {
  return withLock(root, () => {
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) return data;
    const { config, state } = data.value;
    const r = applyHumanOp(state, op, { now, hash: materialHash });
    if (!r.ok) return r;
    commitWrites(root, [
      ...materialFileWrites(root, r.value.state, r.value.materialWrites),
      stateWrite(root, r.value.state),
    ]);
    return ok({ ...r.value, config });
  });
}

export interface Pulled {
  readonly rounds: readonly number[];
  readonly digest: string;
}

export interface PullOptions {
  /**
   * 受信箱の最後の操作から、この時間（ミリ秒）静かになるまで送らない（画面で続けて決めている途中で割り込まない）。
   * 省くと、受信箱をすぐ往復にする
   */
  readonly quietMs?: number;
}

/**
 * `pull`：画面の受信箱を 1 つの往復にして記録し（「AI に送る」の代わり。判断 16）、
 * まだ受け取っていない人の往復を digest にして返し、受け取り済みにする。無ければ null。
 * 往復の記録と状態（受信箱を空にし、受け取り済みにした）は 1 つのコミットで書く
 */
export function pullHumanRounds(
  root: string,
  clock: Clock,
  opts: PullOptions = {},
): Promise<Result<Pulled | null, string>> {
  return withLock(root, () => {
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) return data;
    const { config } = data.value;
    let state = data.value.state;
    const rounds = readRounds(root, state.cursor.aiSeenRound);
    if (!rounds.ok) return rounds;
    const all: RoundRecord[] = rounds.value;
    const writes: FileWrite[] = [];
    const last = state.inbox.at(-1);
    const quiet = last === undefined || Date.parse(now) - Date.parse(last.at) >= (opts.quietMs ?? 0);
    if (last !== undefined && quiet) {
      const sent = sendInbox(state, undefined, now);
      if (!sent.ok) return sent;
      const round = roundWrite(root, sent.value.round);
      if (!round.ok) return round;
      writes.push(round.value);
      all.push(sent.value.round);
      state = sent.value.state;
    }
    const human = all.filter((r) => r.by === 'human');
    if (human.length === 0) return ok(null);
    const digest = buildDigest(state, config, { now, rounds: human, materials: materialReader(root) });
    const seen = Math.max(...all.map((r) => r.n));
    commitWrites(root, [...writes, stateWrite(root, { ...state, cursor: { aiSeenRound: seen } })]);
    return ok({ rounds: human.map((r) => r.n), digest });
  });
}

/** `check`：整合の検査（規則は shared の checkState。資料のファイル・本文のファイル・往復の記録を読んで渡す） */
export function checkProject(root: string, now: string): Result<{ readonly warnings: readonly string[] }, string> {
  const data = readProject(root, now);
  if (!data.ok) return data;
  const rounds = readRounds(root, 0);
  return checkState(data.value.state, {
    fileExists: (rel) => fs.existsSync(sourcePath(root, rel)),
    materials: materialReader(root),
    rounds: rounds.ok ? ok(rounds.value.map((r) => r.n)) : rounds,
  });
}
