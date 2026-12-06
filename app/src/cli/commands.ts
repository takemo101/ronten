// 各コマンド。結果は JSON にする値（失敗は {ok: false, errors}）。process には触らない（context から受ける）。
import fs from 'node:fs';
import path from 'node:path';
import { loadTemplate, renderPage } from '../server/html';
import { ensureServer, runningServer, serverUrl, stopServer } from '../server/serverctl';
import {
  applyInputSchema,
  buildDigest,
  buildExport,
  buildFactsExport,
  buildRecall,
  buildReport,
  buildView,
  countSources,
  isFactsFormat,
  isPending,
  liveItems,
  PHASES,
  partyNormalizer,
  type Result,
  TURNS,
  unexploredAnswers,
} from '../shared';
import { sourceReader } from '../store/evidence';
import { clearAiWaiting, markAiWaiting } from '../store/live';
import { nextSources } from '../store/next';
import { parseJsonWith } from '../store/parse';
import { boardFile } from '../store/paths';
import {
  applyAi,
  checkProject,
  importTables,
  initProject,
  projectView,
  pullHumanRounds,
  readProject,
  scanProject,
  writeKnowledge,
} from '../store/project';
import { type Args, positiveInt } from './args';
import type { CliContext } from './context';

export type Output = { readonly ok: boolean } & Record<string, unknown>;

export const failure = (errors: readonly string[]): Output => ({ ok: false, errors });
const fromResult = <T extends object>(r: Result<T, string>): Output =>
  r.ok ? { ok: true, ...r.value } : failure(r.errors);

export function init(root: string): Output {
  return fromResult(initProject(root));
}

/** 長い一覧は先頭だけを出し、総数を添える（数百件を AI の文脈に流さない） */
export const LIST_LIMIT = 30;
function capLists<T extends object>(value: T, keys: readonly (keyof T & string)[]): Record<string, unknown> {
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  for (const key of keys) {
    const list = value[key];
    if (Array.isArray(list) && list.length > LIST_LIMIT) {
      out[key] = list.slice(0, LIST_LIMIT);
      out[`${key}Total`] = list.length;
    }
  }
  return out;
}

export async function scan(root: string, ctx: CliContext): Promise<Output> {
  const r = await scanProject(root, ctx.clock);
  if (!r.ok) return failure(r.errors);
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  return {
    ok: true,
    ...capLists(r.value, ['added', 'changed', 'missing', 'restored']),
    sources: countSources(data.value.state),
  };
}

export function next(root: string, args: Args): Output {
  const limit = positiveInt('limit', args.flags.limit);
  if (!limit.ok) return failure(limit.errors);
  const from = positiveInt('from', args.flags.from);
  if (!from.ok) return failure(from.errors);
  if (from.value !== undefined && args.flags.path === undefined) return failure(['--from は --path と一緒に使います']);
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  return fromResult(
    nextSources(root, data.value.config, data.value.state, sourceReader(root), {
      limit: limit.value,
      path: args.flags.path,
      from: from.value,
    }),
  );
}

export async function apply(root: string, ctx: CliContext): Promise<Output> {
  const input = parseJsonWith(applyInputSchema, await ctx.stdin(), '標準入力');
  if (!input.ok) return failure(input.errors);
  return fromResult(await applyAi(root, input.value, ctx.clock));
}

export async function importCommand(root: string, ctx: CliContext): Promise<Output> {
  const r = await importTables(root, ctx.clock);
  return r.ok ? { ok: true, ...capLists(r.value, ['changes']) } : failure(r.errors);
}

export function digest(root: string, ctx: CliContext): Output {
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  return { ok: true, digest: buildDigest(data.value.state, data.value.config, { now: ctx.clock.now() }) };
}

export function recallCommand(root: string, args: Args): Output {
  const limit = positiveInt('limit', args.flags.limit);
  if (!limit.ok) return failure(limit.errors);
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  return fromResult(
    buildRecall(data.value.state, data.value.config, {
      ...(args.flags.query === undefined ? {} : { query: args.flags.query }),
      ...(args.flags.issue === undefined ? {} : { issue: args.flags.issue }),
      ...(args.flags.tag.length ? { tags: args.flags.tag } : {}),
      ...(limit.value === undefined ? {} : { limit: limit.value }),
    }),
  );
}

export function knowledge(root: string, args: Args, ctx: CliContext): Output {
  if (!args.flags.out) return failure(['--out で書き出す先のディレクトリを指定してください']);
  return fromResult(writeKnowledge(root, path.resolve(ctx.cwd, args.flags.out)));
}

/** 画面で続けて決めている途中で割り込まないよう、受信箱の最後の操作から 2 秒静かになってから受け取る */
const PULL_QUIET_MS = 2000;

