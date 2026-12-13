// エージェント別の、ホストの MCP への接続の設定の例（host の画面の MCP のシートの「接続の設定」と、キーを作った直後のダイアログ）。
// 設定の例は環境変数（MCP_ENV）を参照する書き方を優先する（キーを設定ファイルに書かずに済む）。キーの値が入るのは、作った直後の 1 回だけ：
//   環境変数のエージェント＝`export` の行だけ。agy＝環境変数が使えないので、コマンドと設定ファイルに直接。渡されないときは `<キー>` の印。
// 書き方は、各エージェントの文書と 2026-12 に調べた版（Claude Code 2.1.337・Codex 0.174.0・pi 1.8.0・opencode 2.4.5・Grok Build 1.0.104・
// agy 1.5.25）による。ronten で実際に接続を確かめたのは omp だけ。

/** 例が参照する環境変数の名前（_KEY・_TOKEN で終わる名前を MCP に渡さないクライアントがあるので避ける） */
export const MCP_ENV = 'RONTEN_MCP_AUTH';
/** キーを書く場所の印（キーを渡さないとき） */
export const KEY_PLACEHOLDER = '<キー>';
const SERVER = 'ronten';

export interface McpAgent {
  readonly id: string;
  /** 選びの名前（短く） */
  readonly label: string;
  readonly name: string;
  /** 環境変数からキーを読める（環境変数に入れる手順を出す） */
  readonly env: boolean;
  /** key：環境変数が使えないエージェントで、直接書くキー（実際のキーか `<キー>`） */
  readonly command?: (url: string, key: string) => string;
  readonly file?: (url: string, key: string) => string;
  readonly where: { readonly user: string; readonly project: string };
  readonly notes: readonly string[];
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const bearerEnv = `Bearer \${${MCP_ENV}}`;
const tomlEnv = (url: string): string =>
  `[mcp_servers.${SERVER}]\nurl = "${url}"\nbearer_token_env_var = "${MCP_ENV}"\n`;

/** 選べるエージェント（並びはこの順） */
export const MCP_AGENTS: readonly McpAgent[] = [
  {
    id: 'omp',
    label: 'omp',
    name: 'oh-my-pi（omp）',
    env: true,
    file: (url) => json({ mcpServers: { [SERVER]: { type: 'http', url, headers: { Authorization: bearerEnv } } } }),
    where: { user: '~/.omp/agent/mcp.json', project: '.omp/mcp.json' },
    notes: [
      'コマンドはありません。設定ファイルに足して、セッションで /mcp reload します。確かめるのは /mcp list・/mcp test ronten です。',
      `環境変数が未設定だと、\${${MCP_ENV}} が文字のまま送られて 401 になります。`,
    ],
  },
  {
    id: 'claude',
    label: 'Claude Code',
    name: 'Claude Code',
    env: true,
    command: (url) => `claude mcp add --transport http ${SERVER} ${url} --header 'Authorization: ${bearerEnv}'`,
    file: (url) => json({ mcpServers: { [SERVER]: { type: 'http', url, headers: { Authorization: bearerEnv } } } }),
    where: {
      user: '--scope user（コマンドに付けます）',
      project: '.mcp.json（--scope project。初回に承認が要ります）',
    },
    notes: [
      'コマンドはシングルクォートで囲みます（シェルに先に展開させないため）。ファイルの例は、プロジェクトの .mcp.json に書くときの形です。',
      '未設定の環境変数は文字のまま送られて、401 になります。',
    ],
  },
  {
    id: 'codex',
    label: 'Codex',
    name: 'Codex',
    env: true,
    command: (url) => `codex mcp add ${SERVER} --url ${url} --bearer-token-env-var ${MCP_ENV}`,
    file: tomlEnv,
    where: { user: '~/.codex/config.toml', project: '.codex/config.toml（trusted のプロジェクトだけ）' },
    notes: ['環境変数は、codex を起動するシェルで設定します。設定には値でなく、環境変数の名前を書きます。'],
  },
  {
    id: 'pi',
    label: 'pi',
    name: 'pi',
    env: true,
    command: (url) => `pi mcp add ${SERVER} --url ${url} --bearer-token-env-var ${MCP_ENV}`,
    file: (url) => json({ mcpServers: { [SERVER]: { url, headers: { Authorization: bearerEnv } } } }),
    where: { user: '~/.pi/agent/mcp.json', project: '.pi/mcp.json（-l。信頼したプロジェクトだけ）' },
    notes: [
      '既定では、ツールは直接は見えません（スクリプトから呼びます）。直接見せるときは、コマンドに --exposure direct を付けます。',
      '設定を変えたら、セッションで /reload します。環境変数が未設定だと、接続に失敗します。',
    ],
  },
  {
    id: 'opencode',
    label: 'opencode',
    name: 'opencode',
    env: true,
    command: (url) => `opencode mcp add ${SERVER} --url ${url} --header 'Authorization=Bearer {env:${MCP_ENV}}'`,
    file: (url) =>
      json({
        mcp: {
          servers: {
            [SERVER]: { type: 'remote', url, headers: { Authorization: `Bearer {env:${MCP_ENV}}` }, oauth: false },
          },
        },
      }),
    where: { user: '~/.config/opencode/opencode.json（--global）', project: 'opencode.json' },
    notes: [
      `この版（v2）の書き方です（古い版は mcp.<名前> の下）。環境変数は {env:${MCP_ENV}} で参照します（$${MCP_ENV} は展開されません）。`,
      '起動して、/mcps で状態を確かめます。',
    ],
  },
  {
    id: 'grok',
    label: 'grok',
    name: 'grok（Grok Build）',
    env: true,
    command: (url) => `grok mcp add --transport http ${SERVER} ${url} --header 'Authorization: ${bearerEnv}'`,
    file: tomlEnv,
    where: {
      user: '~/.grok/config.toml',
      project: './.grok/config.toml（--scope project。信頼していないフォルダでは起動しません）',
    },
    notes: ['ツールの名前には、サーバー名が先に付きます（例：ronten__ronten_digest）。'],
  },
  {
    id: 'agy',
    label: 'agy',
    name: 'agy（Google Antigravity CLI）',
    env: false,
    command: (url, key) => `agy mcp add --type http -H "Authorization: Bearer ${key}" ${SERVER} ${url}`,
    file: (url, key) =>
      json({ mcpServers: { [SERVER]: { serverUrl: url, headers: { Authorization: `Bearer ${key}` } } } }),
    where: { user: '~/.gemini/config/mcp_config.json', project: '<workspace>/.agents/mcp_config.json' },
    notes: [
      `環境変数が使えません（\${${MCP_ENV}} が文字のまま送られる報告があります）。キーを直接書くので、プロジェクトの設定ファイルには書かず、書いたファイルをコミット・共有しません。`,
      'コマンドに書いたキーは、シェルの履歴に残ります。残したくないときは、設定ファイルに書きます。初回に、ツールの許可の確認が出ます。',
    ],
  },
];

export const DEFAULT_AGENT = 'claude';

export interface SetupBlock {
  readonly title: string;
  readonly text: string;
  /** ブロックの下の 1 行の説明 */
  readonly hint?: string;
}

/**
 * 選んだエージェントの手順（環境変数に入れる → 追加のコマンド → 設定ファイルの例）。URL はこのホストの /mcp。
 * `key` は作った直後の 1 回だけ渡す（省くと `<キー>` の印）
 */
export function setupBlocks(agent: McpAgent, url: string, key?: string): SetupBlock[] {
  const k = key ?? KEY_PLACEHOLDER;
  const blocks: SetupBlock[] = [];
  if (agent.env)
    blocks.push({
      title: 'キーを環境変数に入れる',
      text: `export ${MCP_ENV}='${k}'`,
      hint: `${key === undefined ? `「${KEY_PLACEHOLDER}」を作ったキーに置き換えて、` : ''}エージェントを起動するシェルで実行します。この行はシェルの履歴に残ります。残したくないときは read -rs ${MCP_ENV} && export ${MCP_ENV} と打ち、キーを貼り付けます。`,
    });
  const direct =
    agent.env || key !== undefined
      ? undefined
      : `「${KEY_PLACEHOLDER}」を、作ったキーに置き換えます（キーは作ったときに 1 回だけ表示します）。`;
  if (agent.command) blocks.push({ title: '追加のコマンド', text: agent.command(url, k), hint: direct });
  if (agent.file) blocks.push({ title: '設定ファイルの例', text: agent.file(url, k), hint: direct });
  return blocks;
}
