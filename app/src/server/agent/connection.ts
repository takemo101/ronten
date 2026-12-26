// ACP（Agent Client Protocol）の接続：エージェントを子プロセスとして起こし、標準入出力の JSON-RPC 2.0（1 行 1 つ）で話す。
// ACP を話さない相手は、訳し役（Dialect）を通す。シェルは使わない。相手が終わったら、待っている要求はすべて AcpClosed で終わる。子孫も一緒に止める（プロセスのまとまりごと）。
import cp from 'node:child_process';
import type { Dialect, Translated } from './pi';

export interface AcpLaunch {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** ACP を話さない相手の訳し役 */
  readonly dialect?: Dialect;
}

export interface AcpHandlers {
  /** 相手からの要求。知らないもの（undefined）は、JSON-RPC の「使えない」で返す */
  readonly onRequest: (method: string, params: unknown) => Promise<unknown>;
  readonly onNotify: (method: string, params: unknown) => void;
}

/** 接続が閉じた（起こせない・相手が終わった）。文は相手の標準エラーの終わり */
export class AcpClosed extends Error {}
/** 相手がエラーを返した */
export class AcpRemote extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface AcpConnection {
  /** 要求を送って応答を待つ。timeoutMs を省くと、いつまでも待つ（人の確認をはさむ session/prompt） */
  request(method: string, params: unknown, timeoutMs?: number): Promise<unknown>;
  notify(method: string, params: unknown): void;
  readonly alive: boolean;
  close(): void;
}

type Json = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 終わるときに残さない（サーバーが止まると、エージェントは自分では終わらないことがある） */
const live = new Set<number>();
function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (e) {
    // もう終わっている
    if (!(e instanceof Error && 'code' in e && (e.code === 'ESRCH' || e.code === 'EPERM'))) throw e;
  }
}
process.on('exit', () => {
  for (const pid of live) killGroup(pid, 'SIGKILL');
});

const KILL_AFTER_MS = 1500;
const STDERR_KEEP = 2000;

export function connectAcp(launch: AcpLaunch, handlers: AcpHandlers): AcpConnection {
  const [command = '', ...args] = launch.argv;
  const { CLAUDECODE: _, ...parent } = process.env; // Claude Code の中から起こしたサーバーでも、入れ子とみなされないように
  const child = cp.spawn(command, args, {
    cwd: launch.cwd,
    env: { ...parent, ...launch.env, PWD: launch.cwd },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  });
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 0;
  let closed: AcpClosed | null = null;
  let stderr = '';

  const finish = (why: string): void => {
    if (closed) return;
    closed = new AcpClosed(why);
    if (child.pid !== undefined) live.delete(child.pid);
    for (const w of waiting.values()) w.reject(closed);
    waiting.clear();
  };
  const { dialect } = launch;
  const write = (record: Json): void => {
    if (!closed && child.stdin.writable) child.stdin.write(`${JSON.stringify(record)}\n`);
  };
  const deliver = (t: Translated): void => {
    t.toAgent?.forEach(write);
    t.toClient?.forEach(receive);
  };
  const send = (message: Json): void => {
    if (dialect) deliver(dialect.outgoing(message));
    else write({ jsonrpc: '2.0', ...message });
  };
  const answer = async (id: unknown, method: string, params: unknown): Promise<void> => {
    const result = await handlers.onRequest(method, params);
    send(
      result === undefined ? { id, error: { code: -32601, message: `method not found: ${method}` } } : { id, result },
    );
  };
  const readLine = (line: string): void => {
    let m: unknown;
    try {
      m = JSON.parse(line);
    } catch {
      // JSON でない行（起動の知らせ・ログ）は読み飛ばす
      return;
    }
    if (!isObject(m)) return;
    if (dialect) deliver(dialect.incoming(m));
    else receive(m);
  };
  const receive = (m: Json): void => {
    if (typeof m.method === 'string') {
      if (m.id === undefined) handlers.onNotify(m.method, m.params);
      else void answer(m.id, m.method, m.params);
      return;
    }
    const wait = typeof m.id === 'number' ? waiting.get(m.id) : undefined;
    if (wait === undefined) return;
    waiting.delete(m.id as number);
    if (isObject(m.error)) {
      const { code, message, data } = m.error;
      const more = isObject(data) && typeof data.message === 'string' ? `（${data.message}）` : '';
      wait.reject(new AcpRemote(typeof code === 'number' ? code : 0, `${String(message ?? 'エラー')}${more}`));
    } else wait.resolve(m.result);
  };

  if (child.pid !== undefined) live.add(child.pid);
  child.on('error', (e) => finish(`起動できません（${e.message}）`));
  child.on('close', (code) => finish(`終了しました（${code ?? '止められた'}）${stderr ? `：${stderr.trim()}` : ''}`));
  // 相手が先に終わったときの EPIPE は、close で分かる
  child.stdin.on('error', (e) => finish(e.message));
  child.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-STDERR_KEEP);
  });
  // 行を分けるのは LF だけ（node の readline は、JSON の文字の中にそのまま入る U+2028・U+2029 でも分けてしまう）
  let rest = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    lines.forEach(readLine);
  });

  return {
    request(method, params, timeoutMs) {
      if (closed) return Promise.reject(closed);
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      send({ id, method, params });
      if (timeoutMs === undefined) return promise;
      const timer = setTimeout(() => {
        if (waiting.delete(id)) reject(new AcpClosed(`${method} に ${Math.round(timeoutMs / 1000)} 秒応えません`));
      }, timeoutMs);
      return promise.finally(() => clearTimeout(timer));
    },
    notify: (method, params) => send({ method, params }),
    get alive() {
      return closed === null;
    },
    close() {
      const { pid } = child;
      finish('閉じました');
      if (pid === undefined || child.exitCode !== null) return;
      killGroup(pid, 'SIGTERM');
      setTimeout(() => killGroup(pid, 'SIGKILL'), KILL_AFTER_MS).unref();
    },
  };
}
