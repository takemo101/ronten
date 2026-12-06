// 対象プロジェクトの操作（状態の書き手はここだけ）：排他を取って、読んで、適用して、一時ファイル → rename。
import fs from 'node:fs';
import path from 'node:path';
import {
  type AiApplyContext,
  type Applied,
  type ApplyInput,
  applyAiInput,
  applyHumanOp,
  applyImportedRows,
  buildDigest,
  buildKnowledge,
  buildView,
  type Clock,
  type Config,
  configSchema,
  fail,
  type HumanOp,
  ID_KINDS,
  type IdKind,
  idNumber,
  isVirtualPath,
  type Near,
  nearApplied,
  ok,
  partyNormalizer,
  RECENT_ROUNDS,
  type Result,
  type RoundRecord,
  type State,
  sendInbox,
  type View,
  virtualLines,
} from '../shared';
import { currentHashOf, evidenceResolver, sourceReader } from './evidence';
import { aiWaiting } from './live';
import { withLock } from './lock';
import { configFile, sourcePath } from './paths';
import { kindOf } from './render';
import {
  ensureRontenDir,
  loadConfig,
  loadState,
  readRounds,
  roundExists,
  saveSnap,
  saveState,
  writeRound,
} from './repository';
import { type ScanSummary, scanSources } from './scan';
import { readTables } from './tables';

export interface ProjectData {
  readonly config: Config;
  readonly state: State;
}

export function readProject(root: string): Result<ProjectData, string> {
  const config = loadConfig(root);
  if (!config.ok) return config;
  const state = loadState(root);
  if (!state.ok) return state;
  return ok({ config: config.value, state: state.value });
}

/** 最近の往復（画面の「最近の変化」に出す RECENT_ROUNDS 件。古い順。buildView が新しい順に並べる） */
export function recentRounds(root: string, state: State): Result<RoundRecord[], string> {
  return readRounds(root, Math.max(0, state.seq.round - RECENT_ROUNDS));
}

/** 画面の形（最近の往復つき・AI が待っているか）。CLI の build・サーバーが使う */
export function projectView(root: string, data: ProjectData, mode: View['mode'], now: string): Result<View, string> {
  const rounds = recentRounds(root, data.state);
  if (!rounds.ok) return rounds;
  return ok(
    buildView(data.state, data.config, { mode, now, rounds: rounds.value, aiLive: mode === 'live' && aiWaiting(root) }),
  );
}

/** `init`：設定の雛形（configSchema の既定値。name はフォルダ名）。あれば止まる */
export function initProject(root: string): Result<{ readonly file: string; readonly config: Config }, string> {
  const file = configFile(root);
  if (fs.existsSync(file)) return fail(`${file} は既にあります`);
  ensureRontenDir(root);
  const config = configSchema.parse({ name: path.basename(path.resolve(root)) });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  return ok({ file, config });
}

/** `scan` */
export function scanProject(root: string, clock: Clock): Promise<Result<ScanSummary, string>> {
  return withLock(root, () => {
    const data = readProject(root);
    if (!data.ok) return data;
    const state = structuredClone(data.value.state);
    const summary = scanSources(root, data.value.config, state, sourceReader(root), clock.now());
    saveState(root, state);
    return ok(summary);
  });
}

export interface ApplyOutcome {
  readonly round: number;
  readonly changes: readonly string[];
  /** この適用で作った回答・決まりの候補に近い、今効いている決まり（近いものがあるときだけ。ぶつかるなら raise_conflict） */
  readonly near?: readonly Near[];
}

