// 画面から動かすエージェントごとの違い：起こし方・確認を求めてくるモード・自分の書く場所・ronten の道具の見分け方。
// 許可の挙動は、エージェントごとに実測してから足す（SPEC §6。claude は、同じ作者の voice-control の実測とアダプターのコードから）。
// 起こすのは利用者がこの PC に入れたものだけ（取りに行かない・ログインは各エージェントのものを使う）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentId } from '../../shared';
import type { ToolCall } from './permission';
import { type Bridge, piBridge } from './pi';

/** MCP のサーバーの名前（道具は ronten_…） */
export const MCP_NAME = 'ronten';

export interface AgentProfile {
  readonly id: AgentId;
  readonly label: string;
  readonly provider: string;
  /** 起こすコマンド（PATH と、よくある置き場から探す）と引数 */
  readonly command: string;
  readonly args: readonly string[];
  /** ACP を話さないもの：起動のたびに足す引数・環境と、訳し役 */
  readonly bridge?: (before: string | null, mcp: { readonly url: string; readonly token: string }) => Bridge;
  /** command が別に入れるアダプターのとき：その入れ方と、包む本体（本体の場所を env で渡す） */
  readonly adapter?: { readonly install: string; readonly cli: string; readonly env: string };
  /** ログインの切れたときに打つもの */
  readonly login: string;
  readonly env?: Readonly<Record<string, string>>;
  /** session/new・resume に足す `_meta` */
  readonly meta?: Readonly<Record<string, unknown>>;
  /** 書く前に聞いてくるモード（決められなければ動かさない）。null は、モードが無い */
  readonly mode: string | null;
  /** 書く・案件の外を読む前に、必ず聞いてくるか。聞いてこないものは、OS の制限（sandbox.ts）があるときだけ動かす */
  readonly asks: boolean;
  /** OS の制限の中でも、確認を出さずにすることがあるもの（選ぶときに見せる） */
  readonly silent?: string;
  /** 自分の書く場所（ホームから。会話・認証・キャッシュ） */
  readonly stateDirs: readonly string[];
  /** 自分の書くファイル（ホームから。同じ頭の一時ファイルも） */
  readonly stateFiles?: readonly string[];
  /** 自分の書く絶対の場所の頭 */
  readonly statePrefixes?: readonly string[];
  /** この呼び出しが ronten の MCP の道具か（エージェントが組んだ欄で見分ける。題の文字だけでは決めない） */
  readonly isRonten: (call: ToolCall) => boolean;
}

const never = (): boolean => false;
// omp が MCP の道具を使うコマンドの形。後ろに書けるのは、シェルが展開も区切りもしない語（文字・数字と `_./:=+-`）・'…'・`@-`（標準入力）だけ
const OMP_ARGS = String.raw`(?: +(?:[\p{L}\p{N}_./:=+-]+|@-(?=\s|$)|'[^']*'))*`;
// 後ろの `2>&1`（出力をまとめるだけ）と `|| true`（何もしない）は、付いていてもよい
const OMP_CALL = String.raw`mcp__ronten_[a-z]+${OMP_ARGS}(?: +2>&1)?(?: *\|\| *true)?`;
/** ronten の道具か、区切りの線を出す echo を、`;` で並べたもの */
const OMP_CALLS = new RegExp(`^${OMP_CALL}(?: *; *(?:${OMP_CALL}|echo${OMP_ARGS}))*\\s*$`, 'u');
/** 道具 1 つに、<<'区切り'（中を展開しない）で入力を渡すもの。`cat <<'区切り' | 道具` の形も */
const OMP_HEREDOC = new RegExp(
  String.raw`^(?:${OMP_CALL} *<< *'(?<to>\w+)'|cat *<< *'(?<from>\w+)' *\| *${OMP_CALL}) *\n(?<body>[\s\S]*)\n(?<end>\w+)\s*$`,
  'u',
);

/** ronten の道具だけを使うコマンドか。`@`（ファイルを読んで渡す）・`"…"`・ほかのコマンドのあるものは、人に聞く */
export function isOmpRontenCommand(command: unknown): boolean {
  if (typeof command !== 'string') return false;
  if (OMP_CALLS.test(command)) return true;
  const { to, from, body = '', end } = OMP_HEREDOC.exec(command)?.groups ?? {};
  const tag = to ?? from;
  // 入力は、初めの区切りの行で終わる（その後ろがあれば、別のコマンド）
  return tag !== undefined && end === tag && !body.split('\n').includes(tag);
}
const at = (o: unknown, key: string): unknown =>
  typeof o === 'object' && o !== null && key in o ? (o as Record<string, unknown>)[key] : undefined;

