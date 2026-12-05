// CLI の振り分け：引数を読んで各コマンドを呼ぶ。出力は JSON 1 つ（失敗は {ok:false, errors} と終了コード 1）。
// process に触らない（文字と終了コードを返すだけ）：テストがそのまま呼べる。
import path from 'node:path';
import { assertNever } from '../shared';
import { findRoot } from '../store/paths';
import { type Args, parseArgs } from './args';
import * as cmd from './commands';
import type { CliContext, CliResult } from './context';
import { type CommandName, HELP, isCommandName } from './help';
import { VERSION } from './version';

const json = (out: cmd.Output): CliResult => ({
  code: out.ok ? 0 : 1,
  stdout: `${JSON.stringify(out, null, 2)}\n`,
  stderr: '',
});

async function dispatch(name: CommandName, root: string, args: Args, ctx: CliContext): Promise<CliResult> {
  switch (name) {
    case 'init':
      return json(cmd.init(root));
    case 'scan':
      return json(await cmd.scan(root, ctx));
    case 'next':
      return json(cmd.next(root, args));
    case 'apply':
      return json(await cmd.apply(root, ctx));
    case 'recall':
      return json(cmd.recallCommand(root, args));
    case 'import':
      return json(await cmd.importCommand(root, ctx));
    case 'digest':
      return json(cmd.digest(root, ctx));
    case 'pull':
      return json(await cmd.pull(root, args, ctx));
    case 'check':
      return json(cmd.check(root));
    case 'status':
      return json(await cmd.status(root, ctx));
    case 'build':
      return json(cmd.build(root, args, ctx));
    case 'open':
      return json(await cmd.open(root, args, ctx));
    case 'stop':
      return json(cmd.stop(root));
    case 'knowledge':
      return json(cmd.knowledge(root, args, ctx));
    case 'export':
      return json(cmd.exportCommand(root, args));
    case 'facts':
      return json(cmd.facts(root, args, ctx));
    case 'report':
      return json(cmd.report(root, args, ctx));
    case 'serve':
      await ctx.serve(root);
      return { code: 0, stdout: '', stderr: '' };
    default:
      return assertNever(name, '未知のコマンド');
  }
}

export async function runCli(argv: readonly string[], ctx: CliContext): Promise<CliResult> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) return json(cmd.failure(parsed.errors));
  const { pos, flags } = parsed.value;
  if (flags.version) return { code: 0, stdout: `${VERSION}\n`, stderr: '' };
  const name = pos[0];
  if (flags.help || name === undefined || name === 'help') return { code: 0, stdout: HELP, stderr: '' };
  if (!isCommandName(name)) return json(cmd.failure([`知らないコマンドです：${name}（--help で一覧）`]));
  if (pos.length > 1) return json(cmd.failure([`余分な引数があります：${pos.slice(1).join(' ')}`]));
  const root = flags.root ? path.resolve(ctx.cwd, flags.root) : findRoot(ctx.cwd);
  try {
    return await dispatch(name, root, { pos: pos.slice(1), flags }, ctx);
  } catch (e) {
    // 想定外の失敗（Fault：書けない・サーバーを起こせない・雛形が無い）。理由を JSON で返す
    return json(cmd.failure([e instanceof Error ? e.message : String(e)]));
  }
}
