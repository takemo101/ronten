// 対象プロジェクトの操作（状態の書き手はここだけ）：排他を取って、読んで、適用して、書くものをまとめて 1 つのコミットで書く（commit.ts）。
import fs from 'node:fs';
import path from 'node:path';
import {
  type AiApplyContext,
  type Applied,
  type ApplyInput,
  applyAiInput,
  applyHumanOp,
  buildDigest,
  buildView,
  type Clock,
  type Config,
  configSchema,
  emptyState,
  fail,
  type HumanOp,
  ID_KINDS,
  type IdKind,
  idNumber,
  ok,
  RECENT_ROUNDS,
  type Result,
  type RoundRecord,
  type State,
  sendInbox,
  type View,
} from '../shared';
import { commitWrites, type FileWrite } from './commit';
import { currentHashOf, evidenceResolver, sourceReader } from './evidence';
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
export function recentRounds(root: string, state: State): Result<RoundRecord[], string> {
  return readRounds(root, Math.max(0, state.seq.round - RECENT_ROUNDS));
}

/** 画面の形（最近の往復つき・AI が待っているか）。CLI の build・サーバーが使う */
export function projectView(root: string, data: ProjectData, mode: View['mode'], now: string): Result<View, string> {
  const rounds = recentRounds(root, data.state);
  if (!rounds.ok) return rounds;
  return ok(
    buildView(data.state, data.config, {
      mode,
      now,
      rounds: rounds.value,
      aiLive: mode === 'live' && aiWaiting(root),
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

/** `apply`：すべて検査してから、読み終えた版の本文・資料の本文・往復の記録・状態を 1 つのコミットで書く。1 つでも失敗したら何も書かない */
export function applyAi(root: string, input: ApplyInput, clock: Clock): Promise<Result<ApplyOutcome, string>> {
  return withLock(root, () => {
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) return data;
    const { state } = data.value;
    const read = sourceReader(root);
    const ctx: AiApplyContext = {
      now,
      hash: materialHash,
      resolveEvidence: evidenceResolver(state, read),
      currentHash: currentHashOf(state, read),
      isFile: isProjectFile(root),
      materialBody: materialReader(root),
    };
    const applied = applyAiInput(state, input, ctx);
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
    // 読み終えた版の本文を残す（次に資料が変わったとき、差分で渡す）
    const writes: FileWrite[] = [];
    for (const op of input.ops) {
      if (op.op !== 'mark_read') continue;
      const rendered = read(op.path, next.sources[op.path]?.kind ?? kindOf(op.path))?.rendered();
      const snap = rendered?.readable ? snapWrite(root, op.hash, rendered.lines) : null;
      if (snap !== null && !writes.some((w) => w.file === snap.file)) writes.push(snap);
    }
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

/**
 * `check`：整合の検査。エラー：参照の実在（スレッドの論点と相手・メッセージのスレッドと論点と発言者と問い・決定の論点とスレッドと
 * メッセージと合意と置き換え・結論の決定と合意・関連の相手（開いた論点どうし。自分自身でない）・メッセージの資料・資料の論点ともとにしたものと添付先）・
 * ID と採番・要件の番号の重複・根拠の資料の実在・往復の記録の番号。
 * 注意：あなた（立場 me）が 1 人でない・決定とスレッドの論点が違う・資料の今の版に無い根拠・抜けた往復の記録・
 * 資料（A-…）の元のファイルが無い・本文のファイルが無い・本文がファイルで直された
 */
export function checkProject(root: string, now: string): Result<{ readonly warnings: readonly string[] }, string> {
  const data = readProject(root, now);
  if (!data.ok) return data;
  const { state } = data.value;
  const errors: string[] = [];
  const warnings: string[] = [];
  // 採番：キーと id が同じ・番号が採番を超えない（番号の再利用を防ぐ）。種類は ids.ts の表
  const tables: readonly (readonly [IdKind, Readonly<Record<string, { readonly id: string }>>])[] = [
    ['person', state.people],
    ['issue', state.issues],
    ['thread', state.threads],
    ['message', state.messages],
    ['decision', state.decisions],
    ['material', state.materials],
  ];
  for (const [kind, table] of tables) {
    const seq = state.seq[kind];
    for (const [key, v] of Object.entries(table)) {
      if (key !== v.id) errors.push(`${ID_KINDS[kind].label} のキー ${key} と id ${v.id} が違います`);
      if (idNumber(v.id) > seq) errors.push(`${v.id} の番号が採番（seq ${seq}）より大きい（再利用のおそれ）`);
    }
  }
  const people = (owner: string, what: string, ids: readonly string[]): void => {
    for (const id of ids) if (!state.people[id]) errors.push(`${owner} の${what} ${id} が名簿にありません`);
  };
  /** 開いた論点（閉じた論点に残っているのはまとめ損ね） */
  const liveIssue = (owner: string, id: string): void => {
    const issue = state.issues[id];
    if (!issue) errors.push(`${owner} の論点 ${id} がありません`);
    else if (issue.status === 'closed') errors.push(`${owner} が閉じた論点 ${id} に残っています`);
  };
  const me = Object.values(state.people).filter((p) => p.side === 'me');
  if (me.length !== 1) warnings.push(`あなた（立場 me）の人が ${me.length} 人です（1 人にしてください）`);
  for (const issue of Object.values(state.issues)) {
    if (issue.mergedInto !== null && !state.issues[issue.mergedInto])
      errors.push(`${issue.id} のまとめ先 ${issue.mergedInto} がありません`);
    const c = issue.conclusion;
    if (c) {
      for (const id of c.decisions) {
        const d = state.decisions[id];
        if (!d) errors.push(`${issue.id} の結論のもとにした決定 ${id} がありません`);
        else if (d.issue !== issue.id)
          errors.push(`${issue.id} の結論のもとにした決定 ${id} は論点 ${d.issue} のものです`);
      }
      people(issue.id, '結論の合意', c.agreed);
    }
    for (const l of issue.links) {
      const to = state.issues[l.to];
      if (!to) errors.push(`${issue.id} の関連の相手 ${l.to} がありません`);
      else if (to.id === issue.id) errors.push(`${issue.id} に自分自身への関連があります`);
      else if (issue.status === 'closed' || to.status === 'closed')
        errors.push(`${issue.id} から ${l.to} への関連が閉じた論点に残っています`);
    }
  }
  for (const t of Object.values(state.threads)) {
    if (t.issue !== null) liveIssue(t.id, t.issue);
    people(t.id, '相手', t.with);
  }
  const exists = new Map<string, boolean>();
  const fileExists = (rel: string): boolean => {
    let v = exists.get(rel);
    if (v === undefined) {
      v = fs.existsSync(sourcePath(root, rel));
      exists.set(rel, v);
    }
    return v;
  };
  for (const m of Object.values(state.messages)) {
    if (m.thread !== null) {
      const t = state.threads[m.thread];
      if (!t) errors.push(`${m.id} のスレッド ${m.thread} がありません`);
    } else if (m.issue !== null && !state.issues[m.issue]) errors.push(`${m.id} の論点 ${m.issue} がありません`);
    if (m.by !== null) people(m.id, '発言者', [m.by]);
    if (m.material !== null && !state.materials[m.material]) errors.push(`${m.id} の資料 ${m.material} がありません`);
    if (m.replyTo !== null) {
      const ask = state.messages[m.replyTo];
      if (!ask) errors.push(`${m.id} が答えた問い ${m.replyTo} がありません`);
      else if (ask.kind !== 'ask') errors.push(`${m.id} が答えた ${m.replyTo} は問いではありません`);
    }
    const e = m.evidence;
    if (e) {
      if (!fileExists(e.path)) errors.push(`${m.id} の根拠の資料 ${e.path} がありません`);
      else if (e.outdated) warnings.push(`${m.id} の原文が資料 ${e.path} の今の版にありません`);
    }
  }
  const numbers = new Map<number, string>();
  for (const d of Object.values(state.decisions)) {
    liveIssue(d.id, d.issue);
    if (d.thread !== null) {
      const t = state.threads[d.thread];
      if (!t) errors.push(`${d.id} のスレッド ${d.thread} がありません`);
      // スレッドを移したあとに、元の論点に残る決定もありうる。気づけるように注意だけ
      else if (t.issue !== d.issue) warnings.push(`${d.id} の論点 ${d.issue} がスレッド ${t.id} の論点と違います`);
    }
    if (d.message !== null) {
      const m = state.messages[d.message];
      if (!m) errors.push(`${d.id} の根拠の発言 ${d.message} がありません`);
      else if (m.thread !== d.thread) errors.push(`${d.id} の根拠の発言 ${d.message} は別のスレッドのものです`);
    }
    people(d.id, '合意', d.agreed);
    for (const id of d.replaces)
      if (id === d.id || !state.decisions[id]) errors.push(`${d.id} が置き換える決定 ${id} がありません`);
    if (d.number !== null) {
      const other = numbers.get(d.number);
      if (other !== undefined) errors.push(`${d.id} と ${other} の要件の番号（${d.number}）が同じです`);
      numbers.set(d.number, d.id);
      if (d.number > state.seq.requirement)
        errors.push(`${d.id} の要件の番号 ${d.number} が採番（seq ${state.seq.requirement}）より大きい`);
    }
  }
  const material = materialReader(root);
  for (const m of Object.values(state.materials)) {
    for (const id of m.issues) liveIssue(m.id, id);
    for (const id of m.basis.messages)
      if (!state.messages[id]) errors.push(`${m.id} のもとにした発言 ${id} がありません`);
    for (const id of m.basis.decisions)
      if (!state.decisions[id]) errors.push(`${m.id} のもとにした決定 ${id} がありません`);
    for (const id of m.basis.materials)
      if (id === m.id || !state.materials[id]) errors.push(`${m.id} のもとにした資料 ${id} がありません`);
    if (m.kind === 'summary' && m.basis.messages.length + m.basis.decisions.length + m.basis.materials.length === 0)
      warnings.push(`${m.id} は AI がまとめた資料ですが、もとにしたものがありません`);
    for (const id of m.attached) {
      const msg = state.messages[id];
      if (!msg) errors.push(`${m.id} の添付先のメッセージ ${id} がありません`);
      else if (msg.kind !== 'said') errors.push(`${m.id} の添付先 ${id} は発言ではありません`);
    }
    if (m.from.path !== null && !fileExists(m.from.path))
      warnings.push(`${m.id} の元の資料 ${m.from.path} がありません`);
    const body = material(m.id);
    if (body === null) warnings.push(`${m.id} の本文のファイル .ronten/materials/${m.id}.md がありません`);
    else if (body.hash !== m.hash)
      warnings.push(`${m.id} の本文がファイルで直されています（AI は読んで read_material）`);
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
