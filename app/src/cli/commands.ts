// 各コマンド。結果は JSON にする値（失敗は {ok: false, errors}）。process には触らない（context から受ける）。
import fs from 'node:fs';
import path from 'node:path';
import { loadTemplate, renderPage } from '../server/html';
import { ensureServer, runningServer, serverUrl, stopServer } from '../server/serverctl';
import {
  applyInputSchema,
  buildDigest,
  buildReport,
  buildView,
  countSources,
  type ReportAudience,
  type Result,
  showRecord,
} from '../shared';
import { sourceReader } from '../store/evidence';
import { clearAiWaiting, markAiWaiting } from '../store/live';
import { materialReader } from '../store/materials';
import { nextSources } from '../store/next';
import { parseJsonWith } from '../store/parse';
import { boardFile } from '../store/paths';
import {
  applyAi,
  checkProject,
  initProject,
  projectView,
  pullHumanRounds,
  readProject,
  scanProject,
} from '../store/project';
import { type Args, positiveInt } from './args';
import type { CliContext } from './context';

export type Output = { readonly ok: boolean } & Record<string, unknown>;

export const failure = (errors: readonly string[]): Output => ({ ok: false, errors });
const fromResult = <T extends object>(r: Result<T, string>): Output =>
  r.ok ? { ok: true, ...r.value } : failure(r.errors);

export function init(root: string, ctx: CliContext): Output {
  return fromResult(initProject(root, ctx.clock.now()));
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
  const data = readProject(root, ctx.clock.now());
  if (!data.ok) return failure(data.errors);
  return {
    ok: true,
    ...capLists(r.value, ['added', 'changed', 'missing', 'restored']),
    sources: countSources(data.value.state),
  };
}

export function next(root: string, args: Args, ctx: CliContext): Output {
  const limit = positiveInt('limit', args.flags.limit);
  if (!limit.ok) return failure(limit.errors);
  const from = positiveInt('from', args.flags.from);
  if (!from.ok) return failure(from.errors);
  if (from.value !== undefined && args.flags.path === undefined) return failure(['--from は --path と一緒に使います']);
  const data = readProject(root, ctx.clock.now());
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

export function digest(root: string, ctx: CliContext): Output {
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  return {
    ok: true,
    digest: buildDigest(data.value.state, data.value.config, { now, materials: materialReader(root) }),
  };
}

/** `show <ID>`：論点・スレッド・人・決定・資料の 1 件を、AI が読む Markdown で */
export function show(root: string, args: Args, ctx: CliContext): Output {
  const id = args.pos[0];
  if (id === undefined) return failure(['show には ID を書いてください（例：show S-001）']);
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const text = showRecord(data.value.state, data.value.config, id, now, materialReader(root));
  return text.ok ? { ok: true, text: text.value } : failure(text.errors);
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

export function check(root: string, ctx: CliContext): Output {
  return fromResult(checkProject(root, ctx.clock.now()));
}

export async function status(root: string, ctx: CliContext): Promise<Output> {
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const { config, state } = data.value;
  const view = buildView(state, config, { mode: 'static', now, materials: materialReader(root) });
  const server = await runningServer(root);
  return {
    ok: true,
    root,
    project: config.name,
    sources: view.sources,
    people: { total: view.people.length, unknownSpeakers: view.unknownSpeakers.length },
    issues: {
      open: view.issues.length,
      approved: view.issues.filter((i) => i.conclusion?.state === 'approved' && !i.conclusion.review).length,
      proposed: view.issues.filter((i) => i.conclusion?.state === 'proposed').length,
      review: view.issues.filter((i) => i.conclusion?.review === true).length,
      none: view.issues.filter((i) => i.conclusion === null || i.conclusion.state === 'rejected').length,
    },
    threads: {
      total: view.threads.length,
      unclassified: view.threads.filter((t) => t.issue === null).length,
      waiting: view.threads.filter((t) => t.state === 'waiting').length,
      late: view.threads.filter((t) => t.late).length,
      unread: view.threads.filter((t) => t.unread).length,
    },
    decisions: {
      active: view.decisions.filter((d) => d.state === 'active').length,
      proposed: view.decisions.filter((d) => d.state === 'proposed').length,
    },
    materials: {
      total: view.materials.filter((m) => !m.hidden).length,
      edited: view.materials.filter((m) => !m.hidden && m.edited).length,
    },
    todo: view.todo.length,
    asks: view.asks.filter((m) => m.kind === 'ask' && !m.answered && !m.hidden).length,
    brief: view.brief ? { at: view.brief.at, round: view.brief.round, behind: view.brief.behind } : null,
    inbox: view.inbox.count,
    rounds: { last: state.seq.round, aiSeen: state.cursor.aiSeenRound },
    server: server ? { running: true, url: serverUrl(server), pid: server.pid } : { running: false },
  };
}

export function build(root: string, args: Args, ctx: CliContext): Output {
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const view = projectView(root, data.value, 'static', now);
  if (!view.ok) return failure(view.errors);
  const { config } = data.value;
  // 単体 HTML はサーバーが無いので、資料の本文を起動データに入れる（本文のファイルが無い資料は入れない）
  const read = materialReader(root);
  const materialTexts: Record<string, string> = {};
  for (const m of view.value.materials) {
    const body = read(m.id);
    if (body !== null) materialTexts[m.id] = body.text;
  }
  const html = renderPage(loadTemplate(ctx.publicDir), config.name || 'ronten', {
    mode: 'static',
    view: view.value,
    materialTexts,
  });
  const file = args.flags.out ? path.resolve(ctx.cwd, args.flags.out) : boardFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
  return { ok: true, file };
}

export async function open(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const data = readProject(root, ctx.clock.now());
  if (!data.ok) return failure(data.errors);
  const { info, reused } = await ensureServer(root, ctx.launcher);
  const url = serverUrl(info);
  const opened = args.flags.noOpen ? false : await ctx.openUrl(url);
  return { ok: true, url, port: info.port, pid: info.pid, reused, opened };
}

export function stop(root: string): Output {
  return { ok: true, stopped: stopServer(root) };
}

const AUDIENCES: readonly ReportAudience[] = ['team', 'client', 'ai'];
const isAudience = (s: string): s is ReportAudience => (AUDIENCES as readonly string[]).includes(s);

/** `report`：案件のまとめ（要件定義書の Markdown）。既定は AI が読む版。-o で書けばファイル、省けば text に入れて返す */
export function report(root: string, args: Args, ctx: CliContext): Output {
  const audience = args.flags.audience ?? 'ai';
  if (!isAudience(audience)) return failure([`--audience は team・client・ai のどれかです（"${audience}"）`]);
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const text = buildReport(data.value.state, data.value.config, { now, audience });
  if (!args.flags.out) return { ok: true, audience, text };
  const file = path.resolve(ctx.cwd, args.flags.out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return { ok: true, audience, file };
}
