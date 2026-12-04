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
}

export interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