/** `apply`：すべて検査してから、往復の記録と状態を書く。1 つでも失敗したら何も書かない */
export function applyAi(root: string, input: ApplyInput, clock: Clock): Promise<Result<ApplyOutcome, string>> {
  return withLock(root, () => {
    const data = readProject(root);
    if (!data.ok) return data;
    const { config, state } = data.value;
    const now = clock.now();
    const read = sourceReader(root);
    const ctx: AiApplyContext = {
      now,
      normalizeParty: partyNormalizer(config),
      internalParty: config.internalParty,
      factKinds: config.factKinds,
      resolveEvidence: evidenceResolver(state, read),
      currentHash: currentHashOf(state, read),
    };
    const applied = applyAiInput(state, input, ctx);
    if (!applied.ok) return applied;
    const next = applied.value.state;
    const n = next.seq.round;
    if (roundExists(root, n)) return fail(`往復の記録 ${n} が既にあります（状態と記録の番号が食い違っています）`);
    for (const op of input.ops) {
      if (op.op !== 'mark_read' || isVirtualPath(op.path)) continue;
      const rendered = read(op.path, next.sources[op.path]?.kind ?? kindOf(op.path))?.rendered();
      if (rendered?.readable) saveSnap(root, op.hash, rendered.lines);
    }
    const written = writeRound(root, {
      n,
      by: 'ai',
      at: now,
      ops: input.ops,
      message: input.message?.trim() || null,
      changes: applied.value.changes,
    });
    if (!written.ok) return written;
    saveState(root, next);
    const near = nearApplied(state, next);
    return ok({ round: n, changes: applied.value.changes, ...(near.length ? { near } : {}) });
  });
}

