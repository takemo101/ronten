// エージェントにかける OS の制限（macOS の Seatbelt。sandbox-exec）：案件のファイルは読むだけで、書けるのは
// エージェント自身の置き場と一時フォルダだけ。`.ronten/` にも書けない（ronten の操作は、サーバーの MCP を通るものだけ）。
// 許可の確認（permission.ts）は、エージェントが聞いてきたときだけ働く。これは、申告に頼らないもう 1 つの壁。
// 画面の合言葉（server.json）と鍵の置き場は読めない：合言葉があると、人だけの操作（確定など）を画面のふりで送れてしまう。
import os from 'node:os';
import path from 'node:path';
import { agentFile, serverFile } from '../../store/paths';
import type { AgentProfile } from './profiles';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export const canSandbox = process.platform === 'darwin';

const quoted = (p: string): string => `"${p.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const startsWith = (p: string): string => `(regex #"^${p.replace(/[\\.+*?()[\]{}|^$]/g, '\\$&')}")`;

export function sandboxRules(p: AgentProfile, root: string, home = os.homedir()): string {
  const inHome = (rel: string): string => path.join(home, rel);
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(deny file-read* ${[
      ...['.ssh', '.aws', '.gnupg'].map((d) => `(subpath ${quoted(inHome(d))})`),
      ...[serverFile(root), agentFile(root)].map((f) => `(literal ${quoted(f)})`),
    ].join(' ')})`,
    `(allow file-write* ${[
      ...p.stateDirs.map((d) => `(subpath ${quoted(inHome(d))})`),
      ...(p.stateFiles ?? []).map((f) => startsWith(inHome(f))),
      ...(p.statePrefixes ?? []).map(startsWith),
      '(subpath "/private/var/folders")',
      ...['/dev/null', '/dev/tty', '/dev/dtracehelper', '/dev/ptmx'].map((f) => `(literal "${f}")`),
      '(regex #"^/dev/ttys[0-9]+$")',
    ].join(' ')})`,
    '(allow pseudo-tty)',
  ].join('\n');
}

/** 制限つきの起こし方。root は実パス */
export const sandboxed = (argv: readonly string[], p: AgentProfile, root: string): string[] => [
  SANDBOX_EXEC,
  '-p',
  sandboxRules(p, root),
  ...argv,
];