export async function pull(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const wait = positiveInt('wait', args.flags.wait);
  if (!wait.ok) return failure(wait.errors);
  if (wait.value === undefined) {
    const r = await pullHumanRounds(root, ctx.clock);
    if (!r.ok) return failure(r.errors);
    return r.value ? { ok: true, status: 'new', ...r.value } : { ok: true, status: 'none' };
  }
  const deadline = Date.now() + wait.value * 1000;
  // 待っている間だけ、画面に「AI 待機中」と出す
  markAiWaiting(root, ctx.pid);
  try {
    for (;;) {
      const r = await pullHumanRounds(root, ctx.clock, { quietMs: PULL_QUIET_MS });
      if (!r.ok) return failure(r.errors);
      if (r.value) return { ok: true, status: 'new', ...r.value };
      if (Date.now() >= deadline) return { ok: true, status: 'none' };
      await ctx.sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
    }
  } finally {
    clearAiWaiting(root, ctx.pid);
  }
}

export function check(root: string): Output {
  return fromResult(checkProject(root));
}

export async function status(root: string, ctx: CliContext): Promise<Output> {
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  const { config, state } = data.value;
  const view = buildView(state, config, { mode: 'static', now: ctx.clock.now() });
  const items = liveItems(state);
  const server = await runningServer(root);
  const byPhase = Object.fromEntries(PHASES.map((p) => [p, view.issues.filter((i) => i.phase === p).length]));
  const byTurn = Object.fromEntries(TURNS.map((t) => [t, view.issues.filter((i) => i.turn === t).length]));
  return {
    ok: true,
    root,
    project: config.name,
    sources: view.sources,
    // 人が取り消した返事は、もう読まない
    intakes: {
      total: view.intakes.length,
      unread: view.intakes.filter((t) => !t.read && t.withdrawn === null).length,
    },
    issues: {
      open: view.issues.filter((i) => i.status === 'open').length,
      parked: view.issues.filter((i) => i.status === 'parked').length,
      byPhase,
      byTurn,
    },
    items: {
      total: items.length,
      pending: items.filter((i) => isPending(i.status)).length,
      unassigned: view.unassigned.length,
    },
    answers: {
      total: Object.keys(state.answers).length,
      unexplored: unexploredAnswers(state).length,
    },
    todo: view.todo.length,
    story: state.story ? { at: state.story.at, round: state.story.round } : null,
    rules: {
      active: view.rules.filter((r) => r.status === 'active').length,
      proposed: view.rules.filter((r) => r.status === 'proposed').length,
    },
    facts: {
      active: view.facts.filter((f) => f.state === 'active').length,
      proposed: view.facts.filter((f) => f.state === 'proposed').length,
    },
    inbox: view.inbox.count,
    unreadMessages: state.messages.filter((m) => !m.read).length,
    rounds: { last: state.seq.round, aiSeen: state.cursor.aiSeenRound },
    server: server ? { running: true, url: serverUrl(server), pid: server.pid } : { running: false },
  };
}

export function build(root: string, args: Args, ctx: CliContext): Output {
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  const view = projectView(root, data.value, 'static', ctx.clock.now());
  if (!view.ok) return failure(view.errors);
  const { config } = data.value;
  const html = renderPage(loadTemplate(ctx.publicDir), config.name || 'ronten', { mode: 'static', view: view.value });
  const file = args.flags.out ? path.resolve(ctx.cwd, args.flags.out) : boardFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
  return { ok: true, file };
}

export async function open(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  const { info, reused } = await ensureServer(root, ctx.launcher);
  const url = serverUrl(info);
  const opened = args.flags.noOpen ? false : await ctx.openUrl(url);
  return { ok: true, url, port: info.port, pid: info.pid, reused, opened };
}

export function stop(root: string): Output {
  return { ok: true, stopped: stopServer(root) };
}

export function exportCommand(root: string, args: Args): Output {
  if (!args.flags.party) return failure(['--party で確認先の名前を指定してください']);
  const format = args.flags.format ?? 'md';
  if (format !== 'md' && format !== 'csv') return failure([`--format は md か csv です（"${format}"）`]);
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  const party = partyNormalizer(data.value.config)(args.flags.party);
  if (!party.ok) return failure(party.errors);
  const r = buildExport(data.value.state, data.value.config, party.value, format);
  return { ok: true, format, ...r };
}

/** `facts`：決まりの書き出し（チーム向け）。-o で書けばファイル、省けば text に入れて返す */
export function facts(root: string, args: Args, ctx: CliContext): Output {
  const format = args.flags.format ?? 'md';
  if (!isFactsFormat(format)) return failure([`--format は md・csv・brief のどれかです（"${format}"）`]);
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  const r = buildFactsExport(data.value.state, data.value.config, format, args.flags.all);
  if (!args.flags.out) return { ok: true, format, ...r };
  const file = path.resolve(ctx.cwd, args.flags.out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, r.text);
  return { ok: true, format, count: r.count, file };
}

/** `report`：現状のまとめ（AI が読む版：データの注意と ID つき）。-o で書けばファイル、省けば text に入れて返す */
export function report(root: string, args: Args, ctx: CliContext): Output {
  const data = readProject(root);
  if (!data.ok) return failure(data.errors);
  const text = buildReport(data.value.state, data.value.config, { now: ctx.clock.now(), audience: 'ai' });
  if (!args.flags.out) return { ok: true, text };
  const file = path.resolve(ctx.cwd, args.flags.out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return { ok: true, file };
}
