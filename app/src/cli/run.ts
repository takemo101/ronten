// CLI の振り分け：引数を読んで各コマンドを呼ぶ。出力は JSON 1 つ（失敗は {ok:false, errors} と終了コード 1）。
// process に触らない（文字と終了コードを返すだけ）：テストがそのまま呼べる。
import path from 'node:path';
import { assertNever } from '../shared';
import { findRoot } from '../store/paths';
import { type Args, parseArgs } from './args';
import * as cmd from './commands';
import type { CliContext, CliResult } from './context';
import { type CommandName, HELP, isCommandName, REMOVED_COMMANDS } from './help';
import { VERSION } from './version';

const json = (out: cmd.Output): CliResult => ({
  code: out.ok ? 0 : 1,
  stdout: `${JSON.stringify(out, null, 2)}\n`,
  stderr: '',
});

async function dispatch(name: CommandName, root: string, args: Args, ctx: CliContext): Promise<CliResult> {
  switch (name) {
    case 'init':
      return json(cmd.init(root, ctx));
    case 'scan':
      return json(await cmd.scan(root, ctx));
    case 'next':
      return json(cmd.next(root, args, ctx));
    case 'apply':
      return json(await cmd.apply(root, ctx));
    case 'pull':
      return json(await cmd.pull(root, args, ctx));
    case 'digest':
      return json(cmd.digest(root, ctx));
    case 'show':
      return json(cmd.show(root, args, ctx));
    case 'report':
      return json(cmd.report(root, args, ctx));
    case 'status':
      return json(await cmd.status(root, ctx));
    case 'check':
      return json(cmd.check(root, ctx));
    case 'build':
      return json(cmd.build(root, args, ctx));
    case 'open':
      return json(await cmd.open(root, args, ctx));
    case 'stop':
      return json(cmd.stop(root));
    case 'serve':
      await ctx.serve(root);
      return { code: 0, stdout: '', stderr: '' };
    default:
      return assertNever(name, '未知のコマンド');
  }
}

/** 位置の引数を 1 つ取るコマンド（`show <ID>`） */
const TAKES_ONE: ReadonlySet<CommandName> = new Set(['show']);

export async function runCli(argv: readonly string[], ctx: CliContext): Promise<CliResult> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) return json(cmd.failure(parsed.errors));
  const { pos, flags } = parsed.value;
  const name = pos[0];
  if (flags.version || name === 'version') return { code: 0, stdout: `${VERSION}\n`, stderr: '' };
  if (flags.help || name === undefined || name === 'help') return { code: 0, stdout: HELP, stderr: '' };
  const removed = REMOVED_COMMANDS[name];
  if (removed !== undefined) return json(cmd.failure([`${name} は 0.2 で無くなりました。${removed}`]));
  if (!isCommandName(name)) return json(cmd.failure([`知らないコマンドです：${name}（--help で一覧）`]));
  const extra = pos.slice(TAKES_ONE.has(name) ? 2 : 1);
  if (extra.length) return json(cmd.failure([`余分な引数があります：${extra.join(' ')}`]));
  const root = flags.root ? path.resolve(ctx.cwd, flags.root) : findRoot(ctx.cwd);
  try {
    return await dispatch(name, root, { pos: pos.slice(1), flags }, ctx);
  } catch (e) {
    // 想定外の失敗（Fault：書けない・サーバーを起こせない・雛形が無い）。理由を JSON で返す
    return json(cmd.failure([e instanceof Error ? e.message : String(e)]));
  }
}