export const AGENT_PROFILES: readonly AgentProfile[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    provider: 'Anthropic',
    command: 'claude-agent-acp',
    args: [],
    adapter: {
      install: 'npm install -g @agentclientprotocol/claude-agent-acp',
      cli: 'claude',
      env: 'CLAUDE_CODE_EXECUTABLE',
    },
    login: 'claude auth login',
    // 初めのモードは auto（聞かずに書く）
    mode: 'default',
    asks: true,
    stateDirs: ['.claude', '.config/claude', '.cache/claude', 'Library/Caches/claude-cli-nodejs'],
    stateFiles: ['.claude.json'],
    statePrefixes: ['/private/tmp/claude-'],
    isRonten: (c) => at(at(at(c.meta, 'claudeCode'), 'mcpServer'), 'name') === MCP_NAME,
  },
  {
    id: 'codex',
    label: 'Codex',
    provider: 'OpenAI',
    command: 'codex-acp',
    args: [],
    adapter: { install: 'npm install -g @agentclientprotocol/codex-acp', cli: 'codex', env: 'CODEX_PATH' },
    login: 'codex login',
    // read-only だけが、書く・実行する前に聞いてくる
    mode: 'read-only',
    asks: true,
    stateDirs: ['.codex'],
    isRonten: (c) => at(c.meta, 'is_mcp_tool_call') === true && at(c.input, 'server') === MCP_NAME,
  },
  {
    id: 'agy',
    label: 'agy',
    provider: 'Google',
    command: 'agy',
    args: ['acp'],
    login: 'agy login',
    mode: 'default',
    // 書く・実行する前は聞いてくるが、Web の検索と、利用者の設定によっては案件の外を読むのは、聞かずにする
    asks: false,
    silent: 'Web の検索と、案件の外のファイルを読むこと',
    stateDirs: ['.gemini'],
    isRonten: (c) => c.name === 'call_mcp_tool' && at(c.input, 'ServerName') === MCP_NAME,
  },
  {
    id: 'omp',
    label: 'omp',
    provider: 'omp で選んだモデルの提供元',
    command: 'omp',
    args: ['acp'],
    login: 'omp（起動して /login）',
    mode: 'default',
    // コマンドは聞いてくるが、ファイルは聞かずに書く
    asks: false,
    stateDirs: ['.omp', 'Library/Application Support/Tern', 'Library/Caches/omp', '.cache'],
    // MCP の道具を、コマンドの形（`mcp__ronten_apply …`）で使う
    isRonten: (c) => isOmpRontenCommand(at(c.input, 'command')),
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    provider: 'OpenCode で選んだモデルの提供元',
    command: 'opencode',
    args: ['acp'],
    login: 'opencode auth login',
    // 何も渡さないと、聞かずに書く・実行する。ronten の道具だけは聞かない
    env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { '*': 'ask', [`${MCP_NAME}_*`]: 'allow' } }) },
    mode: 'build',
    asks: true,
    stateDirs: ['.local/share/opencode', '.local/state/opencode', '.cache/opencode', '.config/opencode', '.opencode'],
    isRonten: never,
  },
  {
    id: 'pi',
    label: 'pi',
    provider: 'pi で選んだモデルの提供元',
    command: 'pi',
    // --no-approve：案件のフォルダの .pi（拡張・設定）を読ませない
    args: ['--mode', 'rpc', '--no-approve'],
    // 確認は、こちらの拡張が出す（読み込めなければ動かさない）。ronten の道具は、拡張が自分の足したものと分かるので聞いてこない
    bridge: piBridge,
    login: 'pi（起動して /login）',
    mode: null,
    asks: true,
    stateDirs: ['.pi', '.cache'],
    isRonten: never,
  },
  {
    id: 'grok',
    label: 'Grok',
    provider: 'xAI',
    command: 'grok',
    // --no-leader：常駐のプロセスにつなぐと、フォルダと OS の制限が効かない
    args: ['agent', '--no-leader', 'stdio'],
    login: 'grok login',
    // モードが無く、利用者の設定（いつも許可）が効いてしまうので、聞いてもらう
    meta: { yoloMode: false },
    mode: null,
    asks: true,
    silent: 'Web の検索',
    stateDirs: ['.grok'],
    isRonten: (c) =>
      at(c.input, 'variant') === 'UseTool' && String(at(c.input, 'tool_name')).startsWith(`${MCP_NAME}__`),
  },
];

/** よくある置き場（サーバーを起こしたシェルの PATH に無いことがある） */
function commonDirs(home: string): string[] {
  const nvm = path.join(home, '.nvm/versions/node');
  const versions = fs.existsSync(nvm)
    ? fs.readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    : [];
  return [
    ...['.local/bin', '.bun/bin', '.npm-global/bin', '.volta/bin', '.cargo/bin', '.deno/bin'].map((d) =>
      path.join(home, d),
    ),
    // 同じ作者の voice-control が入れたアダプター
    ...['claude', 'codex'].map((a) => path.join(home, '.voice-control/adapters', a, 'node_modules/.bin')),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    ...versions.map((v) => path.join(nvm, v, 'bin')),
  ];
}

/** 探す場所（PATH → よくある置き場。重ならない） */
export const searchDirs = (env = process.env, home = os.homedir()): string[] => [
  ...new Set([...(env.PATH ?? '').split(path.delimiter), ...commonDirs(home)].filter((d) => d !== '')),
];

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    // 無い・動かせない：次の置き場を見る
    return false;
  }
}

export const findCommand = (name: string, dirs: readonly string[]): string | undefined =>
  dirs.map((d) => path.join(d, name)).find(isExecutable);

/** 起こせるなら実行ファイル、起こせないなら理由 */
export type Located =
  | { readonly ok: true; readonly file: string; readonly env: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly why: string; readonly install: string | null };

/** この PC に入っているか（ファイルを見るだけ）。sandbox は、OS の制限をかけられるか */
export function locateAgent(p: AgentProfile, dirs: readonly string[], sandbox: boolean): Located {
  if (!p.asks && !sandbox)
    return {
      ok: false,
      why: '確認を求めずに書く・外を読むことがあるので、OS の制限をかけられる macOS だけで使えます',
      install: null,
    };
  const cli = p.adapter ? findCommand(p.adapter.cli, dirs) : undefined;
  if (p.adapter && cli === undefined) return { ok: false, why: `${p.adapter.cli} が入っていません`, install: null };
  const file = findCommand(p.command, dirs);
  if (file === undefined)
    return p.adapter
      ? { ok: false, why: '画面から動かすためのアダプターが要ります', install: p.adapter.install }
      : { ok: false, why: `${p.command} が入っていません`, install: null };
  return {
    ok: true,
    file,
    env: { PATH: dirs.join(path.delimiter), ...(p.adapter && cli ? { [p.adapter.env]: cli } : {}), ...p.env },
  };
}
