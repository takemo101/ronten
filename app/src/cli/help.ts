// コマンドの名前と使い方（--help）。
const COMMAND_NAMES = [
  'init',
  'scan',
  'next',
  'apply',
  'pull',
  'digest',
  'show',
  'find',
  'report',
  'status',
  'check',
  'build',
  'open',
  'stop',
  'serve',
  'host',
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];

const names: readonly string[] = COMMAND_NAMES;
export const isCommandName = (s: string): s is CommandName => names.includes(s);

/** 0.2 で無くしたコマンドと、代わりの道（知らないコマンドと分けて案内する） */
export const REMOVED_COMMANDS: Readonly<Record<string, string>> = {
  import: '表は next で読み、apply の ingest で取り込んでください',
  recall: 'digest と show <ID> で引いてください',
  knowledge: 'report（--audience team）で案件のまとめを書き出してください',
  facts: 'report（--audience team）で要件の一覧を書き出してください',
  export: 'report --audience client で客先に出す版を書き出してください',
};

export const HELP = `ronten — 客先とのやり取り（QA表・Backlog・Slack・メール）をスレッドに集め、決定を読み取り、論点の結論から要件定義書にまとめる

使い方: node ronten.js <command> [--root DIR] [オプション]
  --root を省くと、今のディレクトリから親へ .ronten/ を探し、無ければ今のディレクトリ。
  出力は JSON 1 つ（help・version だけはプレーンテキスト）。失敗は {"ok": false, "errors": [...]} と終了コード 1。
  ronten の不具合（内部エラー）は終了コード 2（スタックは stderr）。そのコマンドで使わないオプションはエラー。

コマンド:
  init                                 .ronten/config.json の雛形と、空の状態（人の名簿に「私」だけ）を作る（あれば止まる）
  scan                                 資料を一覧にし、新しい・変わった・消えた資料を見つける。取り込んだ原文の根拠を今の版に合わせる
  next [--limit N] [--path P [--from L]]
                                       次に読む資料（行番号つき。変わった資料は差分）と、人の名簿・論点の一覧
  apply                                標準入力の {"ops": [...], "message"?: "..."} を検査して書く（1 つでも失敗したら何も書かない）
  pull [--wait SEC]                    画面で決めたこと（受信箱）を受け取り、digest にして返す。--wait は届くまで待つ（画面に「AI 待機中」）
  digest                               AI 向けの要約（Markdown）：人からの問い・AI の番・論点とスレッド・人の名簿・資料
  show <ID>                            論点（I-…）・スレッド（S-…）・人（P-…）・決定（D-…）・資料（A-…）の中身を全部（Markdown）。
                                       画面のサーバーが動いていれば、画面で開く URL（url）も
  find <語…> [--limit N] [--deleted]   言葉で探す：発言・問い・AI の解説・下書き・メモ・論点・スレッド・決定・資料（本文まで）。
                                       空白で区切った語をすべて含むもの（全角・半角と大文字・小文字はそろえる）を、
                                       ID・場所（論点・スレッド）・発言者・日時・当たった所の前後・画面で開く URL で（既定 20 件）。
                                       --deleted は削除したもの（ゴミ箱）・取り下げた決定の案・まとめて閉じた論点も
  report [--audience team|client|ai] [-o FILE]
                                       案件のまとめ（要件定義書の Markdown）。既定は ai（データの注意と ID つき）、
                                       team は社内向け、client は客先に出す版（客先と合意した決定だけ）
  status                               件数（論点・スレッド・決定・あなたの確認待ち・受信箱）と、動いているサーバー
  check                                整合の検査（参照の実在・ID と採番・要件の番号の重複・根拠の資料・往復の記録）
  build [-o FILE]                      見るだけの単体 HTML（既定 .ronten/board.html）
  open [ID|画面] [--no-open]           画面のサーバーを裏で起動し、ブラウザで開いて URL を返す。ID（I-・S-・M-・D-・A-・P-）か
                                       画面の名前（home・issues・board・unsorted・materials・report・map・people）でその場所を開く
  stop                                 サーバーを止める
  serve                                サーバーを前で動かす（open が使う）
  host init [--name WORKER] [--force]  ホスト型（Cloudflare Workers）のデプロイの材料を .ronten/host/ に作る。
                                       --force は worker.js・public/ を新しい版にする（wrangler.jsonc は残す）
  host deploy [--auth basic|access] [--access-team TEAM] [--access-aud AUD] [--users-file FILE] [--dry-run]
                                       npx --yes wrangler でデプロイする。ホストに入れる人（RONTEN_USERS）は --users-file か
                                       環境変数 RONTEN_USERS（basic は 1 行に「名前:パスワード」、access はメールアドレスか token:<ID>）
  host dev [--port N]                  ホストを手元で動かす（.ronten/host-dev/。127.0.0.1 だけ。環境変数 RONTEN_USERS。Ctrl-C で止まる）
  host publish [--url URL] [--auth basic|access]
                                       ホストの人の op を取り込んでから、手元の状態・設定・資料の本文をホストに写す
  host pull [--url URL] [--auth basic|access]
                                       ホストで受けた op を取り込む：人の op は受信箱へ（だれの op かつき）、ホストの MCP の AI の op は
                                       手元の AI の往復に（キーの名前つき）。通らない op は skipped
  host status [--url URL] [--auth basic|access]
                                       ホストの写しの時刻・版・まだ取り込んでいない op の数
  host key add --name NAME [--scope read|write] [--days N | --expires ISO] --out FILE [--force] | host key list | host key delete <ID>
                                       MCP の API キー（read＝読むだけ（既定）・write＝AI の op も書ける）。秘密は --out のファイル（600）にだけ書く。
                                       期限は --days（今から 1〜3650 日）か --expires（未来の時刻）。省くと無期限。list は期限（expiresAt）と状態（active・expired）つき
                                       ホストの認証は環境変数：basic は RONTEN_HOST_USER・RONTEN_HOST_PASSWORD、
                                       access は RONTEN_HOST_ACCESS_CLIENT_ID・RONTEN_HOST_ACCESS_CLIENT_SECRET。
                                       接続先は .ronten/host.json（deploy か --url で書く）
  version                              版（-v と同じ）
  help                                 この説明（-h と同じ）
`;
