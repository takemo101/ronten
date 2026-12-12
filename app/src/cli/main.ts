// ronten の入口（esbuild で依存ごと 1 ファイル `skills/ronten/ronten.js` にする）。
// ここだけが実際のプロセス（標準入出力・環境変数・時計・ブラウザ・サーバーの子プロセス）に触る。
import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { publicDirFrom } from '../server/html';
import { runServer, systemClock } from '../server/serve';
import { Fault } from '../store/fault';
import type { CliContext } from './context';
import { runCli } from './run';

/** 雛形の場所：ronten.js の横の public/（RONTEN_PUBLIC_DIR で差し替えられる） */
const publicDir = publicDirFrom(path.join(__dirname, 'public'));

function openUrl(url: string): Promise<boolean> {
  const [command, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['cmd', '/c', 'start', '', url]
        : ['xdg-open', url];
  const { promise, resolve } = Promise.withResolvers<boolean>();
  cp.spawn(command ?? 'open', args, { detached: true, stdio: 'ignore' })
    .on('spawn', () => resolve(true))
    .on('error', () => resolve(false))
    .unref();
  return promise;
}

/** 標準入力を最後まで読む（バイトで集めてから 1 度だけ UTF-8 にする） */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new Fault('標準入力で渡してください（ヒアドキュメントかリダイレクトで）');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const ctx: CliContext = {
    cwd: process.cwd(),
    stdin: readStdin,
    clock: systemClock,
    publicDir,
    // サーバーは、このファイル（ronten.js）を `serve` で別のプロセスとして起こす
    launcher: { command: process.execPath, args: [fs.realpathSync(process.argv[1] ?? __filename)] },
    openUrl,
    serve: async (root) => {
      await runServer({ root, publicDir });
    },
    sleep,
    pid: process.pid,
  };
  const result = await runCli(process.argv.slice(2), ctx);
  // 読む側が先に閉じた（`| head` など）ときは、黙って終わる
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EPIPE') throw e;
    });
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.code;
}

void main();
