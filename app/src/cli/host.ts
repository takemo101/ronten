// `host` のコマンド群（ホスト型：Cloudflare Workers に写しを置き、チームの人の op を手元に取り込む。手元が正本）。
// ここは振り分けだけ：init・deploy・dev はデプロイの材料と wrangler・手元のホスト（hostDeploy）、
// publish・pull・status はホストの /api/host/*（hostSync）、key は API キー（hostKeys）。
// 秘密（パスワード・トークン・API キー）は出力に出さない（API キーは --out のファイルにだけ書く）。
import { assertNever, invariant } from '../shared';
import type { Args } from './args';
import type { Output } from './commands';
import type { CliContext } from './context';
import { deploy, dev, init } from './hostDeploy';
import { key } from './hostKeys';
import { publish, pull, status } from './hostSync';

/** `host <サブコマンド>`。dev は止まるまで返らない（動き始めたことは ctx.host.print で出す。返す値は無い） */
export async function host(root: string, args: Args, ctx: CliContext): Promise<Output | undefined> {
  const command = args.host;
  invariant(command !== undefined, 'host のサブコマンドは argsFor が確かめる');
  switch (command.sub) {
    case 'init':
      return init(root, args, ctx);
    case 'deploy':
      return deploy(root, args, ctx);
    case 'dev':
      return dev(root, args, ctx);
    case 'publish':
      return publish(root, args, ctx);
    case 'pull':
      return pull(root, args, ctx);
    case 'status':
      return status(root, args, ctx);
    case 'key':
      return key(root, command, args, ctx);
    default:
      return assertNever(command, 'host の未知のサブコマンド');
  }
}
