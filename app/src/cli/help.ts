// コマンドの名前と使い方（--help）。
export const COMMAND_NAMES = [
  'init',
  'scan',
  'next',
  'apply',
  'import',
  'digest',
  'recall',
  'pull',
  'check',
  'status',
  'build',
  'open',
  'stop',
  'serve',
  'export',
  'knowledge',
  'facts',
  'report',
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];

const names: readonly string[] = COMMAND_NAMES;
export const isCommandName = (s: string): s is CommandName => names.includes(s);

export const HELP = `ronten — 資料と相手との質疑から論点を洗い出し、深掘りして結論まで出し、ナレッジにする

使い方: node ronten.js <command> [--root DIR] [オプション]
  --root を省くと、今のディレクトリから親へ .ronten/ を探し、無ければ今のディレクトリ。
  出力は JSON 1 つ。失敗は {"ok": false, "errors": [...]} と終了コード 1。

コマンド:
  init                                 .ronten/config.json の雛形を作る（あれば止まる）
  scan                                 資料を一覧にし、新しい・変わった・消えた資料を見つける。根拠を今の版に合わせる
  next [--limit N] [--path P [--from L]]
                                       次に読むもの（行番号つき）：未読の取り込みが先、次に資料（変わった資料は差分）
                                       --path intake:T-0001 で取り込みも読める
  apply                                標準入力の {"ops": [...], "message"?: "..."} を検査して書く
                                       作った回答・決まりの候補に近い有効な決まりがあれば near に並べる
  import                               設定の tables から確認事項と回答を取り込む
  digest                               AI 向けの要約（Markdown）：あらすじ・AI の番・手当てが要る論点・タグ
  recall [--query Q] [--tag T]... [--issue I] [--limit N]
                                       近い論点とその結論・近い決まりを引く（ナレッジの検索）
  pull [--wait SEC]                    画面で決めたこと（受信箱）を受け取り、digest にして返す。--wait は届くまで待つ（画面に「AI 待機中」）
  check                                整合の検査（参照の実在・ID・根拠の資料・派生元・前提・関連・相手に出す文・決まり・食い違い）
  status                               件数（段階ごと・だれの番・深掘りしていない回答）と、動いているサーバー
  build [-o FILE]                      見るだけの単体 HTML（既定 .ronten/board.html）
  open [--no-open]                     画面のサーバーを裏で起動し、URL を返す
  stop                                 サーバーを止める
  serve                                サーバーを前で動かす（open が使う）
  export --party NAME [--format md|csv]
                                       相手に出す下書き（承認済みの質問の案と、OK 済みの相手に出す文）
  knowledge --out DIR                  確定した結論を、1 論点 1 ファイルの Markdown に書き出す
  facts [--format md|csv|brief] [--all] [-o FILE]
                                       決まりの書き出し（チーム向け）：既定は有効な決まり、--all で置き換え済みも
                                       md は要件の一覧の表、csv は同じ列（BOM つき）、brief はエージェント向けの要約
  report [-o FILE]                     現状のまとめ（チーム向け・1 つの Markdown）：決まったこと・決まっていないこと・見直し中

  -h, --help                           この説明
  -v, --version                        版
`;
