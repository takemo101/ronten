// 各コマンド。結果は JSON にする値（失敗は {ok: false, errors}）。process には触らない（context から受ける）。
import fs from 'node:fs';
import path from 'node:path';
import { loadTemplate } from '../server/html';
import { ensureServer, runningServer, serverOrigin, serverUrl, stopServer } from '../server/serverctl';
import {
  applyInputSchema,
  buildDigest,
  buildReport,
  buildView,
  countSources,
  DATA_NOTICE,
  FIND_LIMIT,
  findRecords,
  hashOf,
  idTarget,
  LINK_PAGES,
  linker,
  parsePlace,
  type Result,
  renderPage,
  showRecord,
  statusCounts,
  unopenable,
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
  type ProjectData,
  projectView,
  pullHumanRounds,
  readProject,
  scanProject,
} from '../store/project';
import type { Args } from './args';
import type { CliContext } from './context';

export type Output = { readonly ok: boolean } & Record<string, unknown>;

export const failure = (errors: readonly string[]): Output => ({ ok: false, errors });
const fromResult = <T extends object>(r: Result<T, string>): Output =>
  r.ok ? { ok: true, ...r.value } : failure(r.errors);

export async function init(root: string, ctx: CliContext): Promise<Output> {
  return fromResult(await initProject(root, ctx.clock.now()));
}

/** 長い一覧は先頭だけを出し、総数を添える（数百件を AI の文脈に流さない） */
const LIST_LIMIT = 30;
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
  const { limit, path: only, from } = args.flags;
  if (from !== undefined && only === undefined) return failure(['--from は --path と一緒に使います']);
  const data = readProject(root, ctx.clock.now());
  if (!data.ok) return failure(data.errors);
  return fromResult(
    nextSources(root, data.value.config, data.value.state, sourceReader(root), { limit, path: only, from }),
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

/** 画面の view（開けるかを確かめる・URL を作るため） */
const viewFor = (root: string, { state, config }: ProjectData, now: string) =>
  buildView(state, config, { mode: 'static', now, materials: materialReader(root) });

/** ID → 画面の URL（合言葉なし）。画面のサーバーが動いていなければ undefined（つながらない URL を渡さない） */
async function pageLinker(root: string, data: ProjectData, now: string) {
  const server = await runningServer(root);
  return server && linker(viewFor(root, data, now), serverOrigin(server));
}

/** `show <ID>`：論点・スレッド・人・決定・資料の 1 件を、AI が読む Markdown で */
export async function show(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const id = args.pos[0];
  if (id === undefined) return failure(['show には ID を書いてください（例：show S-001）']);
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const text = showRecord(data.value.state, data.value.config, id, now, materialReader(root));
  if (!text.ok) return failure(text.errors);
  const url = (await pageLinker(root, data.value, now))?.(id);
  return { ok: true, ...(url === undefined ? {} : { url }), text: text.value };
}

/** `find <語…>`：言葉で探す（状態と資料の本文。元の資料のファイルは next で読む）。先頭にデータの注意 */
export async function find(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const link = await pageLinker(root, data.value, now);
  const found = findRecords(data.value.state, args.pos.join(' '), {
    materials: materialReader(root),
    timezone: data.value.config.timezone,
    limit: args.flags.limit ?? FIND_LIMIT,
    deleted: args.flags.deleted,
    ...(link ? { link } : {}),
  });
  return found.ok ? { ok: true, notice: DATA_NOTICE, ...found.value } : failure(found.errors);
}

/** 画面で続けて決めている途中で割り込まないよう、受信箱の最後の操作から 2 秒静かになってから受け取る */
const PULL_QUIET_MS = 2000;

export async function pull(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const { wait } = args.flags;
  if (wait === undefined) {
    const r = await pullHumanRounds(root, ctx.clock);
    if (!r.ok) return failure(r.errors);
    return r.value ? { ok: true, status: 'new', ...r.value } : { ok: true, status: 'none' };
  }
  const deadline = Date.now() + wait * 1000;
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
  const { state } = data.value;
  const view = viewFor(root, data.value, now);
  const server = await runningServer(root);
  return {
    ok: true,
    root,
    ...statusCounts(state, view),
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

/** `open [ID|画面]`：画面を開く。場所を書けば、確かめてからそこを開く（無い・削除したものは開かずにエラー） */
export async function open(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const now = ctx.clock.now();
  const data = readProject(root, now);
  if (!data.ok) return failure(data.errors);
  const place = args.pos[0];
  if (place !== undefined) {
    const link = parsePlace(place);
    if (!link)
      return failure([
        `「${place}」は開けません。ID（I-…・S-…・M-…・D-…・A-…・P-…）か画面の名前（${LINK_PAGES.join('・')}）を書いてください`,
      ]);
    if (link.kind === 'id') {
      const view = viewFor(root, data.value, now);
      if (idTarget(view, link.id) === null) return failure([unopenable(view, link.id)]);
    }
  }
  const { info, reused } = await ensureServer(root, ctx.launcher);
  const url = serverUrl(info, place === undefined ? '' : hashOf(place));
  const opened = args.flags.noOpen ? false : await ctx.openUrl(url);
  return { ok: true, url, port: info.port, pid: info.pid, reused, opened };
}

export function stop(root: string): Output {
  return { ok: true, stopped: stopServer(root) };
}

/** `report`：案件のまとめ（要件定義書の Markdown）。既定は AI が読む版。-o で書けばファイル、省けば text に入れて返す */
export function report(root: string, args: Args, ctx: CliContext): Output {
  const audience = args.flags.audience ?? 'ai';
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
