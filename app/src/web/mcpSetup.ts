// エージェント別の、ホストの MCP への接続の設定の例（host の画面の「エージェントにつなぐ」）。
// 例にキーの値は入れない：環境変数（MCP_ENV）を参照する書き方を優先し、環境変数が使えないもの（agy・Claude Desktop）は `<キー>` の印のまま。
// 環境変数の名前は _KEY・_TOKEN・_SECRET で終わらない（Cursor の版によっては、その名前を MCP に渡さない。2026-12 の不具合の報告）。
// 書き方は、各エージェントの文書と 2026-12 に調べた版による。ronten で実際に確かめたのは omp だけ（checked）。

/** 例が参照する環境変数の名前 */
export const MCP_ENV = 'RONTEN_MCP_AUTH';
/** 環境変数が使えないエージェントの例で、キーを書く場所の印 */
export const KEY_PLACEHOLDER = '<キー>';
const SERVER = 'ronten';
/** Claude Desktop の中継（mcp-remote）に、ヘッダーを渡す環境変数 */
const RELAY_ENV = 'AUTH_HEADER';

export interface McpAgent {
  readonly id: string;
  /** 選びの名前（短く） */
  readonly label: string;
  readonly name: string;
  /** 環境変数からキーを読める（環境変数に入れる手順を出す） */
  readonly env: boolean;
  readonly command?: (url: string) => string;
  readonly file?: (url: string) => string;
  readonly where: { readonly user: string; readonly project: string | null };
  readonly notes: readonly string[];
  /** ronten で実際に確かめたか、と、その範囲（未確認なら書き方の出どころ） */
  readonly checked: { readonly verified: boolean; readonly text: string };
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const bearerEnv = `Bearer \${${MCP_ENV}}`;
const tomlEnv = (url: string): string =>
  `[mcp_servers.${SERVER}]\nurl = "${url}"\nbearer_token_env_var = "${MCP_ENV}"\n`;
const unverified = (source: string): McpAgent['checked'] => ({
  verified: false,
  text: `ronten では未確認です（書き方は ${source}）。`,
});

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
    checked: {
      verified: true,
      text: `ronten で確かめました：omp の HTTP の MCP（セッションでのマウント）で、ツールの一覧と呼び出し。設定ファイルの \${${MCP_ENV}} の展開は未確認です。`,
    },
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
    checked: unverified('Claude Code 2.1.337 で調べたもの'),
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
    checked: unverified('Codex 0.174.0 で調べたもの'),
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
    checked: unverified('pi 1.8.0 で調べたもの'),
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
    checked: unverified('opencode 2.4.5 で調べたもの'),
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
    checked: unverified('Grok Build 1.0.104 で調べたもの'),
  },
  {
    id: 'agy',
    label: 'agy',
    name: 'agy（Google Antigravity CLI）',
    env: false,
    command: (url) => `agy mcp add --type http -H "Authorization: Bearer ${KEY_PLACEHOLDER}" ${SERVER} ${url}`,
    file: (url) =>
      json({ mcpServers: { [SERVER]: { serverUrl: url, headers: { Authorization: `Bearer ${KEY_PLACEHOLDER}` } } } }),
    where: { user: '~/.gemini/config/mcp_config.json', project: '<workspace>/.agents/mcp_config.json' },
    notes: [
      `環境変数が使えません（\${${MCP_ENV}} が文字のまま送られる報告があります）。キーを直接書くので、プロジェクトの設定ファイルには書かず、書いたファイルをコミット・共有しません。`,
      'コマンドに書いたキーは、シェルの履歴に残ります。残したくないときは、設定ファイルに書きます。初回に、ツールの許可の確認が出ます。',
    ],
    checked: unverified('agy 1.5.25 で調べたもの'),
  },
  {
    id: 'cursor',
    label: 'Cursor',
    name: 'Cursor',
    env: true,
    file: (url) => json({ mcpServers: { [SERVER]: { url, headers: { Authorization: `Bearer \${env:${MCP_ENV}}` } } } }),
    where: { user: '~/.cursor/mcp.json', project: '.cursor/mcp.json' },
    notes: [
      'Cursor は、起動したときの環境変数を読みます。環境変数を入れたシェルから起動します（例：cursor .）。',
      '名前が _KEY・_TOKEN・_SECRET で終わる環境変数は、MCP に渡らない版があります（そのため、この名前にしています）。',
    ],
    checked: unverified('Cursor の文書と、2026-12 の不具合の報告によるもの'),
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    name: 'Claude Desktop',
    env: false,
    file: (url) =>
      json({
        mcpServers: {
          [SERVER]: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', `Authorization:\${${RELAY_ENV}}`],
            env: { [RELAY_ENV]: `Bearer ${KEY_PLACEHOLDER}` },
          },
        },
      }),
    where: {
      user: '~/Library/Application Support/Claude/claude_desktop_config.json（Windows は %APPDATA%\\Claude\\claude_desktop_config.json）',
      project: null,
    },
    notes: [
      '設定の画面のコネクタは、ヘッダーを書けないので、そのままではつなげません（このホストは API キーだけで入り、OAuth は受けません）。',
      '中継に、第三者の npm のパッケージ mcp-remote を使います（npx が取り寄せて動かします。Node.js が要ります）。この中継は未確認です。',
      `キーを直接書くので、このファイルを共有しません。Authorization: と \${${RELAY_ENV}} の間に空白を入れません。`,
    ],
    checked: unverified('mcp-remote の説明によるもの'),
  },
];

export const DEFAULT_AGENT = 'claude';

export interface SetupBlock {
  readonly title: string;
  readonly text: string;
  /** ブロックの下の 1 行の説明 */
  readonly hint?: string;
}

/** 選んだエージェントの手順（環境変数に入れる → 追加のコマンド → 設定ファイルの例）。URL はこのホストの /mcp */
export function setupBlocks(agent: McpAgent, url: string): SetupBlock[] {
  const blocks: SetupBlock[] = [];
  if (agent.env)
    blocks.push({
      title: 'キーを環境変数に入れる',
      text: `read -rs ${MCP_ENV} && export ${MCP_ENV}`,
      hint: '実行したら、作ったキーを貼り付けて Enter（画面に出ず、シェルの履歴にも残りません）。エージェントを起動するシェルで実行します。',
    });
  const placeholder = agent.env
    ? undefined
    : `「${KEY_PLACEHOLDER}」を、作ったキーに置き換えます（キーは作ったときに 1 回だけ表示しました）。`;
  if (agent.command) blocks.push({ title: '追加のコマンド', text: agent.command(url), hint: placeholder });
  if (agent.file) blocks.push({ title: '設定ファイルの例', text: agent.file(url), hint: placeholder });
  return blocks;
}