/** 画面の人の op：適用してすぐ書き、受信箱に積む */
export function applyHuman(root: string, op: HumanOp, clock: Clock): Promise<Result<Applied & ProjectData, string>> {
  return withLock(root, () => {
    const data = readProject(root);
    if (!data.ok) return data;
    const { config, state } = data.value;
    const r = applyHumanOp(state, op, {
      now: clock.now(),
      normalizeParty: partyNormalizer(config),
      internalParty: config.internalParty,
      factKinds: config.factKinds,
    });
    if (!r.ok) return r;
    saveState(root, r.value.state);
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
 * まだ受け取っていない人の往復を digest にして返し、受け取り済みにする。無ければ null
 */
export function pullHumanRounds(
  root: string,
  clock: Clock,
  opts: PullOptions = {},
): Promise<Result<Pulled | null, string>> {
  return withLock(root, () => {
    const data = readProject(root);
    if (!data.ok) return data;
    const { config } = data.value;
    let state = data.value.state;
    const now = clock.now();
    const last = state.inbox.at(-1);
    const quiet = last === undefined || Date.parse(now) - Date.parse(last.at) >= (opts.quietMs ?? 0);
    if (last !== undefined && quiet) {
      const sent = sendInbox(state, undefined, now);
      if (!sent.ok) return sent;
      const written = writeRound(root, sent.value.round);
      if (!written.ok) return written;
      state = sent.value.state;
      saveState(root, state);
    }
    const rounds = readRounds(root, state.cursor.aiSeenRound);
    if (!rounds.ok) return rounds;
    const human = rounds.value.filter((r) => r.by === 'human');
    if (human.length === 0) return ok(null);
    const digest = buildDigest(state, config, { now, rounds: human });
    const seen = Math.max(...rounds.value.map((r) => r.n));
    saveState(root, { ...state, cursor: { aiSeenRound: seen } });
    return ok({ rounds: human.map((r) => r.n), digest });
  });
}

export interface ImportOutcome {
  readonly round: number | null;
  readonly changes: readonly string[];
  readonly files: readonly string[];
  readonly warnings: readonly string[];
}

/** `import`：設定の tables から確認事項を取り込む。変わったものがあれば、AI の往復として記録する */
export function importTables(root: string, clock: Clock): Promise<Result<ImportOutcome, string>> {
  return withLock(root, () => {
    const data = readProject(root);
    if (!data.ok) return data;
    const { config, state } = data.value;
    if (config.tables.length === 0) return fail('config.json の tables が空です（取り込む表を書いてください）');
    const tables = readTables(root, config);
    if (!tables.ok) return tables;
    const now = clock.now();
    const r = applyImportedRows(state, tables.value.rows, now);
    if (!r.ok) return r;
    const base = { files: tables.value.files, warnings: tables.value.warnings };
    if (r.value.changes.length === 0) {
      saveState(root, r.value.state);
      return ok({ ...base, round: null, changes: [] });
    }
    const n = r.value.state.seq.round;
    const written = writeRound(root, {
      n,
      by: 'ai',
      at: now,
      ops: [],
      message: '表の取り込み',
      changes: r.value.changes,
    });
    if (!written.ok) return written;
    saveState(root, r.value.state);
    return ok({ ...base, round: n, changes: r.value.changes });
  });
}

/** `check`：整合の検査（参照の実在・ID・根拠の資料の実在・派生元・前提・関連・相手に出す文・決まり・食い違い） */
export function checkProject(root: string): Result<{ readonly warnings: readonly string[] }, string> {
  const data = readProject(root);
  if (!data.ok) return data;
  const { config, state } = data.value;
  const errors: string[] = [];
  const warnings: string[] = [];
  // 採番：キーと id が同じ・番号が採番を超えない（番号の再利用を防ぐ）。種類は ids.ts の表
  const tables: readonly (readonly [IdKind, Readonly<Record<string, { readonly id: string }>>])[] = [
    ['issue', state.issues],
    ['item', state.items],
    ['rule', state.rules],
    ['answer', state.answers],
    ['intake', state.intakes],
    ['letter', state.letters],
    ['request', state.requests],
    ['fact', state.facts],
  ];
  for (const [kind, table] of tables) {
    const seq = state.seq[kind];
    for (const [key, v] of Object.entries(table)) {
      if (key !== v.id) errors.push(`${ID_KINDS[kind].label} のキー ${key} と id ${v.id} が違います`);
      if (idNumber(v.id) > seq) errors.push(`${v.id} の番号が採番（seq ${seq}）より大きい（再利用のおそれ）`);
    }
  }
  for (const issue of Object.values(state.issues))
    for (const m of issue.memos)
      if (idNumber(m.id) > state.seq.memo) errors.push(`${m.id} の番号が採番（seq ${state.seq.memo}）より大きい`);
  const exists = new Map<string, boolean>();
  const fileExists = (rel: string): boolean => {
    if (isVirtualPath(rel)) return virtualLines(state, rel) !== undefined;
    let v = exists.get(rel);
    if (v === undefined) {
      v = fs.existsSync(sourcePath(root, rel));
      exists.set(rel, v);
    }
    return v;
  };
  const checkEvidence = (owner: string, list: readonly { path: string }[]): void => {
    for (const e of list) if (!fileExists(e.path)) errors.push(`${owner} の根拠の資料 ${e.path} がありません`);
  };
  const checkAnswer = (owner: string, id: string | null): void => {
    if (id !== null && !state.answers[id]) errors.push(`${owner} の派生元の回答 ${id} がありません`);
  };
  for (const answer of Object.values(state.answers)) {
    if (!state.items[answer.item]) errors.push(`${answer.id} の確認事項 ${answer.item} がありません`);
    if (answer.evidence) checkEvidence(answer.id, [answer.evidence]);
  }
  for (const item of Object.values(state.items)) {
    if (item.issue !== null) {
      const issue = state.issues[item.issue];
      if (!issue) errors.push(`${item.id} の論点 ${item.issue} がありません`);
      else if (issue.status === 'closed') errors.push(`${item.id} が閉じた論点 ${item.issue} に残っています`);
    }
    checkEvidence(item.id, item.evidence);
    checkAnswer(item.id, item.from);
    // 文に入れた質問：文があり、文の点にこの質問がある（向きは 2 か所に保存している）
    if (item.letter !== null && !state.letters[item.letter]?.items.includes(item.id))
      errors.push(`${item.id} の文 ${item.letter} が無いか、その文の点に ${item.id} がありません`);
  }
  for (const letter of Object.values(state.letters)) {
    if (!state.issues[letter.issue]) errors.push(`${letter.id} の論点 ${letter.issue} がありません`);
    for (const id of letter.items) {
      const item = state.items[id];
      if (!item) errors.push(`${letter.id} の質問 ${id} がありません`);
      else if (item.letter !== letter.id) errors.push(`${letter.id} の質問 ${id} の文が ${item.letter ?? '空'} です`);
    }
  }
  for (const intake of Object.values(state.intakes))
    if (intake.letter !== null && !state.letters[intake.letter])
      errors.push(`${intake.id} が返事をした文 ${intake.letter} がありません`);
  for (const issue of Object.values(state.issues)) {
    if (issue.mergedInto !== null && !state.issues[issue.mergedInto])
      errors.push(`${issue.id} のまとめ先 ${issue.mergedInto} がありません`);
    for (const f of issue.flags)
      for (const id of f.items) if (!state.items[id]) errors.push(`${issue.id} の札「${f.type}」の ${id} がありません`);
    for (const d of issue.decided) checkEvidence(issue.id, d.evidence);
    checkAnswer(issue.id, issue.from);
    if (issue.conclusion) {
      checkEvidence(issue.id, issue.conclusion.evidence);
      for (const p of issue.conclusion.premises)
        if (!state.issues[p]) errors.push(`${issue.id} の結論の前提 ${p} がありません`);
      for (const id of issue.conclusion.facts ?? [])
        if (!state.facts[id]) errors.push(`${issue.id} の結論の行 ${id} がありません`);
    }
    for (const l of issue.links) if (!state.issues[l.to]) errors.push(`${issue.id} の関連の先 ${l.to} がありません`);
    // 食い違い：ぶつかっている決まり・ぶつけた回答・候補がある
    for (const c of issue.conflicts) {
      for (const id of c.facts) if (!state.facts[id]) errors.push(`${issue.id} の食い違いの決まり ${id} がありません`);
      if (c.answer !== null && !state.answers[c.answer])
        errors.push(`${issue.id} の食い違いの回答 ${c.answer} がありません`);
      if (c.fact !== null && !state.facts[c.fact]) errors.push(`${issue.id} の食い違いの候補 ${c.fact} がありません`);
      checkEvidence(issue.id, c.evidence);
    }
  }
  // 依頼：対象の論点・質問がある（質問はあとで移せるので、論点との組は見ない）
  for (const r of Object.values(state.requests)) {
    if (r.issue !== null && !state.issues[r.issue]) errors.push(`${r.id} の論点 ${r.issue} がありません`);
    if (r.item !== null && !state.items[r.item]) errors.push(`${r.id} の質問 ${r.item} がありません`);
  }
  // 決まり：論点（閉じていない）・移した記録の論点・置き換える決まりがある。区分が設定に無いのは注意だけ（設定はあとで変えられる）
  for (const f of Object.values(state.facts)) {
    if (f.issue !== null) {
      const issue = state.issues[f.issue];
      if (!issue) errors.push(`${f.id} の論点 ${f.issue} がありません`);
      else if (issue.status === 'closed') errors.push(`${f.id} が閉じた論点 ${f.issue} に残っています`);
    }
    for (const m of f.movedFrom)
      if (m.issue !== null && !state.issues[m.issue]) errors.push(`${f.id} を移す前の論点 ${m.issue} がありません`);
    for (const id of f.supersedes)
      if (id === f.id || !state.facts[id]) errors.push(`${f.id} が置き換える決まり ${id} がありません`);
    checkEvidence(f.id, f.evidence);
    if (!config.factKinds.includes(f.kind)) warnings.push(`${f.id} の区分「${f.kind}」が設定の factKinds にありません`);
  }
  const rounds = readRounds(root, 0);
  if (!rounds.ok) errors.push(...rounds.errors);
  else {
    const ns = new Set(rounds.value.map((r) => r.n));
    for (const n of ns)
      if (n > state.seq.round) errors.push(`往復の記録 ${n} が採番（seq ${state.seq.round}）より大きい`);
    for (let n = 1; n <= state.seq.round; n++) if (!ns.has(n)) warnings.push(`往復の記録 ${n} がありません`);
  }
  return errors.length ? fail(...errors) : ok({ warnings });
}

/** `knowledge`：確定（と見直し）の論点を、指定の場所に Markdown のファイルで書く */
export function writeKnowledge(
  root: string,
  outDir: string,
): Result<{ readonly dir: string; readonly files: readonly string[] }, string> {
  const data = readProject(root);
  if (!data.ok) return data;
  const files = buildKnowledge(data.value.state, data.value.config);
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(outDir, f.path), f.text);
  return ok({ dir: outDir, files: files.map((f) => f.path) });
}
