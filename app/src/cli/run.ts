// CLI の振り分け：引数を読んで各コマンドを呼ぶ。出力は JSON 1 つ（失敗は {ok:false, errors} と終了コード 1）。
// 想定外の例外（Defect＝ronten の不具合）は「内部エラー」と終了コード 2、スタックは stderr。help・version はプレーンテキスト。
// process に触らない（文字と終了コードを返すだけ）：テストがそのまま呼べる。
import path from 'node:path';
import { assertNever } from '../shared';
import { isFault } from '../store/fault';
import { findRoot } from '../store/paths';
import { type Args, argsFor, readArgv } from './args';
import * as cmd from './commands';
import type { CliContext, CliResult } from './context';
import { type CommandName, HELP, isCommandName, REMOVED_COMMANDS } from './help';
import { host } from './host';
import { VERSION } from './version';

const json = (out: cmd.Output, code = out.ok ? 0 : 1, stderr = ''): CliResult => ({
  code,
  stdout: `${JSON.stringify(out, null, 2)}\n`,
  stderr,
});

async function dispatch(name: CommandName, root: string, args: Args, ctx: CliContext): Promise<CliResult> {
  switch (name) {
    case 'init':
      return json(await cmd.init(root, ctx));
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
      return json(await cmd.show(root, args, ctx));
    case 'find':
      return json(await cmd.find(root, args, ctx));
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
    case 'host': {
      // host dev は動き始めたことを先に出し、止まったら何も出さない
      const out = await host(root, args, ctx);
      return out === undefined ? { code: 0, stdout: '', stderr: '' } : json(out);
    }
    default:
      return assertNever(name, '未知のコマンド');
  }
}

export async function runCli(argv: readonly string[], ctx: CliContext): Promise<CliResult> {
  const raw = readArgv(argv);
  if (!raw.ok) return json(cmd.failure(raw.errors));
  const name = raw.value.pos[0];
  if (raw.value.given.has('version') || name === 'version') return { code: 0, stdout: `${VERSION}\n`, stderr: '' };
  if (raw.value.given.has('help') || name === undefined || name === 'help')
    return { code: 0, stdout: HELP, stderr: '' };
  const removed = REMOVED_COMMANDS[name];
  if (removed !== undefined) return json(cmd.failure([`${name} は 0.2 で無くなりました。${removed}`]));
  if (!isCommandName(name)) return json(cmd.failure([`知らないコマンドです：${name}（--help で一覧）`]));
  const args = argsFor(name, raw.value);
  if (!args.ok) return json(cmd.failure(args.errors));
  const { root } = args.value.flags;
  try {
    return await dispatch(name, root ? path.resolve(ctx.cwd, root) : findRoot(ctx.cwd), args.value, ctx);
  } catch (e) {
    // 想定する失敗（Fault：書けない・排他が取れない・ポート・サーバーを起こせない・雛形が無い）は、理由を JSON で
    if (isFault(e)) return json(cmd.failure([e.message]));
    const message = e instanceof Error ? e.message : String(e);
    return json(
      cmd.failure([`内部エラー：${message}（ronten の不具合です。stderr のスタックを添えて知らせてください）`]),
      2,
      `${e instanceof Error && e.stack ? e.stack : message}\n`,
    );
  }
}
