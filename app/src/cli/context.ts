// CLI が外の世界から受けるもの（main.ts が本物を渡す。テストは差し替える）。
import type { Launcher } from '../server/serverctl';
import type { Clock } from '../shared';

export interface CliContext {
  readonly cwd: string;
  /** 標準入力を最後まで読む */
  readonly stdin: () => Promise<string>;
  readonly clock: Clock;
  /** 画面の雛形（app.html）の置き場 */
  readonly publicDir: string;
  /** `open` が裏で起こすサーバーの起こし方 */
  readonly launcher: Launcher;
  /** ブラウザで開く。開けたか */
  readonly openUrl: (url: string) => Promise<boolean>;
  /** `serve`：サーバーを前で動かす（返ったあとも、待ち受けがプロセスを生かす） */
  readonly serve: (root: string) => Promise<void>;
  readonly sleep: (ms: number) => Promise<unknown>;
  /** このプロセスの pid（`pull --wait` が、待っている印に書く） */
  readonly pid: number;
  /** ホスト型（`host`）が外へ出る口 */
  readonly host: HostEnv;
}

/** 子プロセスの起こし方（引数は配列のまま。シェルに解釈させない）。秘密は stdin で渡す */
export interface ProcessRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdin?: string;
}

export interface ProcessOutcome {
  /** 終了コード。起こせなかったときは 127 */
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** `host dev` が起こすホスト（server/hostDev.ts の startHostDev と同じ形） */
export interface HostDevOptions {
  readonly dir: string;
  readonly port: number;
  readonly publicDir: string;
  readonly users: string;
  readonly auth?: 'basic' | 'access';
  readonly accessTeam?: string;
  readonly accessAud?: string;
  readonly accessJwksFile?: string;
}

export interface HostDevServer {
  readonly url: string;
  close(): Promise<void>;
}

/** ホスト型のコマンドが外へ出る口（HTTP・wrangler・環境変数・手元のホスト）。テストは偽物を渡す */
export interface HostEnv {
  /** `skills/ronten/host/`（worker.js・wrangler.template.jsonc）の置き場 */
  readonly templateDir: string;
  readonly fetch: typeof globalThis.fetch;
  /** wrangler を動かす */
  readonly run: (req: ProcessRequest) => Promise<ProcessOutcome>;
  readonly env: (name: string) => string | undefined;
  readonly startDev: (opts: HostDevOptions) => Promise<HostDevServer>;
  /** `host dev`：動き始めたことを、止まるのを待つ前に出す（1 行の JSON） */
  readonly print: (line: string) => void;
  /** Ctrl-C（SIGINT・SIGTERM）が来たら解決する */
  readonly interrupted: () => Promise<void>;
}

export interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
