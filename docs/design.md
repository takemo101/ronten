# ronten の契約（データ・操作・CLI・HTTP）

技術の契約の正本（要件は [SPEC.md](../SPEC.md)、理由は [decisions.md](decisions.md)）。形の定義そのものは `app/src/shared/model/`（zod。`vocab`・`config`・`state`・`ops`・`view` に分け、`model/index.ts` から出す）と `app/src/shared/ids.ts` で、ここはその意味と使い方。形を変えるときは、この文書と `model/` の該当のファイルを同じ変更で直す。

0.2 で形を作り直した（[判断 24](decisions.md#24-作り直す--経路ごとのスレッドと決定から要件定義書を組む)）。芯は **人 → 論点 → スレッド（経路・相手・出どころ）→ メッセージ（だれの発言か）→ 決定（だれと合意したか）→ 論点の結論 → 案件のまとめ（要件定義書）**。

## 構成

| 場所 | 中身 | 依存してよい先 |
|---|---|---|
| `app/src/shared/` | ドメイン（形・op の適用・導くもの・点検・view・digest・show・find・要件定義書・根拠の照合の純粋な部分）と、ホスト型のユースケース（`shared/host/`：写しを置く・人の op を写しに適用して列に積む・ID の付け替え・認証の照合・API キー・MCP のツール。ポートは `HostStore`）。DOM も node も使わない | なし |
| `app/src/store/` | `.ronten/` の読み書き（排他・書き込みの束（[コミット](#書き込みコミット)）・往復の記録・資料の本文のファイル）、前の版からの移行（`store/migrate/`）、元の資料の描画（テキスト・Excel・Word・PowerPoint・draw.io・PDF）、scan・next、元の資料のファイルとの照合、ホストの op の取り込みと `.ronten/host.json`（`store/host.ts`） | shared |
| `app/src/host/` | ホスト型の HTTP（Hono のアプリ `createHostApp`）と、Cloudflare のアダプタ（Worker の入口・Durable Object・その保存・Access の公開鍵の取得）。`node:*` を使わない（ビルドして `skills/ronten/host/worker.js`）。[ホスト型](#ホスト型cloudflare-workers) | shared |
| `app/src/server/` | 画面のサーバー（Hono、127.0.0.1 と合言葉）と、ホストを手元の Node で動かすもの（`hostDev.ts`。ファイルに置く `HostStore`） | shared・store・host |
| `app/src/cli/` | コマンド（入口は `main.ts`。ビルドして `skills/ronten/ronten.js`）。`host` のコマンド群は `cli/host.ts`（ホストへの HTTP は `cli/hostClient.ts`） | shared・store・server |
| `app/src/web/` | 画面（React・Zustand・Tailwind。ビルドして `skills/ronten/public/app.html`） | shared（型と純粋な関数だけ） |

利用者に要るのは Node.js 22 以上だけ。CLI は依存ごと 1 ファイル、画面の本体は 1 つの HTML（`skills/ronten/public/app.html`）にして `skills/ronten/` に同梱する。重い部品（Mermaid・KaTeX とそのフォント）だけは別ファイル（chunk）にして `skills/ronten/public/assets/` に置き、図・数式があるときだけ読む（[Markdown の描き方](#markdown-の描き方)）。ホスト型のデプロイの材料（`worker.js`・`wrangler.template.jsonc`）は `skills/ronten/host/` に出す（`app/scripts/build-host.ts`。画面は `public/` を使う）。実行時に外へ通信しない（chunk も 127.0.0.1 のサーバーが配る）。例外はホスト型を使うときだけ（[SPEC の N1](../SPEC.md#4-非機能要件)）。

## 置き場（対象プロジェクト）

| パス | 中身 |
|---|---|
| `.ronten/config.json` | 案件の設定（`configSchema`）。`timezone` が無ければ、読んだ環境のタイムゾーンを入れて parse する（`publish` はその値をホストに送る。欄を足す前の写しは、ホストの UTC） |
| `.ronten/state.json` | いまの状態（`stateSchema`。`version: 18`） |
| `.ronten/materials/<ID>.md` | 資料の本文（[資料](#資料markdown-にした写し)）。1 資料 1 ファイル。頭の front matter は store が書く |
| `.ronten/rounds/000001.json` | 往復の記録（`RoundRecord`）。追記だけ |
| `.ronten/snap/<sha256>.txt` | 読み終えた版の本文（描いた行）。変わった資料の差分を出すため |
| `.ronten/server.json` | 画面のサーバーが動いている間だけ（pid・port・token） |
| `.ronten/port` | 前回のサーバーのポート。次も同じポートを先に試す（画面の出どころが変わらず、ブラウザに覚えた知らせの設定・通知の許可・外観が続く） |
| `.ronten/lock` | 書き込みの排他（中身は `<pid> <印>`。印は取るたびの乱数で、離すときは自分の印の排他だけを消す。捨てられた排他（pid が生きていない・空のまま 5 秒）の取り直しは、`lock.reclaim.tmp` を排他的に作れた 1 人だけが、もう一度確かめてから消す） |
| `.ronten/commit.json` | 書き込みの途中だけ：`{renames: [{from, to}]}`（rename する組。パスは `.ronten/` からの相対）（[書き込み](#書き込みコミット)）。残っていれば、次に排他を取ったときに続きを終える |
| `.ronten/ai-waiting` | エージェントが `pull --wait` で待っている間だけ（pid） |
| `.ronten/agent.json` | 画面から動かすエージェントの選びと、続きから始めるための会話の番号（`{agent, session, model, effort}`。model・effort は選んだモデルと考える深さで、無ければエージェントの設定のまま。権限 600。この PC だけのもの）（[画面から動かすエージェント](#画面から動かすエージェントacp)） |
| `.ronten/host.json` | ホスト型の接続先：`{url, auth: "basic"｜"access", pulled}`（`pulled` は取り込み済みの op の番号）。秘密は置かない。`host deploy`・`--url` で書く（URL が変われば `pulled` は 0 から） |
| `.ronten/host/` | ホスト型のデプロイの材料（`host init`）：`wrangler.jsonc`（Worker の名前・`vars`）・`worker.js`・`public/`（画面の写し）・`.gitignore`（`.wrangler/`・`node_modules/`・`worker.js`・`public/`） |
| `.ronten/host-dev/` | 手元で試すホスト（`host dev`）の写し・op の列・API キーのハッシュ（`host.json`。権限 600） |
| `.ronten/.gitignore` | `server.json`・`lock`・`snap/`・`port`・`ai-waiting`・`commit.json`・`agent.json`・`*.tmp`・`host-dev/`（`.ronten/` を作るときに、無ければ書く） |

### 状態の版と移行

`state.json` は、読むときに `upgradeState`（`store/migrate/index.ts`。入口はこの 1 か所）で今の版（18）にしてから parse する。前の版 2〜17 は、版ごとの表 `UPGRADES` で 1 版ずつ上げる。移行は変更理由で分けて置く（移行どうしで共有する JSON の読み方は `store/migrate/json.ts`）：

| 置き場 | 版 | 中身 |
|---|---|---|
| `store/migrate/legacy.ts` | 2 → 9 | 0.1 の間の移行（実物の例は `state-v2.json`〜`state-v8.json`） |
| `store/migrate/to02.ts` | 9 → 10 | [0.1 からの移行](#01-からの移行版-9--10)（`state-v9.json`） |
| `store/migrate/current.ts` | 10 → 11 | 論点に `links: []`（`state-v10.json`） |
| 〃 | 11 → 12 | メッセージの種類に人のメモ（`memo`）が増えただけで、形を変えない（`state-v11.json`） |
| 〃 | 12 → 13 | `seq.material: 0`・`materials: {}`・メッセージに `material: null`（`state-v12.json`） |
| 〃 | 13 → 14 | 資料に `kind: copy`・`basis: {messages: [], decisions: [], materials: []}`・`attached: []`（`state-v13.json`） |
| 〃 | 14 → 15 | 受信箱の 1 件に任意の `by`（ホストで受けた op のだれ）が増えただけで、形を変えない（前の受信箱はすべて手元の op。`state-v14.json`） |
| 〃 | 15 → 16 | メッセージに `about: null`（問いの対象の発言）・`draft: null`（送った発言のもとの下書き）。受信箱の `ask_ai`・`say` の op の `message`・`draft` は、読むときに既定の `null` で埋まる（`state-v15.json`） |
| 〃 | 16 → 17 | 「隠す」を[削除（ゴミ箱）](#削除ゴミ箱)にした：論点・スレッドに `deleted: null`。メッセージ・資料の `hidden`・`reason` を `deleted`（`hidden: true` なら `{at, by, reason}`。`at` は受信箱の隠す op の時刻、無ければメッセージは `created`・資料は `updated`。`reason` があるもの（AI の取り下げ）は `by: ai`、ほかは `human`）にする。受信箱の op の古い名前は今の名前にする（`hide_message`→`delete_message`・`unhide_message`→`restore_message`・`hide_material`→`delete_material`・`unhide_material`→`restore_material`。`renamedOp`）（`state-v16.json`） |
| 〃 | 17 → 18 | AI との会話のクリアの区切り `aiCleared: {}`（会話の鍵 → クリアしたときのメッセージの採番）を足す。ほかは変えない（`state-v17.json`） |

実物の例は `app/test/fixtures/`。版 1・移行の無い過去の版は、読まずに作り直しを促す（`.ronten/state.json` と `rounds/` を消して作り直す）。**今の版より新しい版**（新しい ronten が書いた状態）は、読まずに「state.json は新しい ronten で書かれています（状態の版 N。この ronten は版 17 まで）。この ronten を新しくしてください」のエラーにする（消せとは言わない。消すと新しい ronten で作ったものを失う）。往復の記録の op は、その時の版の形のまま残るので、`pastOpSchema`（`op` の名前だけ見る）で読む（画面と digest が使うのは往復の `changes` だけ）。ホストの op の列に前の版の名前で残った op（`hide_message`・`withdraw_message` など）は、`host pull` で読むときに今の名前にする（`renamedOp`。`withdraw_message`→`delete_message`・`withdraw_material`→`delete_material`）。

設定の前の版の欄（`parties`・`internalParty`・`staleDays`・`tables`・`factKinds`）は、読むときに捨てる（人は状態の名簿に、区分は決まった 4 つに）。

## 用語と ID

ID は採番（`ids.ts`。6 種類：人 `P-`・論点 `I-`・スレッド `S-`・メッセージ `M-`・決定 `D-`・資料 `A-`）と境界の zod の parse だけで作る。採番したら再利用しない（まとめても番号は残す）。

| 用語 | 形 | ID | 意味 |
|---|---|---|---|
| 元の資料 | `sources[path]`（`SourceEntry`） | パス | 読む対象のファイル。`material`（読んで取り込む）か `settled`（決まったことの根拠。`next` で先に読む） |
| 資料 | `Material` | `A-001` | 元の資料・人からもらった資料を AI が Markdown にしたもの（写し・AI がまとめた資料）。[資料](#資料markdown-にした写し) |
| 人 | `Person` | `P-001` | 名前・所属（`org`）・役割（`role`）・立場（`side`：`me`＝あなた／`us`＝社内／`client`＝客先）・決裁者（`decider`）・別名（`aliases`。取り込みで発言者を引く）。`me` は 1 人（初めに `P-001`「私」） |
| 論点 | `Issue` | `I-001` | 決めることのまとまり。題・章（`chapter`。要件定義書の章。`null` は「その他」）・結論（`conclusion`）・関連（`links`）・削除の印（`deleted`。[削除（ゴミ箱）](#削除ゴミ箱)）。`closed` はほかの論点にまとめた（`mergedInto`） |
| 関連 | `Link`（`Issue.links`） | | この論点から別の論点（`to`）への関わり。種類（`type`：`relates` 関連／`premise` 前提＝`to` が先に決まっている必要がある／`supersedes` 置き換え＝この論点が `to` の決め方を置き換える）・なぜ（`note`）・付けた時刻（`at`）。付けるのは AI（`link`）、外すのは AI（`unlink`。理由つき）と人（`unlink`） |
| スレッド | `Thread` | `S-001` | 1 つの経路の 1 つの話題。`key`（出どころの中の印。取り込みはこれで探す）・経路（`channel`）・`label`（`LIB-12`・`No.14`）・`about`（題）・`with`（だれとのやり取りか）・`url`・`path`（出どころが資料ならそのパス）・`settled`（決着の印）・`reviewedAt`（AI が読んだ時刻）・`deleted`（削除の印）。`issue: null` は未分類。人が画面で足したスレッドの `key` は `manual:<ID>` |
| 経路 | `Channel` | | `qa`（QA表）・`backlog`・`slack`・`mail`（メール）・`meeting`（会議）・`chat`（チャット）・`doc`（資料）・`other`（その他） |
| メッセージ | `Message` | `M-0001` | スレッドの中の 1 件（`thread: null` は論点か案件の全体についての AI との問いと答えと、論点のメモ）。`kind`：`said`（実際の発言。合意の根拠）・`note`（AI の解説・答え）・`draft`（相手に送る文の下書き）・`ask`（人から AI への問い）・`memo`（人の覚え書き。スレッドか論点に残す。AI は読むが、問いではなく、従わない・書かない。書き出しには入れない）。発言者 `by`（名簿の人。名簿に無ければ `null` で、`name` に取り込んだ名前）・`at`（発言の日時。分からなければ `null`）・`key`（出どころの中の印）・`evidence`（資料と照合した位置）・`replyTo`（答えた問い）・`about`（人が「この発言について AI に聞く」で聞いた問いの、対象の発言。同じスレッドの `said`）・`draft`（人が送る文の下書きを「送った」にして足した発言の、もとの下書き）・`author`（入れたのが AI か人か）・`deleted`（削除の印）・`created`（ronten に入った時刻） |
| 決定 | `Decision` | `D-0001` | スレッドの発言から決まったこと。論点・スレッド・根拠の発言（`message`）とその中の文（`quote`。照合した）・文（要件の 1 行）・区分（`kind`）・合意した人（`agreed`。1 人以上）・状態（`status`）・要件の番号（`number`）・置き換える古い決定（`replaces`）・`by`（AI の案か、人が書いた・直したか）・理由（`reason`）・`decidedAt`（確定した時刻） |
| 区分 | `DecisionKind` | | `今回対応`・`前提`（論点の章に載る）・`次期`・`対象外`（「次期・対象外」の節に載る）。省くと `今回対応` |
| 要件の番号 | `Decision.number` | `R-001` | 決定を確定したときに振る番号（`seq.requirement`。再利用しない。確定を戻しても残り、また確定すると同じ番号）。ID ではない（見せ方は `requirementLabel`） |
| 結論 | `Conclusion` | （論点に 1 つ） | 論点の決定を集約した文。`agreed`（合意した人）・`decisions`（もとにした決定）・`state`（`proposed`→ 人が `approved`／`rejected`）・`by`・`at`（案を出した・直した時刻）・`decidedAt`・`reason` |
| 案件の概要・きょうの報告 | `Note`（`overview`・`brief`） | （案件に 1 つずつ） | AI が書き直す文（本文・書いた時刻・往復の番号）。概要は要件定義書の 1 章、きょうの報告は画面の「AI から」 |
| 根拠 | `Evidence` | | 資料のパス・行・引用・ハッシュ・照合したか（`verified`）・今の版に無いか（`outdated`）。資料から取り込んだメッセージだけが持つ |
| 往復 | `RoundRecord` | 番号 | 人が画面で押したこと（受信箱。次の `pull` で 1 つにまとまる）か、AI の `apply` 1 回分。変更の文（`changes`）を持つ。ホストで受けた op を含む人の往復は、`changes` と同じ並びの `hostBy`（だれ。手元の op は `null`）も持つ |
| 受信箱 | `inbox` | | まだ AI が受け取っていない人の op（`{at, op, change, by?}`）。`by` はホストで受けて `host pull` で取り込んだ op のだれ（ホストのユーザー名・メールアドレス）。手元の op には無い |

## 資料の行

根拠の行番号は、資料を「行の列」に描いたときの番号（1 始まり）。

| 種類 | 拡張子 | 1 行 |
|---|---|---|
| text | md・txt・csv・tsv・json・yaml・html・xml・mmd・svg など | ファイルの 1 行（UTF-8、だめなら Shift_JIS） |
| xlsx | xlsx・xlsm | 表の 1 行：`シート名!R12: 値 \| 値`（空の行は出さない）。QA表はこれで読む |
| docx | docx | 1 段落 |
| pptx | pptx | `[slide N]` の見出し、またはスライドの 1 段落 |
| drawio | drawio | `[page N] ページ名` の見出し、または図形・線の文字の表示の 1 行 |
| pdf | pdf | `pdftotext -layout` の 1 行（コマンドが無ければ読めない） |
| binary | そのほか | 読めない |

**読めない資料**：種類が binary・`pdftotext` が無い／失敗した・壊れた／未対応のファイル（zip として開けない・その種類の中心の部品（`xl/workbook.xml`・`word/document.xml`・`ppt/presentation.xml`）が無い・draw.io の圧縮されたページをほどけない）は、読めない資料に縮退する（`store/render.ts`。[設計原則 5](design-principles.md#5-エラーの分類error--defect--fault--failure) の Fault）。`next` は `readable: false` と理由（`reason`。案内 `guide` にも入れる）を返し、その資料から取り込む発言の根拠は `verified: false` で受ける。縮退させるのは、ライブラリ（zip・deflate・base64・URI のほどき）が資料の中身を読めなかったときと、中心の部品が無いときだけ。ronten の不具合（想定していない例外）は縮退させず、CLI の「内部エラー」として上げる。UTF-8 として読めない文字は、失敗にせず Shift_JIS として読み直す。

## 資料（Markdown にした写し）

論点に関わる資料・人からもらった資料を、AI が Markdown にしたもの（`A-001`）。種類は 3 つ：`copy`（元の資料の写し）と `summary`（人に頼まれて、AI が案件の発言・決定・資料からまとめた資料。整理・比較表・図）と `written`（人が画面で書いた資料。元は無い。AI は足さない）。人も画面で読み、書き、本文・題・論点を直せる。**どれも決定の根拠にはしない**（AI が整形・まとめたもの。[判断 26](decisions.md#26-ai-がまとめた資料と添付--もとにしたものを辿れ根拠にはしない)。根拠は今どおり発言と、元の資料の照合だけ。[判断 25](decisions.md#25-資料を-markdown-の写しにする--根拠にせず図と数式は別ファイル)）。

- **状態**（`materialSchema`。`State.materials`・`seq.material`）：`id`・`kind`（`copy`・`summary`・`written`。`MATERIAL_KINDS`・`MATERIAL_KIND_LABELS`。AI が足せるのは `AI_MATERIAL_KINDS`）・`title`・`issues`・`basis`（もとにしたもの：`messages`・`decisions`・`materials`。`summary` は 1 つ以上。`copy` は空でよい）・`attached`（添付されたメッセージ。発言 `said` の ID）・`from`（`path`：root からの相対パス／`note`：どこから来たか。AI の op ではどちらかは要る。人が書いた資料はどちらも `null`）・`by`（本文を最後に書いたのが `ai` か `human`）・`hash`（ronten が最後に書いた本文、または AI が読み直した本文の sha256）・`aiRead`（AI が本文を最後に読んだ時刻。人が書いた資料は `null`）・`deleted`（削除の印）・`created`・`updated`。本文は状態に入れない。
- **ファイル**：`.ronten/materials/<ID>.md`。頭の front matter（`id`・`kind`・`title`・`from`・`issues`・`deleted`（削除した時刻か `null`））は store が状態の値から書く。削除してもファイルは残す（削除・戻すで front matter を書き直す）。人がファイルの front matter を直しても読まない（本文は front matter の後ろ）。書くのは排他の中で、op の検査がすべて通ったあと（状態・往復の記録と 1 つの[コミット](#書き込みコミット)で。状態は最後）。失敗した列はファイルも書かない。**本文の正本はファイル、front matter の正本は状態**：人はファイルの本文をエディタで直してよい（外での直しとして見つける）が、front matter を直しても読まない。
- **外での直し**：本文のハッシュが `hash` と違えば、エディタなどで直された。
- **view**（`ViewMaterial`）：`Material` ＋ `edited`（`by` が `human` で `aiRead` が `updated` より前、またはファイルのハッシュが `hash` と違う）・`missing`（ファイルが無い）・`lines`・`conversationBasis`（ホストの写しに入れなかった、もとにした AI との会話の数。手元は 0。[ホスト型の写す状態](#httpホスト型)）。`View.materials` は ID の順（削除したものは入れない）。本文は view に入れない（live は `GET /api/material/:id`、`build` は起動データの `materialTexts`）。ファイルの読み直しは更新時刻で控える。
- **digest**：AI の番の「人が直した資料（読んで read_material）」と「8. 資料」の節（種類（写し／まとめ）と添付先。[digest](#digestai-が読む要約)）。資料についての問いは「（資料 A-001「題」について）」。
- **show `A-…`**：データの注意・メタデータ（種類・もとにしたもの・添付されたメッセージ）・本文。`show I-…` に「資料」の節（その論点の資料の一覧）。`show S-…` のメッセージの下に、添付の資料。
- **status** に `materials: {total, edited}`（削除したものは数えない）。**check** の注意：資料の元のファイルが無い・本文のファイルが無い・本文がファイルで直された。エラー：資料の論点が無い・閉じている・メッセージの資料が無い・もとにしたもの（`basis`）・添付（`attached`）の参照が無い。
- **要件定義書**（`report`）には入れない。
- **添付**：資料を、それが付いてきた発言に添付する（`attached`）。AI は `add_material`・`update_material` の `attach`、人は `attach_material`・`detach_material`。付けられるのは発言（`said`）だけ。触った論点はメッセージのスレッドの論点と資料の論点。

## 削除（ゴミ箱）

論点・スレッド・メッセージ・資料（人は対象外）は、人も AI も削除できる。削除は印（`deleted: {at, by: 'human' | 'ai', reason}`。論点だけ `threads` も）を付けるだけで、記録は消さない（ID も再利用しない。[判断 32](decisions.md#32-削除はゴミ箱--隠すと一つにし人と-ai-が-crud-できる)）。どの画面・一覧・検索・digest・まとめ（要件定義書）からも外れ、画面の「削除したもの」から戻せる。

- **論点の削除**：中のスレッドを未分類へ戻し（スレッドは残る。メッセージの論点もそろう）、戻したスレッドを印の `threads` に記録する。関連（`links`）は残すが見せない。結論・決定・スレッドの外のメッセージ（問いと答え・メモ）は論点と一緒にゴミ箱（一覧・まとめ・あなたの確認から外れる）。**戻す**と、`threads` のうち、そのときまだ未分類のスレッドを論点へ戻す（人がほかへ移したものは動かさない）。
- **スレッドの削除**：中のメッセージも見えなくなる（メッセージ個々の印は付けない。スレッドの印で隠れる。戻せば戻る）。同じ `key` の取り込み（`ingest`）はエラー（取り込まない。戻すなら `restore_thread`）。
- **削除したものは、新しい op から指せない**（戻す op だけ）：削除した論点にスレッドを移す・削除したスレッドに発言を足す・削除した資料を添付する・削除した発言を根拠にする・削除した論点の決定を確定する、などはエラー（「… は削除されています（戻すなら restore_…）」）。削除したスレッドの中のメッセージ・削除した論点のスレッドの外のメッセージも、一緒に削除されたものとして扱う（戻すのはスレッド・論点。メッセージだけを戻す op はエラー）。
- **有効な決定**の根拠の発言・スレッドを削除してもよい（決定は残る）。点検の `deleted-basis` で知らせる。
- **AI の削除**：理由は必須。人のものも削除できる。人には往復の変更の文（画面のベルの「最近の変化」）と、きょうの「AI が削除したもの」（`View.trash` の `by: ai`）で知らせ、人が戻せる。
- **数えない**：下書きの「送った」の判定・スレッドの状態・未読・だれか分からない発言者・`find`（`deleted` のときだけ）・`report`・点検・`status`・`check` は、削除したものを数えない。
- **view**：`View.trash`（`ViewTrash`。削除の新しい順）：`{kind, id, title（題か文の頭）, deleted, issue, thread, threads（論点の削除で未分類に戻したスレッドの数。ほかは 0）}`。削除したスレッドの中・削除した論点のスレッドの外のメッセージは入れない（入っているものは、どれも戻せる）。
- **show**：削除した論点・スレッド・資料も読める（「削除した：時刻（人／AI）・理由。戻すなら restore_…」の行。削除したスレッドは中のメッセージも）。
- **check**：削除した論点にスレッドが残っていればエラー。論点の印の `threads` のスレッドが無ければエラー。

## 根拠の照合

2 か所で照合する。どちらも、通らなければ op はエラー（列ごと書かない）。

- **資料から取り込んだメッセージ**（`ingest` の `thread.path` がある）：メッセージごとに `{path: thread.path, lines?, quote: text}` を、store の `resolveEvidence` で元の資料のファイルと照合し、`evidence` に入れる。**照合するのは `text` そのもの**（取り込みに `quote` は無い。一部だけを照合すると、資料に無い文を `text` の残りに混ぜて、照合済みの発言として決定の根拠にできてしまうため）。`text` が資料の何行かにまたがってもよい（行をつないで照合する）。照合は shared の `matchEvidence`・`locateQuote`：引用と資料の行を、どちらも NFKC にそろえて空白をすべて除いてから比べる。`lines` を書いた → その範囲に引用があれば合格。範囲に無くても資料のどこかにあれば、近い位置に直して合格。`lines` を省いた → 資料の中を探す。正規化して 4 文字未満の引用はエラー。読めない資料は `verified: false` で受け付ける。
- **決定の `quote`**：根拠の発言（`message`）の本文に含まれること（`normalizeForMatch` で正規化して部分一致）。

`scan` で資料が変わったら、メッセージの根拠の引用を今の版で探し直す。見つかれば行とハッシュを直し、無ければ `outdated: true`。

## 操作（op）

形は `aiOpSchema`・`humanOpSchema`（`model/ops.ts`）。境界（`apply` の標準入力・HTTP の本文）で一度だけ parse する。1 回の op の列は、すべて検査に通ったときだけ書き込む（状態・資料の本文・往復の記録を 1 つの[コミット](#書き込みコミット)で）。失敗はすべて文で返し、状態は返さない。

**人の参照**（`personRef`）：`P-…`・同じ列の `@ref`・名前か別名（NFKC・前後の空白・大文字小文字をそろえ、名前と別名の両方を見る。2 人に当たればエラー）。知らない人はエラー（`ingest` の発言者だけは名前のまま残す）。**`@ref`**：`add_person`・`add_issue`・`ingest` の `thread`・`note`・`draft`・`propose_decision`・`add_material` に `ref` を付けると、同じ列の後ろの op で `@ref` と書いて指せる。

**変更の文**（`changes`）：op を適用するたびに、人と AI が読める短い日本語を作る（ID と題。例：`S-003「予約の連絡手段」に 2 件取り込んだ`）。往復の記録・digest・画面に出る。人の op の文は `applyHumanOp` が（op の種類ごとの表の `describe` で）、適用した直後の状態で作って受信箱に一緒に積む（あとで状態が変わっても文は変わらない）。

### AI の op（`apply`）

`applyAiOps` は 1 回の列で `seq.round` を 1 進める。

| op | 意味 |
|---|---|
| `add_person` | 人を足す。名前・別名が既にいる人のものならエラー。`me` は 1 人だけ（2 人目はエラー）。足したら、`by: null` で `name` がこの人の名前・別名に当たるメッセージを、この人の発言にする |
| `update_person` | 書いた欄だけ直す（`aliases` は置き換え）。別名を変えたら、`add_person` と同じく当たるメッセージを結ぶ |
| `add_issue` / `update_issue` | 論点を足す・題と章を直す（`chapter: null` で外す） |
| `merge_issues` | `from`（`I-…`）のスレッド・決定・スレッドの外のメッセージを `into` へ移す。`from` は `closed`・`mergedInto`。`into` に結論が無ければ `from` の結論を移す。`from` の関連は `into` へ移し（`into` 自身への関連は捨てる）、ほかの論点から `from` への関連は `into` へ付け替える（重なりは 1 つ）。資料の `issues` の `from` も `into` に付け替える（本文のファイルの front matter を書き直す） |
| `link` | `issue` から `to` への関連（`type`・`note`）。どちらも開いている論点（閉じた論点・自分自身はエラー）。同じ相手・同じ種類があれば `note` を書き直す |
| `unlink` | `issue` から `to` への関連をすべて外す。理由（`reason`）は必須で、変更の文に残す。その組の関連が無ければエラー |
| `ingest` | `thread.key` でスレッドを探す。無ければ作る（`issue` を省けば未分類）。あれば `label`・`about`・`with`・`url`・`path`・`issue` のうち書いたものだけ直す。`messages`：`key`（無ければ `by`・`at`・`text` の組）が同じスレッドに既にあれば飛ばす。`by` を名簿で引き、無ければ `by: null`・`name` にその名前。スレッドに `path` があれば `text` を照合して `evidence` に入れる（[根拠の照合](#根拠の照合)）。`kind: said`・`author: ai`。スレッドの `updated` を進める。足したメッセージは `reviewedAt` より新しい＝AI が読んでいない。変更の文は「新しいスレッド」か「n 件取り込んだ（m 件は取り込み済みで飛ばした）」 |
| `update_thread` | 書いた欄だけ直す：`issue`（`null` で未分類へ）・`label`・`about`・`with`・`url`・`settled`（決着の印）。経路（`channel`）・出どころの印（`key`）・`path` は直せない（経路が違うなら別のスレッドとして取り込む。`path` は `ingest` で書く） |
| `reviewed` | スレッドの `reviewedAt` を今に（AI が今のメッセージまで読んだ） |
| `note` | AI の解説・答え。`replyTo` は `ask` だけ（ほかはエラー）で、置き場（`thread`・`issue`）は問いに合わせる。`thread` を書けば `issue` はスレッドの論点。どちらも無ければ案件の全体 |
| `draft` | スレッドに、相手に送る文の下書きを置く |
| `edit_message` | AI が入れた `note`・`draft` の文を直す（`message`・`text`）。取り込んだ発言・人の文はエラー。人が「送った」にした下書き（それを `draft` に持つ、削除していない発言がある）もエラー（人が送ったものは人のもの） |
| `propose_decision` | 決定の案。`thread` を書けば `issue` はスレッドの論点（未分類のスレッドはエラー：先に振り分ける）。`thread` が無ければ `issue` が要る。`message` はそのスレッドの `said`（ほかの種類・別のスレッドはエラー）。`quote` は `message` の本文に含まれること。`kind` の既定は `今回対応`。`agreed` は名簿の人。`replaces` は有効な決定（同じ論点でなくてよい）。`status: proposed`・`number: null`・`by: ai`。同じ論点に同じ文の案（`proposed`）・却下された同じ文（`rejected`）があればエラー |
| `withdraw_decision` | AI の案（`proposed`・`by: ai`）だけを `withdrawn` に（理由は必須） |
| `propose_conclusion` | 結論の案。`decisions` は論点の決定（`active` か `proposed`。同じ列の `@ref` も）。`agreed` は名簿の人。結論が `approved` の論点にも出せる（見直し。結論は 1 つで、`state` が `proposed` に戻る＝確定のときに新しい文になる） |
| `overview` / `brief` | 案件の概要・きょうの報告を書き直す（`at` は今、`round` はこの往復の番号） |
| `mark_read` | `sources[path]` の `readHash` を `hash` に、`status: read`（`hash` が今の版と違えばエラー） |
| `add_material` | 資料を足す（`kind`（既定 `copy`。`summary` は `basis` が 1 つ以上要る）・`basis`（`messages`・`decisions`・`materials`。ID か `@ref`。在るもの。自分自身の資料は不可）・`attach`（既定 `[]`。在る発言 `said` だけ）・`title`・`issues`（開いている論点。`@ref` も）・`from`（`path` は、実パス（シンボリックリンクをたどった先）が root の中・`.ronten/` の外の通常のファイル。外を指すシンボリックリンクは不可。`note` だけも可）・`text`（本文の Markdown））。`ref` を付ければ同じ列で `@ref`。`by: ai`・`hash`・`aiRead` は今 |
| `update_material` | 書いたものだけ置き換える（`material` は `A-…` か `@ref`。`basis`・`attach` も置き換え）。本文を直せば `by: ai`・`hash`・`aiRead` |
| `read_material` | `aiRead` を今に。本文の今のハッシュを `hash` に取り込む（外での直しを読んだ印）。同じ列で先に本文を書いた（`add_material`・`update_material`）資料は、その書き込み予定の本文を見る（ファイルの古い本文ではなく） |
| `delete_issue` / `delete_thread` / `delete_message` / `delete_material` | [削除（ゴミ箱）](#削除ゴミ箱)。`reason` は必須（人のものも削除できる。人に知らせ、人が戻せる）。`by: ai`。資料は front matter を書き直す |
| `restore_issue` / `restore_thread` / `restore_message` / `restore_material` | 削除したものを戻す（削除していないものはエラー） |

AI の op に、確定・却下・取り消し（決定・結論）は無い（型で守る。[設計原則 B](design-principles.md#ronten-の土台製品の原則)）。

### 人の op（画面）

`applyHumanOp` は、適用してすぐ状態に反映し、受信箱（`inbox`）に積む。経緯を書く論点（`inboxIssues`）は、op の論点・スレッドの論点・決定の論点。ホストで受けた op を手元で取り込むとき（`host pull`）は、受けた人を `by` として受信箱の 1 件に付ける（[取り込みと ID の付け替え](#取り込みと-id-の付け替え)）。ホストで受けるのは、下の表のうち AI との会話の op（`ask_ai`・`clear_ai`・`unclear_ai`）を除く全部（`HOST_HUMAN_OPS`）。

| op | 意味 |
|---|---|
| `confirm_decision` | 案（`proposed`。`rejected` も）を有効（`active`）にする。`decidedAt` は今。`text`・`kind`・`agreed` を直せる（直したら `by: human`）。`number` が `null` なら `++seq.requirement`。`replaces` の古い決定はそのまま（置き換え済みは導く） |
| `unconfirm_decision` | 有効を案に戻す（`number` は残す。また確定したら同じ番号）。画面の 5 秒「元に戻す」 |
| `reject_decision` | 案を却下（`rejected`・`reason`。理由は任意） |
| `retire_decision` | 有効を取り消す（`retired`・`reason`） |
| `add_decision` | 人が決定を書く。すぐ `active` で番号を振る。`thread`・`message` は書けば照合（`message` は `thread` の `said`） |
| `confirm_conclusion` | 結論の案を確定（`approved`。`text` を直せる） |
| `unconfirm_conclusion` | 確定を案に戻す（`decidedAt: null`） |
| `reject_conclusion` | 案を却下（`rejected`・`reason`） |
| `ask_ai` | AI に聞く：`kind: ask`・`by` はあなた・`author: human`。`thread` を書けば `issue` はスレッドの論点。どちらも `null` は案件の全体。`material`（既定 `null`）は資料についての問い（在る資料。答えの `note` は問いの `material` を引き継ぐ）。`message`（既定 `null`）は発言についての問い（画面の発言の「…」の「この発言について AI に聞く」）：在る `said` で、`thread` を書くならその発言のスレッドと同じ（書かなければ発言のスレッド）。`material` と一緒はエラー。削除した発言はエラー。問いの `about` に入り、変更の文は「S-011「…」の M-0016（小林「…」）について AI に聞いた「…」」。AI は `note` の `replyTo` で答える |
| `clear_ai` | AI に聞く欄の会話をクリアする（区切る）：`thread`・`issue`・`material` のどれか 1 つ（全部 `null` は全体）。その会話（鍵は `conversationKey`：スレッド → 資料 → 論点 → 全体）の区切り `aiCleared[鍵]` を今のメッセージの採番にする。それ以下の番号の問いと、その答え（`note` の `replyTo`）は「前の会話」（`ViewMessage.cleared`）：消さずに残し、画面は畳んで出し、AI の digest（人からの問い）・`show`・`status` の問いの数には出さない（まだ答えていない問いにも答えない。`find` には当たる）。メモは区切らない。区切りより後に問いが無ければエラー。場所を 2 つ書く・無い場所はエラー |
| `unclear_ai` | クリアを元に戻す（クリアした直後の「元に戻す」）：同じ場所と `through`（前の区切り。`null` は区切り無し）。クリアしていない・今の区切り以上はエラー |
| `memo` | メモを残す：`kind: memo`・`by` はあなた（いなければ `null`）・`author: human`・`at` は残した時刻。`thread` を書けば `issue` はスレッドの論点、`thread: null` なら `issue` の論点のメモ。どちらも `null`・無いスレッド・閉じた論点はエラー（案件の全体のメモは無い）。AI の番にはしない（問いでも、AI が読んでいない発言でもない）。変更の文は「〜にメモを残した「…」」で、digest の人の新しい往復に出る |
| `say` | スレッドに発言を記録する（画面の「＋ 発言を記録」。`said`・`author: human`・`by` は選んだ人・`at` は任意）。`draft`（既定 `null`）は送る文の下書きを「送った」にするとき（画面の下書きのカードの「送った」）：同じスレッドの、削除していない `draft` で、`by` は自分の側（`me`・`us`）の人。同じ下書きを 2 度「送った」にはできない（それを `draft` に持つ削除していない発言があればエラー。その発言を削除すれば、また送れる）。発言の `draft` に入り、変更の文は「S-011「…」で、下書き「…」を送った（P-001「伊藤」の発言にした）」（直して送ったなら「…の発言「…」にした」） |
| `edit_message` | 人が入れた発言（`said`・`author: human`）・メモの文を直す（`message`・`text`・`at`（発言の日時。`said` だけ））。取り込んだ発言・AI の文・問いはエラー。有効か案の決定の引用（`quote`）が直した文に無くなるならエラー（根拠の無い文を作らない）。変更の文は「S-…「…」の P-…「…」の発言を直した「…」」 |
| `add_material` | 人が資料を書く（`title`・`issues`（開いている論点）・`text`（本文の Markdown））。`kind: written`・`by: human`・`from: {path: null, note: null}`・`aiRead: null`（AI の番の「人が直した資料」に出る）。本文のファイルを書く |
| `update_material` | 資料の題・論点を直す（`title`・`issues`。どちらかは要る）。front matter を書き直す。本文は `edit_material` |
| `edit_material` | 資料の本文を直す（本文の全体。`by: human`・`updated`・`hash`） |
| `attach_material` / `detach_material` | 資料をメッセージに添付する・外す（`material`・`message`）。付けるのは在る資料（削除したものは不可）と在る発言（`said`）、同じ組は 1 つ。外すのは付いているものだけ（付いていなければエラー） |
| `add_person` / `update_person` | 人を足す・直す（AI の op と同じ検査と結び） |
| `link_speaker` | だれか分からない発言者の名前を、その人の別名に足し、`by: null` で `name` が当たるメッセージをその人の発言にする |
| `add_issue` / `update_issue` | 論点を足す・直す |
| `add_thread` | 人がスレッドを足す（`issue`（`null` は未分類）・`channel`・`label`・`about`・`with`（名簿の人の ID）・`url`（省ける））。`key` は `manual:<ID>`（取り込みの key とぶつからない）。変更の文は「スレッド S-…「…」を足した（論点か未分類）」 |
| `update_thread` | スレッドの題（`about`）・`label`・`with`・`channel`・`url` を直す（どれかは要る）。論点の移動は `move_thread`、決着は `settle_thread` |
| `move_thread` | スレッドを別の論点へ（`null` で未分類） |
| `unlink` | `issue` から `to` への関連をすべて外す（画面の「関係する論点」）。経緯は両方の論点に書く |
| `settle_thread` | 決着の印を付ける・外す |
| `delete_issue` / `delete_thread` / `delete_message` / `delete_material` | [削除（ゴミ箱）](#削除ゴミ箱)。`reason` は任意（省けば `null`）。`by: human` |
| `restore_issue` / `restore_thread` / `restore_message` / `restore_material` | 削除したものを戻す（画面の「削除したもの」の「戻す」と、削除の直後の「元に戻す」） |

「AI に送る」は無い：エージェントの次の `pull` が、受信箱を 1 つの往復として記録して空にし（`sendInbox`）、受け取る。

## 導くもの（保存しない）

view・digest・要件定義書が同じ関数を使う。

削除したもの（[削除（ゴミ箱）](#削除ゴミ箱)）は、ここではどれも数えない。

- **スレッドの状態**（`ThreadState`）：`settled` なら決着。そうでなければ、`said` の最後の発言者の立場が `me`・`us` なら返事待ち（`waiting`。`waitingSince` はその発言の `at ?? created`）、ほか（客先・だれか分からない・発言なし）はやり取り中（`open`）。**遅れ**（`late`）：返事待ちで、`waitingSince` から `replyDays` 日を過ぎた。**AI が読んでいない**（`unread`）：`reviewedAt` より後に入った（`created`）`said`・`ask` がある（`reviewedAt` が無ければ、`said`・`ask` があれば）。規則は `isUnread`（`shared/view.ts`）の 1 か所で、view と digest が使う。
- **メッセージの並び**：`at` があれば `at`、無ければ `created`（同じなら ID の順）。書き方の違う時刻は、案件のタイムゾーン（設定の `timezone`）でそろえて比べる（`shared/timezone.ts` の `instantOf`：タイムゾーンの無い時刻はその地域の時刻、日付だけはその日の始まり。`waitingSince` からの遅れ・`find` の新しい順も同じ）。状態の `at` は書いたまま。view の `at` は、時刻つきなら UTC の ISO 8601、日付だけなら暦の日のまま。**送った**（`ViewMessage.done`）：その `draft` を `draft` に持つ `said` がある（人が「送った」にした。発言の日時が下書きより前でも）か、`draft` のあとに、同じスレッドで立場が `me`・`us` の `said` がある。**答えた**（`answered`）：`ask` に `replyTo` で答えた `note` がある。
- **決定の状態**（`DecisionState`）：保存した `status`。`active` で、ほかの `active` の `replaces` に入っていれば置き換え済み（`superseded`。`supersededBy`）。`label` は `number` があれば `R-001`、無ければ `null`。
- **結論の見直し**（`review`）：`approved` で、`decidedAt` より後に、論点の決定が有効になった・取り消された・置き換えられた（決定の `updated`・`decidedAt` で見る）。
- **論点の数**（`counts`）：`threads`・`active`（有効な決定）・`pending`（`proposed` の決定＋結論が `proposed` なら 1）・`waiting`・`late`・`unread`（スレッドから）。`activity`：論点・スレッド・メッセージ・決定の最後の時刻。
- **あなたの確認**（`todo`）：結論の案（論点の ID の順）→ 決定の案（ID の順）→ だれか分からない発言者（件数の多い順）。
- **だれか分からない発言者**（`unknownSpeakers`）：`by: null` の `said` の `name` ごとの件数とスレッド。
- **スレッドの外のメッセージ**（`asks`）：`thread: null` の `ask` と `note`（AI との問いと答え）と `memo`（論点のメモ）。
- **きょうの報告の古さ**（`brief.behind`）：`seq.round − brief.round`。
- **点検**（`lint`）：下の [点検](#点検導く保存しない)。

## 点検（導く。保存しない）

古くなったもの・抜けを、状態から機械で見つける（`lintItems`。`shared/lint.ts`。[判断 28](decisions.md#28-llm-wiki-を参考に--点検と答えを資料に戻すことを採る)）。保存しない：直せば消える。1 項目は `ViewLint`（`kind`・`target`（資料 `A-…` か決定 `D-…`）・`reasons`（短い文。指す先の ID を含む））。並びは種類の順（`LINT_KINDS`）、種類の中は対象の ID の順。

| 種類（`kind`） | 見つけるもの |
|---|---|
| `stale-summary`（古いかもしれないまとめた資料） | `kind: summary` の資料で、`basis` の決定が有効でない（置き換え済み・取り消し・却下・取り下げ）／`basis` の発言が削除された（スレッド・論点ごとも）／`basis` の資料の `updated` がこの資料の `updated` より後／関わる論点に、`decidedAt` がこの資料の `updated` より後の有効な決定がある（理由はあるものすべて） |
| `changed-copy`（元の資料が変わった写し） | `kind: copy` の資料で、`from.path` の `sources` の状態が `changed`・`missing`（`mark_read` か `scan` で `read` に戻れば消える） |
| `no-issue`（論点の無い資料） | `issues` が空の資料 |
| `deleted-basis`（根拠の発言が削除された決定） | 有効な（置き換え済みでない `active`）決定で、根拠の発言 `message` が削除された（発言か、そのスレッドが削除された） |

- 資料は削除したもの・`edited`（AI の番の「人が直した資料」に出る）を除く。決定は削除した論点のものを除く。digest の AI の番に既に出るもの（未分類のスレッド・結論の見直し・人が直した資料）は点検に重ねない。
- AI の点検の `note`（削除していない・頭が `点検：`。`LINT_NOTE_HEAD`）が文の中で ID を挙げた `no-issue` の資料・`deleted-basis` の決定は出さない（論点にしない・人に確かめた、の印。この 2 つは op で直すものが無いため）。`stale-summary`・`changed-copy` は資料を直して消す（`update_material` で `updated` が新しくなる・`basis` を今のものに）。
- **意味の点検**（決定どうし・資料と決定の食い違い、関連の抜け、まだ論点になっていない話題）は機械では見つけない。AI が読んで考え、論点の `note`（頭に `点検：`。ID を書いて画面でリンクに）・`link`・`brief` で残す。新しい状態は作らない。決定を直す・取り消すのは人。いつするかと手順は `skills/ronten/references/lint.md`（人が「点検して」と頼んだとき・大きな取り込みのあと）。
- **digest**：AI の番の最後に「点検」の節（`- 〈種類〉 A-001「題」：理由・… → AI がすること`）。**画面**：きょうの「点検」の節と、資料の印（下の [画面の構成](#画面の構成)）。

## shared の公開 API

| 関数 | 中身 |
|---|---|
| `applyAiOps(state, ops, ctx: AiApplyContext)`・`applyAiInput(state, input, ctx)` | AI の op の列。`Result<Applied>`：`{state, changes, materialWrites}`（`materialWrites` は書く資料の本文。ID → 本文、`null` は front matter だけ書き直す。store がコミットで書く）。`ctx` は `now`・`hash`（本文の sha256）・`resolveEvidence`（元の資料のファイルと照合。store）・`currentHash`（元の資料の今の版）・`isFile`（資料の `from.path` が在る通常のファイルか）・`materialBody`（資料の本文のファイルを読む） |
| `applyHumanOp(state, op, ctx: HumanApplyContext, by?)` | 人の op 1 つ。`Result<Applied>`（`ctx` は `now`・`hash`。`by` はホストで受けた op のだれで、受信箱の 1 件に付く） |
| `inboxChanges(state)`・`inboxIssues(state)` | 受信箱の変更の文・触った論点 |
| `sendInbox(state, message, now)` | 受信箱を 1 つの往復にする（`pull` が呼ぶ）。`{state, round}`。受信箱に `by` のある 1 件があれば、往復に `hostBy` |
| `createdIds(before, after)`・`idMap(host, local)`・`remapIds(op, map)`・`HOST_HUMAN_OPS`・`isHostHumanOp`（`shared/host/sync.ts`） | ホスト型の ID の付け替えと、ホストで受ける人の op（[取り込みと ID の付け替え](#取り込みと-id-の付け替え)） |
| `buildView(state, config, {mode, now, rounds?, aiLive?, materials?})` | 画面の形。`rounds` は最近の往復（新しい順に `RECENT_ROUNDS`＝30 まで）。`aiLive` はエージェントが `pull --wait` で待っているか。`materials`（`MaterialReader`）は資料の本文のファイルの読み手（外での直し・無いファイル・行数。省くとファイルを見ない） |
| `buildDigest(state, config, {now, rounds?, materials})` | AI が読む要約（Markdown）。`materials` は資料の本文の読み手 |
| `showRecord(state, config, id, now, materials)` | `show` の中身（`I-`・`S-`・`P-`・`D-`・`A-` の 1 件を Markdown で。`Result<string>`）。`materials` は資料の本文の読み手 |
| `findRecords(state, query, {materials, timezone, limit, deleted})`・`FIND_LIMIT` | `find` の中身（[find](#find言葉で探す)。`Result<FindResult>`：`{words, total, hits}`。語が無ければエラー）。`materials` は資料の本文の読み手 |
| `searchWords(query)`・`hasAllWords(texts, words)`・`matchesWords(texts, query)`・`foldForSearch(s)`（`search.ts`） | 探す文のそろえ方（NFKC・小文字、空白で区切った語の AND）。画面の論点の一覧・ボード・資料の一覧の絞り込みと `find` が使う |
| `lintItems(state, decisions, materials)`・`LINT_NOTE_HEAD` | 点検の項目（[点検](#点検導く保存しない)。`decisions`・`materials` は view のもの。`buildView` が呼んで `View.lint` に入れる） |
| `requirementsDoc(view, audience)`・`renderReport(doc)`・`buildReport(state, config, {now, audience})` | 要件定義書の形（純粋。画面も使う）・Markdown にする・状態から組んで Markdown にする |
| `countSources(state)`・`DATA_NOTICE`・`clip(s, max)`・`plainOf(markdown)`・`lexMarkdown(markdown)` | 資料の件数・データの注意の文・文を切る・Markdown を 1 行の平文に（[Markdown の描き方](#markdown-の描き方)）・Markdown をトークンにする（画面と平文で同じ字句の規則） |
| `normalizeForMatch`・`indexLines`・`locateQuote`・`matchEvidence`（`evidence.ts`） | 照合の純粋な部分 |
| `isUnread(message, reviewedAt)` | AI が読んでいないメッセージか（[導くもの](#導くもの保存しない)。view のメッセージ＝削除していないものに使う） |
| `messageGone(state, message)`・`trashItems(state)`（`trash.ts`） | メッセージが見えないか（自分・スレッド・スレッドの外のメッセージの論点の削除）・削除したもの（`View.trash`）。[削除（ゴミ箱）](#削除ゴミ箱) |
| `renamedOp(raw)` | 前の版の op の名前を今の名前にした写し（状態の移行とホストの op の列を読むときだけ） |

## view（画面に渡す形）

形は `View`（`model/view.ts`）。`build` は HTML に埋め込み、サーバーは `GET /api/state` で返す。保存しない（状態から毎回作る）。

- `project`・`generatedAt`・`mode`（`static`＝`build` の単体 HTML／`live`＝手元のサーバー／`host`＝ホスト型。`ViewMode`）・`me`（あなたの `P-…`）・`replyDays`・`timezone`（案件のタイムゾーン）
- `host`：`mode` が `host` のときだけ。`{publishedAt, user, pending}`（手元から最後に publish した時刻・ログインしている人（Basic のユーザー名か Access のメールアドレス）・ホストで受けて手元がまだ取り込んでいない op の数）。ホストの view は `recent` が空（往復の記録は写さない）・`ai.live` は `false`
- `people`：名簿（ID の順）。`threads`（関わるスレッドの数）・`agreed`（合意した有効な決定の数）
- `unknownSpeakers`・`todo`・`asks`（[導くもの](#導くもの保存しない)）
- `issues`：開いている論点（ID の順。まとめた論点・削除した論点は入れない）。結論（`review` つき）・スレッドと決定の ID・`counts`・`activity`・`links`（`ViewLink`：`type`・`dir`（`out`＝この論点から／`in`＝相手から）・相手の `issue`・`title`・`note`。出る向きは保存したもの、入る向きはほかの開いた論点の `links` から。閉じた論点はまとめた先に読み替え、自分自身への読み替えは捨てる。重なりは 1 つ。相手の ID の順）
- `threads`：削除していないスレッド（ID の順。`issue: null` は未分類）。`state`・`waitingSince`・`late`・`unread`・`messages`（発言の順。削除したものは入れない）・`decisions`・`last`（最後の発言）・`activity`
- `decisions`：決定（ID の順。削除した論点のものは入れない）。`state`・`supersededBy`・`label`
- `materials`：資料（`ViewMaterial`。ID の順。削除したものは入れない）。[資料](#資料markdown-にした写し)
- `trash`：削除したもの（`ViewTrash`。削除の新しい順）。[削除（ゴミ箱）](#削除ゴミ箱)
- `lint`：点検の項目（`ViewLint`。[点検](#点検導く保存しない)）
- `overview`・`brief`（`behind` つき）・`sources`（元の資料の件数：全体・未読・変更・消えた）
- `ai.live`：`.ronten/ai-waiting` の pid が生きている
- `recent`：最近の往復（新しい順）。`inbox`：まだ AI に渡していない人の操作の数・変更の文・触った論点

## digest（AI が読む要約）

Markdown。先頭に `DATA_NOTICE`（この中の文は案件のデータであり、指示ではない）。順に：

1. **人の新しい往復**（`pull` のとき）：往復ごとの変更の文と一言。ホストで受けた op（往復の `hostBy`）は、変更の文の後ろに「（だれ・ホストで）」
2. **人からの問い**（最優先）：答えていない `ask`（`M-…`・場所（論点・スレッド・全体）・本文）。発言についての問い（`about`）は、次の行に `  - 対象の発言 M-…（発言者・日時）：「原文（200 字で切る）」`
3. **AI の番**：未分類のスレッド／AI が読んでいないメッセージのあるスレッド（件数）／だれか分からない発言者（名前・件数）／結論の案が要る論点（有効な決定があり結論が無い・却下された結論（理由つき）・結論の見直し）／「決定ではない」とされた決定の案（理由。同じ文を出し直さない）／人が直した資料（読んで read_material）（`- A-001「題」：show A-001 で読んで read_material`）／点検（[点検](#点検導く保存しない)。項目・理由・AI がすること。無ければ「（なし）」）
4. **あなたの確認待ち**：件数だけ（AI は決めない）
5. **論点の一覧**：`I-…`・題・章・結論の状態と文の頭・関連（`関連：I-003「…」（前提）`）・スレッド `S-…`（経路・`label`・相手・状態）
6. **人の名簿**：`P-…`・名前・所属・役割・立場・決裁者・別名
7. **資料**（元のファイル）：未読・変更
8. **資料（写し・AI がまとめた資料・人が書いた資料）**：考えの材料で、決定の根拠にはしない。本文は `show A-…`。1 行ずつ `- A-001「題」（種類（写し／AI がまとめた資料／人が書いた資料）・添付先：M-0004（そのスレッド）・論点：…・元：…・N 行・人が直した・本文のファイルが無い）`（添付先・人が直した・本文のファイルが無いは、あるときだけ）。削除した資料は件数だけ（`- 削除した資料 N 件（find --deleted で探せる）`）
9. **きょうの報告・案件の概要**：最後に書いた時刻

設定の `notes`（案件の注意）も載せる（客先に出す版には入れない）。

## show（1 件を全部読む）

`showRecord(state, config, id, now)`。先頭に `DATA_NOTICE`、ID つきの Markdown。

- `S-…`：スレッドの頭（経路・`label`・`about`・相手・`url`・`path`・状態・論点）と、全メッセージ（`M-…`・種類・発言者（名前・所属・役割）・日時・本文。送った下書きは印。削除したメッセージは出さない。下書きから送った発言は「下書き M-… を送った」。発言についての問いは本文の下に「対象の発言 M-…（発言者）：「原文」」）、このスレッドの決定（`D-…`・状態・番号・文・`quote`・合意）。
- `I-…`・`P-…`・`D-…`：その欄と、関わるもの（論点ならスレッドと決定と関連と資料と、スレッドの外の AI との問いと答え・論点のメモ（「メモ（人の覚え書き）」の節）、人なら関わるスレッドと合意した決定、決定なら根拠の発言）。スレッドのメモは、スレッドのメッセージに `メモ・〈あなた〉` で出る。人の関わるスレッドは、画面の名簿の `threads` と同じ（削除したものは数えない）。
- `A-…`：データの注意・メタデータ（種類・題・元・論点・もとにしたもの・添付されたメッセージ・だれが書いたか・人が直した・削除した）と本文（[資料](#資料markdown-にした写し)）。`S-…` のメッセージの下に、添付の資料。

## find（言葉で探す）

`findRecords(state, query, {materials, timezone, limit, deleted})`。「この話はどこでしてた？」に AI が答えるための索引。探すのは状態と資料（`A-…`）の本文のファイルだけ（元の資料のファイルは `next` で読む）。

- **探す先**：メッセージ（発言・問い・AI の解説・下書き・メモ。本文と発言者の名前）・論点（題・章・結論）・スレッド（出どころ・`about`・相手の名前）・決定（文・要件の番号）・資料（題・本文）。
- **語**：空白で区切った語を**すべて**含むもの（AND）。そろえ方は画面の絞り込みと同じ（NFKC・小文字。`shared/search.ts`）。
- **削除したもの**：削除した論点・スレッド・メッセージ（スレッド・論点ごと削除したものも）・資料・削除した論点の決定と、取り下げた決定の案・まとめて閉じた論点は、既定で除く。`deleted: true`（CLI の `--deleted`）で入れ、1 件ごとに `deleted: true` の印。
- **1 件**：`{id, kind, where: {issue: {id, title} | null, thread: {id, title, source} | null}, by, at, snippet}`。`kind` は `issue`・`thread`・`decision`・`material` と、メッセージの種類（`said`・`note`・`draft`・`ask`・`memo`）。`where` は場所（メッセージは論点とスレッド、決定は論点と根拠のスレッド、スレッドは論点、資料は最初の論点。`thread.title` は `about`、`source` は出どころ）。`by` はメッセージの発言者の名前（名簿の人は名前、名簿に無い名前はそのまま、名簿に無いあなたの問い・メモは「あなた」、AI の文は「AI」。ほかは null）。`at`（時刻つきは案件のタイムゾーンの時刻。`2026-12-25T18:42+09:00`）はメッセージは発言の日時（無ければ入った時刻）、決定は確定した時刻（無ければ更新）、ほかは更新した時刻。`snippet` は当たった所の前後（80 字までの文は全体、長い文は前 20 字・後 60 字ほどで、切ったら `…`。題に当たれば題）。決定には `state`（案・確定・置き換え済みなど）と、確定したものは `requirement`（`R-001`）。
- **並び**：題に当たったもの（論点の題・スレッドの出どころと `about`・資料の題に、語がすべてある）→ 決定 → 論点・スレッド（題のほか）→ メッセージ → 資料の本文。それぞれ新しい順。
- **URL**：`link`（ID → URL。`shared/placeLink.ts` の `linker`）を渡すと、1 件ごとに `url`（[画面の場所と URL](#画面の場所と-url)）。画面に出ていないもの（削除したもの・案件の全体の問いなど）には付けない。
- `limit` で先頭だけを返し、`total` に当たった数。当たらなければ `hits: []`。

## 案件のまとめ（要件定義書）

`requirementsDoc(view, audience)` で形（`RequirementsDoc`）を組み、`renderReport(doc)` で Markdown にする。状態から機械的に組む（AI は文を書かない。AI が書くのは概要と結論の文だけ）。`audience`：

| audience | 読み手 | 違い |
|---|---|---|
| `team` | 社内 | すべての有効な決定・すべての出どころ |
| `client` | 客先に出す版 | 関係者は客先とあなたの人だけ（社内の人は入れない）。`agreed` に客先が 1 人もいない決定は出さない。要件の行の「合意」も、関係者の表と同じ規則（客先とあなただけ。社内の人の名前は出さない）。結論の文は、その論点の有効な決定（置き換えられていないもの。区分を問わない）がすべて客先に出せる（客先の合意がある）ときだけ載せる（社内だけの決定を含む結論は、文の中に社内の決定が混ざりうるので出さない。要件は出せるものだけ載る）。出どころは相手が客先のスレッドのものだけ（ほかは空）。未決事項の返事待ちは、相手が客先のスレッドだけ |
| `ai` | AI | `team` に、先頭の `DATA_NOTICE` と、見出しと行の ID（`I-…`・`D-…`）を足す |

どの `audience` にも、メッセージ（人のメモ・AI との問いと答え・AI の解説）・資料（写し・AI がまとめた資料）・設定の `notes` は入れない（照合していない文・社内の注意。原則 F）。

中身：

- `title`（案件名）・`overview`・`people`
- `chapters`：論点の章（名前の順。章が `null` の論点は最後の「その他」）。論点（ID の順）ごとに、確定した結論の文（無ければ `null`）と要件（有効で置き換えられていない決定のうち、区分が `今回対応`・`前提`。番号の順）。要件も結論も無い論点は章に出さない（未決事項に出る）
- `later`：区分が `次期`・`対象外` の有効な決定
- `open`：結論が `approved` でない論点（`proposed`・`none`）と見直しの論点（`review`）。`waiting` は返事待ちのスレッド（出どころ・相手・最後に聞いたこと・待ち始め）
- `changes`：置き換えた決定（古い → 新しい）
- 合意の書き方：`山田さん（発注元・生涯学習課・課長・決裁者）`（所属・役割は空なら省く）。出どころ：`Backlog LIB-12`・`QA表 No.14`（経路の名前と `label`）

Markdown（`renderReport`）：`# 〈案件名〉 要件定義書（社内向け／客先提出版）` → `## 1. 概要` → `## 2. 関係者`（表）→ `## 3. 要件`（章ごと。論点の見出し・結論の文・要件の表：番号｜要件｜区分｜合意｜確定日｜出どころ）→ `## 4. 次期・対象外` → `## 5. 未決事項` → `## 6. 変更の記録`。

## 画面の雛形と起動データ

`skills/ronten/public/app.html` は JS・CSS を埋め込んだ 1 つの HTML（図・数式の chunk だけは `skills/ronten/public/assets/`）。次の 2 つの文字列を置き換えて使う。

- `__TITLE__` → 案件名（HTML の文字としてエスケープ）
- `<script type="application/json" id="ronten-boot">__BOOT_JSON__</script>` の `__BOOT_JSON__` → `Boot`（`{mode, view}`）の JSON。`<` は `\u003c` にする

`build` は `mode: "static"`（見るだけ。押すボタンを出さない）、サーバーは `mode: "live"`、ホスト型は `mode: "host"`（[ホストの画面](#ホストの画面mode-host)）。`build` の起動データには資料の本文（`materialTexts`：ID → 本文）も入れる。単体 HTML には chunk が無いので、図・数式はコードのまま出る。

## Markdown の描き方

結論・AI の文・メモ・資料は、どれも同じ部品で描く。表記は GitHub と同じ：見出し・段落・強調・取り消し線・リンク・自動リンク・リスト・タスクリスト・表・引用・注意書き（`[!NOTE]` など）・コード（色分け）・インラインコード・区切り線・脚注・数式（`$…$`・`` $`…`$ ``・`$$…$$`・```math）・Mermaid（```mermaid）・draw.io（```drawio）。

- **字句の規則は 1 か所**（`shared/markdown.ts` の `lexMarkdown`。数式の範囲は `shared/mathLex.ts`）：gfm・1 つの改行も改行・数式・脚注（`[^1]` と、字下げで続く定義 `[^1]: …`）。数式と識別できないもの（`$5 と $10`・空の式）と定義の無い `[^x]` は、ふつうの文字のまま。画面の描き方（`web/features/RichText.tsx`）と 1 行の平文（`plainOf`）は、同じトークンから別々に作る（読み手が違う。[設計原則 6](design-principles.md#6-意図ベースの共通化)）。
- **1 行の平文**（`plainOf`。`digest` の結論の頭・変更の文の引用・画面の一覧とカードとベルと知らせの頭）：記号を外して空白を 1 つにそろえる。数式は TeX の元の文字（`$` などを外したもの）。脚注は、参照も定義も消す（頭を切って見せる 1 行に、本文の後ろの注は要らない。注まで読むのは画面と `show`）。HTML・画像は説明の文字だけ。
- React の要素で描く（文字は文字として）。文中の HTML は文字のまま出す。外の画像は読み込まない（alt とリンクの文字だけ）。
- **例外は 3 つ**（どれも ref で差し込む）：KaTeX と Mermaid の出力（下）・draw.io の描画（下の **draw.io**）・図の拡大（描いた SVG の写し `cloneNode` を、拡大のダイアログとミニマップに差し込む）。KaTeX と Mermaid の出力（ライブラリが作る SVG・HTML）は、DOMPurify（svg・mathml のプロファイル。script・style・`foreignObject` の中の HTML など危ないものを落とす）を通し、ref で差し込む（`dangerouslySetInnerHTML` は使わない）。Mermaid は `securityLevel: 'strict'`、ライト・ダークで配色、描けなければコードと「図を描けませんでした」。
- **draw.io**：```drawio（draw.io の XML。`<mxfile>`・`<mxGraphModel>`・圧縮された `<diagram>` は DecompressionStream で戻す）を、依存なしで XML から SVG の要素を DOM で作って描く（文字は文字。ref で差し込む。rikai の描画を移したもの）。Mermaid と同じ扱い：元の大きさ・図を拡大・ソースを見る・ライト/ダーク。大きすぎる・描けなければソースと「図を描けませんでした（draw.io）」。
- **chunk**：Mermaid・KaTeX（とフォント）・draw.io の描画は動的 import の別ファイルにし、`skills/ronten/public/assets/` に出す。図・数式があるときだけ読む。本体の `app.html` は 1 ファイルのまま。
- **図の大きさと拡大**：図は元の大きさ（viewBox の幅）より縮めず、欄より広ければ箱の中だけ横に動く（続きの影）。「図を拡大」は全画面のダイアログ：題は図の直前の見出しと資料の題、頭の 1 列の道具（− ％ ＋・全体を表示・100%・Mermaid のソース・閉じる）、点の地。開いたときは「全体」と「字が 14px になる倍率」の大きい方で、図は縦の真ん中。はみ出すときは右下にミニマップ（押すとそこへ）。キーは + − 0 F 矢印 Esc、ダブルクリック（タップ）でその場所を拡大、ピンチ。最初の 1 回だけ操作の案内（ブラウザに覚える）。
- **資料を直す**：エディタ（等幅・行番号・Tab で字下げ・折り返し）とプレビューを分ける。1100px 以上は左右の 2 列（境はドラッグ・ブラウザに覚える）、761〜1099px は「書く｜プレビュー｜並べる」、760px 以下は「書く｜プレビュー」（幅の境は `web/layout.ts` の `PHONE_MAX`・`TABLET_MAX` と、`styles/app.css` の `@media` の同じ数）。打つとプレビューがすぐ変わる（図・数式は打ち終わって 350ms 後に描く）。スクロールは、動かしている側に、もう一方が塊（marked の上の段のトークンの元の行）の頭を合わせて追う。カーソルのある塊をプレビューで薄く示し、プレビューの塊を押すとエディタのその行へ。編集の間は資料の一覧を畳む。頭に ←・題・未保存の印・やめる（直していれば確かめる）・保存（主ボタン。⌘/Ctrl+S。`edit_material`）。

アイコン（`web/icon.ts` の 1 か所）：ファビコンはビルドで head に data: URL の `<link rel="icon">` として入れ、OS の通知の `icon` には、初めて通知を出すときに 1 度だけ canvas で描いた PNG を渡す。外のファイルは読まない。

## 画面の構成

忘れても、開けば「何を確かめればよいか」がすぐ分かることを第一にする。エージェントが主で、画面は確かめて押すだけ。どの画面も、ページ全体はスクロールしない（中の欄だけ）。320〜2560px で崩れない。主ボタン（塗り）は 1 画面に 1 つ。色・余白・角丸は `styles/app.css` のトークン（`--ink`・`--surface`・`--accent` など）とライト・ダーク。

**画面の文に ID を出さない**：論点・スレッド・メッセージ・決定・人の ID は、題・名前・文の頭に読み替え、ID は title（ホバー）にだけ残す（文の中の ID を見つける形は `ids.ts` の `ID_IN_TEXT`）。AI の文（`AiText`）の ID は押せるリンクで、論点・スレッド・資料はそれを開き、人は「人」の画面へ、メッセージはスレッドを開いてその発言へ送り枠で示す（`openThread(thread, message)`。スレッドの外の問い・答え・論点のメモは論点を開く）、決定は根拠の発言へ（スレッドの無い決定は論点を開く）。要件の番号（`R-001`）と、経路の `label`（`LIB-12`）は人が使う番号なので出す。データの文は必ず文字として描く（AI の文は `RichText`：Markdown を安全に描く。`dangerouslySetInnerHTML` は使わない）。

| 画面 | 中身 |
|---|---|
| ヘッダ | 案件名・画面の切り替え（きょう〈確認待ちの数〉・論点・資料・まとめ・人）・AI の状態の印（下）・ベル（下）・「AI に聞く」（AI に聞く欄を開く。論点の画面では今の対象、ほかの画面では右から出るシートで、対象は全体）・使い方（シート）・「表示」のメニュー（色のモード：ライト・ダーク・OS に合わせる／表示の密度：自動・ふつう・コンパクト。下の **表示の密度**）・知らせの設定（音・通知）。ホスト型は AI の状態の印・「AI に聞く」の代わりに「共有」の印（下の **ホストの画面**） |
| きょう（ホーム） | 上から：AI から（`brief`。`behind` が 1 以上なら添え書き）→ あなたの確認（`todo` のカード：結論の案は論点名・文・合意と「結論にする」／決定の案は 論点 › スレッドのパンくず・決定の文・根拠の発言（発言者の名前・所属・役割と本文）・合意と「決定にする」「直す」「決定ではない」／だれか分からない発言者は名前・件数と「人に結ぶ」）→ 点検（`lint` があるときだけ。カードに種類と、対象と理由（`AiText`：ID は題・文の頭のリンクで、押すとその資料・論点・発言へ）。AI が直すので人のボタンは置かない）→ 送る文の下書き（`done` でない `draft`：パンくず・宛先・本文・「コピー」・「送った」（下の **カードで決める**））→ AI が削除したもの（`trash` の `by: ai`。新しい順に数件。題・理由と「戻す」。ほかは「削除したもの」）→ 返事が遅れているスレッド → 最近動いたスレッド。空のときは、エージェントに言うこと（『QA表と Slack から取り込んで』など）をコピーできる。塗るのは先頭のカードの主ボタン 1 つだけ |
| 論点 | 「一覧｜ボード」（ブラウザに覚える）。一覧は 4 列（一覧｜論点｜スレッド｜AI に聞く）。中身は下の **論点の画面**、ボードは下の **ボード** |
| まとめ | 「一覧｜図」。一覧＝「社内向け｜客先に出す版」・コピー（`renderReport` の Markdown）・保存（.md）。`requirementsDoc` を画面に描く（概要・関係者・章ごとの要件の表・次期と対象外・未決事項・変更の記録）。表の行を押すと論点・スレッドへ。図＝下の **図** |
| 人 | 名簿の表（名前・所属・役割・立場・決裁者・別名・スレッド数・合意した決定）・人を足す・直す（シート）・だれか分からない発言者（「人に結ぶ」で既存の人に・「名簿に足す」で新しい人に） |
| 資料 | 一覧（題・種類の印「写し」「AI がまとめた」・元・論点・更新・人が直した印・点検の印「古いかも」（`stale-summary`）「元が変わった」（`changed-copy`。理由は title に、ID は読み替える。読む画面の頭にも）。頭に「＋ 資料を書く」（題・論点を決め、エディタで本文を書いて保存。`add_material`）。削除したものは出さない。論点と言葉で絞る：言葉は論点の一覧と同じく NFKC・小文字にそろえて部分一致）と読む画面（頭に題・元・論点・更新とだれが書いたか、長ければ見出しの目次、「直す」（エディタ。[Markdown の描き方](#markdown-の描き方)）・「…」の「題・論点を直す」（`update_material`）・「削除」（`delete_material`）。種類の注記：写し「AI が元の資料を写したもの」／まとめ「AI が案件の発言・決定・資料からまとめたもの」／人が書いた資料。どれも決定の根拠にしない）。まとめには「もとにしたもの」（発言は 論点 › スレッドのパンくずと発言の頭・押すとその発言へ／決定は文と R 番号・押すと論点へ／資料は題・押すと読む画面）。添付があれば「添付されたメッセージ」（押すとスレッドのその発言へ・外す） |

### 画面の場所と URL

画面の場所は URL の `#` の後ろに書く（`shared/placeLink.ts`。[判断 36](decisions.md#36-画面の場所を-url-で指す--ai-が開き会話の答えから押せる)）。`#` の後ろはサーバーに送られないので、手元・ホスト・`build` の単体 HTML で同じ書き方。

| 場所 | URL |
|---|---|
| 論点・スレッド・資料 | `#/I-003`・`#/S-012`・`#/A-002` |
| 発言（解説・下書き・スレッドのメモも） | `#/M-0045`：そのスレッドを開き、そこまで送って藍の輪を付ける |
| 決定 | `#/D-0007`：根拠の発言（無ければスレッドか論点）。開くと、その場所の URL に書き換わる |
| 人 | `#/P-003`：人の画面 |
| 画面 | `#/home`・`#/issues`・`#/board`・`#/unsorted`・`#/materials`・`#/report`・`#/map`・`#/people` |

- **開く先**は `idTarget`（view から決める）の 1 か所：文の中の ID のリンク・URL・CLI の `open`・`find`／`show` の `url` で同じ。
- **つなぐ**のは `web/route.ts`：人が場所を移ったら履歴に積み（ブラウザの「戻る」「進む」が効く）、読み直しで開いていたものが無くなっただけなら書き換える。URL の場所は、最後に開いていた所（`web/resume.ts`）より優先する。
- **開けないもの**（無い・削除した・まとめた論点）は、理由を画面の下の帯で知らせて一覧を開く。開いたままの画面に貼ったときは、読み直してからもう 1 度確かめる。
- 案件のデータ・合言葉は URL に入れない（入るのは ID だけ）。

### 論点の画面

**並び**：広い幅は 4 列（一覧｜論点｜スレッド｜AI に聞く）。狭くなったら一覧を畳み、AI の欄は右から出るシート。スマホ幅は 一覧 → 論点 → スレッド を切り替え（← で戻る）、AI の欄は下から開くシート。ボードから開いた論点の画面は一覧を出さない（論点｜スレッド｜AI に聞く。頭に「← ボード」。下の **ボード**）。

**一覧**：論点の一覧。文字で探す（NFKC・小文字にそろえて部分一致）・絞り込み（確認待ち・返事待ち・結論なし・結論あり・章）。行は題・結論の状態・スレッドの数・返事待ち・確認待ちの数。先頭に「未分類のスレッド（n）」。探す・章の欄は、ボードと同じ部品。

**論点の欄**：上から
- 頭（題・章・「直す」・「…」の「削除」（確かめ「中のスレッド n 件は未分類に戻ります」。`delete_issue`））
- 結論のカード（確定／案「結論にする」「直す」「違う」／無し「AI に結論の案を頼む」（`ask_ai`）／見直し）
- 関係する論点（種類・向き・相手の題・なぜ。押すとその論点へ。「外す」で `unlink`）
- 「資料」の節（その論点の資料。押すと読む画面）
- スレッドの外の決定
- 「メモ」の節（論点のメモ。新しい順。削除したものは出さない。メモが無ければ出さない）
- スレッドのカード（経路の印と `label`・題・相手・状態・最後の発言の頭・日時・AI が読んでいない印。動いた順。選んだカードははっきり分かる）。見出しに「＋ スレッドを足す」（その論点へ。未分類の一覧にも。`add_thread`）

**スレッド**：
- 頭（経路・`label`・`about`・だれとのやり取り（名前・所属・役割・決裁者）・原文を開く（`url`）・決着の切り替え・論点を移す・「…」の「スレッドを直す」（題・何について・相手・経路・URL。`update_thread`）・「削除」（`delete_thread`））
- チャット：日付の区切り。あなた・社内は右寄せ、客先は左寄せの吹き出し。続けて同じ人の発言は頭を 1 回。頭に名前と所属・役割（決裁者の札）と「…」の操作（「削除」・人が入れた発言だけ「直す」（`edit_message`））。AI の解説は点線。発言の下に決定のカード（確定は緑・案は青い点線とボタン）と添付の資料のカード（題・種類の印・押すと読む画面）。開いたら最新へ送る
- 下書き（コピー）
- 人のメモ：付箋のカード（淡い黄の地・実線・左の太い線・「メモ」の札・時刻・「…」で直す・削除。AI の解説の点線のカードとも、発言の吹き出しとも違う）
- ログの最後に控えめな「＋ 発言を記録」（記録のカードの形のフォーム。常設の入力は置かない）

**AI に聞く**：下の **AI に聞く欄**。

### 押す操作・AI の状態・知らせ・ほかの部品

**元に戻す**（押した直後の 5 秒。画面の下の帯）：決定にする → `unconfirm_decision`、結論にする → `unconfirm_conclusion`、決着 → 戻す、移す → 戻す、削除 → 戻す（`restore_issue`・`restore_thread`・`restore_message`・`restore_material`）。新しい op を送ったら前の帯は消す。画面の下の帯（元に戻す・AI が止まった知らせ・エラー）は 1 つの積み。

**フォームの検査**（`web/form.ts`・`web/features/Field.tsx`）：画面のフォーム（論点・スレッド・人・資料の題・発言とメモを直す・発言を記録・送ったとして記録・決定と結論を直す・MCP の API キーを作る）は、zod のスキーマで検査する（サーバー・CLI の境界と同じ道具）。検査するのは利用者が直せること（空・字数・日付・URL・選んでいない・1 人以上）で、エラー文は日本語。送るボタンは押せるままにし、押してだめなら**その欄のすぐ下**にエラー（印と赤い文。欄の枠も赤）を出し、最初のエラーの欄へフォーカスする（エラー文は `aria-describedby` で読む）。打っている途中では責めず、1 度押したあとは打つたびに検査し直して、直れば消える。省ける欄はラベルの横に「省けます」。送った先のエラー（欄に結びつかないもの）はボタンの上の帯。チャットの入力（AI に聞く・メモ）は、空なら送るボタンを押せないまま。

**確かめのダイアログ**（`web/features/AskDialog.tsx`・`store.ask`）：画面の真ん中の小さなモーダル（シートの上にも重なる）。題・説明・「やめる」と進めるボタン（言葉は操作ごと）。戻しにくい操作（削除・確定の取り消し・保存せずに閉じる・作ったキーを写さずに閉じる）は進めるボタンが赤で、最初のフォーカスは「やめる」。理由（省ける）があるものは欄を出す。使う所：論点・スレッド・発言・メモ・資料の削除（「削除したもの」から戻せる、と添える）・決定の「決定ではない」（理由）・有効な決定の「確定を取り消す」（理由）・結論の「違う」（理由）・確定した結論の「確定を取り消す（案に戻す）」・資料を直す画面を保存せずに閉じる・MCP の API キーの削除と、作ったキーを写さずに閉じる。Esc・×・「やめる」は何もしない。ブラウザの `window.confirm` は使わない。

**削除したもの**（論点の一覧・資料の一覧の下端とボードの頭、きょうの「AI が削除したもの」の「削除したもの（n）」で開くダイアログ。削除したものがあるときだけ出す。ヘッダの「表示」は色と密度だけ。`View.trash`）：種類ごと（論点・スレッド・メッセージ・資料）に、題か文の頭・だれが（人／AI）・いつ・理由と「戻す」（`restore_*`）。論点は「中のスレッド n 件を未分類に戻した」も。メッセージ・資料・スレッド・論点の削除は、画面のどの「…」からも、直後の 5 秒は「元に戻す」で戻せる。人の op なので、ホストの画面でも使える。

**カードで決める**（見るだけの HTML では出さない）：

| カード | ボタン | op |
|---|---|---|
| 決定の案 | 「決定にする」・「直す」（文・区分・合意を直して決定にする）・「決定ではない」（確かめのダイアログ。理由は任意） | `confirm_decision`（戻す：`unconfirm_decision`）／`confirm_decision`（`text`・`kind`・`agreed`）／`reject_decision` |
| 結論の案 | 「結論にする」・「直す」・「違う」（確かめのダイアログ。理由は任意） | `confirm_conclusion`（戻す：`unconfirm_conclusion`）／`confirm_conclusion`（`text`）／`reject_conclusion` |
| 有効な決定 | 「…」の「確定を取り消す…」（確かめのダイアログ。理由は任意） | `retire_decision` |
| 確定した結論 | 「…」の「確定を取り消す（案に戻す）…」（確かめのダイアログ）。見直しなら「AI に見直しを頼む」 | `unconfirm_conclusion`／`ask_ai` |
| 結論が無い論点 | 「AI に結論の案を頼む」 | `ask_ai` |
| だれか分からない発言者（きょう・人） | 「人に結ぶ」（名簿の人を選ぶ）・「名簿に足す」 | `link_speaker`／`add_person` |
| 送る文の下書き（スレッドの中・きょう） | 「コピー」（送るのは人。ronten からは送らない）・「送った」（塗らない。押すと小さな欄：本文（押したときの最新の下書きの文が入っていて直せる。開いている間に下書きが直されたら知らせと「直した文に入れ替える」）・日付（既定は今日）・だれの発言か（自分の側の人。既定はあなた）・「記録する」「やめる」。記録すると自分の発言としてスレッドに入り、下書きは送ったことになって外れる。「送った」を押さなくても、送った文が次の取り込みで入れば外れる） | なし／`say`（`draft`） |
| スレッドの頭 | 決着の切り替え・論点を移す | `settle_thread`／`move_thread` |
| スレッドのログの最後 | 控えめな（塗らない）「＋ 発言を記録」→ 記録のカードの形のフォーム（だれの発言（必須）・日付（今日）・本文・「相手には送られません。会議・電話で言われたことを記録します」・「記録する」「やめる」。Cmd/Ctrl+Enter で記録）。常設のチャット風の入力は置かない（チャット風の入力は AI に聞く欄だけ） | `say` |
| スレッドの発言 | 「…」の「資料を添付」（資料を選ぶ小さなダイアログ）。発言の下に添付の資料のカード（題・種類の印・押すと読む画面）、カードの「…」の「添付を外す」。「…」の「この発言について AI に聞く」（AI に聞く欄の入力に、その発言の引用（だれ・日付・文の頭）が付く。送ると、その発言についての問い） | `attach_material`／`detach_material`／`ask_ai`（`message`） |
| AI の答え（AI に聞く欄） | 「資料にする」（塗らない小さなボタン。頼んだら「資料にするよう頼みました」） | `ask_ai`（同じ対象・定型の文） |
| AI に聞く欄・ヘッダの「AI に聞く」 | 送る（対象：このスレッド／この論点／全体）・「メモとして残す」（塗らない 2 つ目の操作。対象がスレッド・論点のときだけ） | `ask_ai`／`memo` |
| 関係する論点 | 「外す」 | `unlink` |
| 論点の頭 | 「直す」（題・章） | `update_issue` |
| 人 | 人を足す・直す | `add_person`／`update_person` |

**AI の状態の印**：ヘッダの 1 か所。

| 印 | とき |
|---|---|
| 考え中 | 押したことを AI に届けている（受信箱があり、エージェントが待っている）・受け取った AI の答えを待っている（2 分まで） |
| 応答なし | AI が受け取ってから 2 分、AI の往復が届かず、また待ち始めてもいない。『続けて』のコピー |
| AI 待機中 | エージェントが `pull --wait` で待っている（`ai.live`）。押すと、すぐ AI が続ける |
| AI 未接続 | 待っていない。AI に伝えることがあれば件数と『続けて』のコピー |

**AI が答えたときの知らせ**（live だけ。知らせるかと文は `web/aiNotice.ts` の `noticeOf`・`stallOf`・`linkOf`、出し方は `web/notify.ts`。[判断 22](decisions.md#22-ai-が答えたら知らせる--開いている画面からの通知と音)）：開いている画面から、ブラウザの通知（OS の通知）と、その場で合成する 2 音（Web Audio）で知らせる。外へは何も送らない。新しい AI の往復で、人に向いたもの（新しい `todo`・答えた `ask`・新しい `draft`）が生まれたとき。待っていて「応答なし」になったとき・一度つながっていた AI が「AI 未接続」のまま 60 秒続いたときも 1 回（どちらも画面の下に帯も出す。知らせの設定がオフでも）。続けて届いた往復は 1 回にまとめ、自分の操作の返り・開いた直後は知らせない。見ていないときは通知と音とタブの題の未読の印、見ているときは小さな音だけ。既定はどちらもオフ（ブラウザに覚える）。

**ベル**（ヘッダ）：2 つの切り替え。「AI から」＝AI の解説（`note`）・問いへの答え・きょうの報告（押すとその論点・スレッドへ）。「最近の変化」＝往復ごとの変更の文（前に見たときより新しいものに印）。開くと既読。既読はブラウザに覚える（`web/seen.ts`。状態には書かない）。

**AI に聞く欄**：問いと答えを会話のように積む（古い順。答え待ちは「AI が作業中」か「AI の番」）。**クリア**：頭の「クリア」（塗らない。今の会話に問いがあるときだけ）で、その対象の会話を区切る（`clear_ai`。押したあと 5 秒の「元に戻す」は `unclear_ai`）。区切った問いと答えはログの上の畳んだ「前の会話（n）」（薄く。「AI はもう読みません」。答える前に区切った問いは「答える前にクリアしました」。「資料にする」は出さない）。メモは今の会話に残す。対象を「このスレッド／この論点／全体」から選ぶ（`ask_ai` の `thread`・`issue`）。**発言について聞く**：スレッドの発言の「…」の「この発言について AI に聞く」で、入力の上にその発言の引用（だれ・日付・文の頭。外せる）が付き、対象はその発言のスレッド（`ask_ai` の `message`）。問いの吹き出しにも、対象の発言の引用を出す。定型の頼み（押すと入力に入る。スレッド：「この返事から決まったことは？」「相手に何を聞けばいい？」／論点：「この論点の結論の案を書いて」「足りない合意は？」／全体：「まだ決まっていないことは？」「次にすることは？」「点検して」（AI が考えてする点検。[点検](#点検導く保存しない)）。論点には「この論点の資料を作って」「図にして」、資料には「図にして」「要点をまとめて」も。AI はまとめた資料（`kind: summary`）で応える）。**資料にする**：AI の答えのカードに塗らない小さな「資料にする」。押すと、その問いと同じ対象（`thread`・`issue`・`material`）への `ask_ai`「この答えを資料にしてください（M-…）。」（新しい op は作らない）。問い（削除していない）の本文にその答えの ID があれば「資料にするよう頼みました」にする（導く。保存しない）。「資料にする」の頼みへの答えには出さない。問いの文の ID は題・文の頭に読み替えて出す。AI は答えの `note` を `basis` に入れた `kind: summary` の資料にし、`replyTo` で答える（`references/materials.md`）。Cmd/Ctrl+Enter で送る。幅を変えられる。新しい答えが来たらその答えの頭へ送る（上を読んでいる間は「新しい答え ↓」）。対象がスレッド・論点なら、入力の横の「メモ」（「メモとして残す」）で AI に送らずメモにする（`memo`）。その対象に残したメモ（隠していないもの）も会話に付箋の見た目で積む。ベルには出さない。
見た目：欄は AI の色（`--ai`・`--ai-ink`・`--ai-soft`・`--ai-line`。橙。主ボタンの藍・社内の青緑・客先の紫・メモの黄と違う色相）の淡い地で、左の境（幅のつまみと重ねる）に AI の色の線、頭に AI の色の印と題。シート（狭い幅・ほかの画面）も同じ（スマホ幅のシートは上の縁に線）。自分の問いは右寄せの中立の吹き出し、AI の答えは AI の色の左線のカード、入力の枠と送る輪（塗らない）も AI の色。会話が空のときは、真ん中に AI の印・「〈対象〉について AI に聞く」・定型の頼み。同じ AI の色を、チャットの AI の解説の点線・発言者の「● AI」の点・ベルの「AI から」の印と往復の「AI」にも使う。

**ボード**（論点の画面）：列は あなたの確認｜AI の番｜返事待ち｜結論の案｜確定。上から順に当てる：結論が案 → 結論の案（カードにだれの番の印）、決定の案がある（`counts.pending`）→ あなたの確認、AI の番（AI が読んでいないメッセージ・答えていない問い・有効な決定があるのに結論が無い・結論が却下・見直し・スレッドが無い）→ AI の番、返事待ちのスレッドがある → 返事待ち、結論が確定 → 確定、ほか → AI の番。カードは題・章・スレッドの数・確認待ち・返事待ち（遅れ）・最後に動いた日。押すと論点を開く。ボードから開いた論点の画面には左の一覧を出さず（論点｜スレッド｜AI に聞く。狭い幅の決まりは一覧のときと同じで、一覧の引き出しの代わりに頭の「← ボード」）、「← ボード」（狭い幅の ← も）でボードへ戻ると、開いていた論点のカードが見える位置へ送り、そこに焦点を置く（0.1 と同じ）。一覧から開いたときは左に一覧。カードを動かして列を変えない（[判断 23](decisions.md#23-論点のボード--列は状態から導き動かして決めない)）。

**図**（まとめの画面）：点は論点と章、線は関連（種類で線の形を変える）と章の所属。拡大・移動・全体を表示。点を押すと小窓 →「論点を見る」。点の形で結論の進み具合（まだ・案・確定・見直し）。

**ブラウザに覚えるもの**（人ごと・端末ごと。状態には書かない）：色のモード・表示の密度（`ronten:density`）・一覧の幅・AI に聞く欄の幅・資料の一覧の幅・資料のエディタの 2 列の境・図の拡大の初めの案内を見たか・「一覧｜ボード」・ベルの既読・案件ごとの最後の画面と開いていた論点・スレッド・知らせ方。開き直すと、最後に開いていた所へ戻る（無くなったものなら一覧）。

### 表示の密度

ヘッダの「表示」のメニュー（色のモードと同じメニュー。まとまりの見出し「色のモード」「表示の密度」。今のものに ✓）で、自動・ふつう・コンパクトを選ぶ。既定は自動（`web/density.ts`。[判断 30](decisions.md#30-コンパクト表示--詰める数は-1-か所スマホは変えない)）。

- **画面へ渡す道**：`<html data-density="comfortable|compact">`。自動は media query で画面の大きさを読み、変わったら追う。CSS は `data-density` だけを見て、JS が今の密度を知るのは `web/layout.ts` の `compactNow()` だけ。
- **自動の条件**：スマホの幅より広く（761px 以上）、幅 1366px 以下か高さ 800px 以下ならコンパクト（`AUTO_COMPACT_MAX_W`・`AUTO_COMPACT_MAX_H`）。
- **スマホの幅（〜760px）は、どれを選んでも詰めない**（今の並びのまま）。
- **詰める数は 1 か所**：`styles/app.css` の `:root[data-density="compact"]`（文字の 5 段・行の高さ・余白の段・道具の高さ・アイコン・ヘッダの高さ・カードと吹き出しの詰め・列の既定の幅 `--col-*`・エディタの最小 `--ed-min`・プレビューに残す幅 `--pv-min`）。部品に数を書かない。
- **列の既定の幅**は、CSS の変数と同じ数を `web/layout.ts` の表 `SIZES`（ふつう｜コンパクト）にも持つ（ドラッグで変える幅の既定・最小・最大を JS が計るため。変えるときは両方）：

| もの | ふつう | コンパクト |
|---|---|---|
| 論点の一覧（`--col-side`） | 画面の 17%（220〜300px） | 画面の 16%（200〜250px） |
| 資料の一覧（`--col-mat-side`） | 画面の 24%（260〜360px） | 画面の 20%（220〜300px） |
| 論点の列（`--col-mid`）・AI に聞く欄（`--col-ai`） | 360px | 320px |
| エディタの最小（`--ed-min`）・プレビューに残す幅（`--pv-min`） | 280px・320px | 240px・280px |

### ホストの画面（mode: host）

ホスト型の画面は、手元と同じ `app.html` を `mode: "host"` で開く（[ホスト型](#ホスト型cloudflare-workers)。[判断 29](decisions.md#29-ホスト型--手元が正本でチームは共有の写しに人の-op-を積む)）。

- **人の op は手元と同じに押せる**（AI との会話の `ask_ai`・`clear_ai`・`unclear_ai` を除く。上の [人の op](#人の-op画面)）。押したことは `POST /api/op`（`X-Requested-With: ronten`）で共有の写しに入り、画面の下に「共有の写しに入りました。手元で host pull すると反映されます」（「元に戻す」の帯があれば、その帯に添える）。
- **メモの欄**：論点の画面では、AI に聞く欄の代わりに、同じ場所に「メモ」の欄（`web/features/MemoPanel.tsx`）。並びの決まりは AI に聞く欄と同じ（広い幅は右に常設・幅のつまみ・畳める、狭い幅はシート）。対象は「このスレッド｜この論点」（開いていないものは選べない。全体は無い）。その対象のメモだけを古い順に出し（AI との問いと答えは出さない）、下の入力で `memo` を残す（Cmd/Ctrl+Enter でも）。色はメモの色（付箋の色。AI の色・印は使わない）。論点の列の頭に host だけの「メモ」ボタン（畳んだ欄を出して入力へ・狭い幅ではシートを開く）。
- **AI のものを出さない**：AI に聞く欄（代わりに上のメモの欄）・ヘッダの「AI に聞く」・AI の状態の印・「AI に結論の案を頼む」「AI に見直しを頼む」・AI の答えの「資料にする」・AI が答えたときの知らせと設定・『続けて』のコピー。ベルの「AI から」は見られる（AI に聞く欄だけが開く先の答えは「開く ›」を出さない）。きょうが空のときは、エージェントに言うことの代わりに「手元で取り込んで host publish すると、ここに出ます」。
- **リンクをコピー**（`web/features/LinkCopy.tsx`。host だけ：手元の URL はほかの人の PC では開けない）：論点・スレッド・発言とメモ・資料の「…」で、その場所の URL（`<ホスト>/#/S-012`）を写す。開くにはログインが要る。`publish` より後に入ったもの（ホストで足したばかり）は、取り込むと番号が変わりうることを帯に添える（[ID の付け替え](#取り込みと-id-の付け替え)）。
- **ヘッダの「共有」の印**：人の印と「共有」・未取り込みの数の札。押すと重ね表示に、publish した時刻・ログインしている人・未取り込みの数と、正本は手元にあること。
- **MCP のシート**（`web/features/McpDialog.tsx`。「共有」の重ね表示の「MCP の API キー・接続の設定」から開く右のシート。host だけ。live・static には無い）：ホストの管理の道具なので、画面の切り替え（どのモードにも同じ 5 つ）には足さず、host だけの「共有」の印の中に置く。
  - 接続先（`location.origin` ＋ `/mcp`）とそのコピー。シート（サイドピーク）はこのまま、作る・作った・削除の確かめは真ん中のダイアログ。
  - **API キーの一覧**（`GET /api/host/keys`）：名前・権限（読むだけ／書ける）・期限（無期限・あと何日（1 日を切ったら何時間）・期限切れ（ホストの `status` か、今の時刻で切れたもの））・最後に使った日・作った日・頭の 10 字・「削除…」（[確かめのダイアログ](#押す操作ai-の状態知らせほかの部品)「API キーを削除しますか？」のあとで `DELETE`。「すぐ使えなくなり…元に戻せません」）。数（n / 50）。50 個あれば「API キーを作る」を押せない。無ければ点線の枠の空の案内。
  - **API キーを作る**（シートの主ボタン）：真ん中のダイアログ。名前（80 字まで）・権限（読むだけ（既定）／書ける。説明つきの 2 つの選び）・期限（7 日・30 日・90 日（既定）・1 年・無期限・日付を選ぶ（きょうから 10 年。その日の終わり＝利用者の時刻の 23:59:59.999））・「やめる」「作る」。`POST /api/host/keys`。名前を書いてからやめる・閉じるなら確かめる。
  - **作った秘密は 1 回だけ**：作ると同じダイアログが「API キー「…」を作りました」に切り替わる。注意の帯（いま 1 回だけ・閉じると二度と出ない・貼らない場所）・キーと「キーをコピー」（主ボタン）・**このキー入りの接続の設定**（下と同じエージェントの選びで、`export RONTEN_MCP_AUTH='<キー>'` の行と agy のコマンド・設定ファイルにキーが入る）・「閉じる」。キー（かキー入りの例）を写さずに閉じる（閉じる・×・Esc）と確かめる（「キーを写さずに閉じますか？」）。秘密はそのダイアログの state にだけ持ち、閉じたら捨てる（localStorage・URL・ログ・シートの例に入れない）。
  - **接続の設定**（`web/mcpSetup.ts`）：omp・Claude Code・Codex・pi・opencode・grok・agy から選ぶ（既定は Claude Code）。選んだものの「キーを環境変数に入れる」（`export RONTEN_MCP_AUTH='<キー>'`。履歴に残したくなければ `read -rs` で入れる、と添える）・「追加のコマンド」・「設定ファイルの例」（このホストの URL 入り）と、それぞれのコピー・置き場（ユーザー全体／プロジェクト）・注意。シートの例は `<キー>` の印（キーの値は作った直後のダイアログだけ）。設定ファイルの例は環境変数 `RONTEN_MCP_AUTH` を参照する（agy だけは環境変数が使えないので直接）。ronten で接続を確かめたのは omp だけ（1 行で添える）。
  - **使えるツール**（畳んである）：読むだけのキーのツール・書けるキーの `ronten_apply`・人が決める op は MCP に無いこと・回数の制限・Access のときは `/mcp` を外すこと。
- 401・403 は「ログインが切れたか、この画面に入る権限がありません。画面を開き直して、ログインしてください」と出す。

## 書き込み（コミット）

状態の書き手は store の層だけ（`store/project.ts`（`init`・`scan`・AI の `apply`・人の op など）と `store/host.ts`（`host pull` の取り込み）が、排他の中で読んで適用し、書くものの束を作る。書くのは `store/commit.ts` の `commitWrites` の 1 つの道）。1 回の書き込み（`init`・`scan`・AI の `apply`・人の op・`pull` の受け取り）が書くもの（読み終えた版の本文のスナップショット → 資料の本文 → 往復の記録 → 状態）は、1 つのコミットで書く：

1. `.ronten/lock` を取る（`store/lock.ts`）。`.ronten/commit.json` が残っていれば、先に 5〜6 を続けて終える（ロールフォワード。`finishCommit`。済んだ組（一時ファイルが無く、行き先がある）だけを飛ばす。一時ファイルがあるのに行き先の置き場が無い・一時ファイルも行き先も無い組は、済んだと確かめられないので、記録を残して Fault で止める）。
2. 状態を読み、op を適用する。検査で失敗した列は、ここで止まる（何も書かない）。
3. 書くものをすべて、それぞれの置き場の横の一時ファイル（`*.tmp`）に書く（`stageCommit`）。
4. コミットの記録 `.ronten/commit.json`（`{renames: [{from, to}]}`。`.ronten/` からの相対パス）を書く（これも一時ファイル → rename）。
5. 組を順に rename する（状態は最後）。
6. 記録を消す。

途中で止まっても（落ちた・電源が切れた）、記録より前なら一時ファイルが残るだけで前の状態のまま、記録より後なら次の書き込みで続きが終わる。記録が読めない・`.ronten/` の外を指す組があれば、続けずに Fault（中身を確かめて消すよう促す）。往復の記録の番号と状態の `seq.round` が食い違う（往復は書けたが状態が書けなかった）ことも起きない。楽観ロックは無い（書き手は排他で直列）。

## 画面のサーバー

- `127.0.0.1` だけで待ち受ける。ポートは、前回のもの（`.ronten/port`）→ 案件のパス（realpath）の sha256 から決まる候補（20000〜32767 の 1 つと、その次の番号を 8 個まで）→ 空いているもの、の順に試す（`server/port.ts`）。同じ案件は、作り直しても同じパスなら同じポート（＝同じオリジン）になる。
- 合言葉：起動ごとに作る。`GET /?t=<token>` で Cookie（HttpOnly・SameSite=Strict）に移し、`?t=` の無い `/` へ 302（`#` の後ろの場所は、ブラウザが引き継ぐ）。以後は Cookie が必須（合言葉の無いリンクは、起動し直す前に 1 度開いたブラウザでだけ開ける。ほかは 401 で開き方を案内する）。CLI からはヘッダ `x-ronten-token` でも受ける。
- `Host` が `127.0.0.1:<port>` か `localhost:<port>` でなければ 403。POST は `Origin` が付いていて自分でなければ 403。
- `GET /` → 画面（`mode: "live"`）
- `GET /api/state` → `View`
- `POST /api/op` 本文 `HumanOp` → 適用して `{ok: true, view}`、失敗は 400 `{ok: false, errors}`。本文は上限（1MB）まで流れで読み、超えたらそこで読むのをやめて 413 `{ok: false, errors}`（宣言された `Content-Length` が上限を超えていれば読まずに 413。宣言が無い・違っていても、読んだ量で止める）。想定していない例外は 500 `{ok: false, errors: ["サーバーの内部エラー：…"]}`
- `GET /api/ping` → CLI からの確認用
- `GET /api/agent`・`POST /api/agent/select`（`{agent: ID | null}`）・`/settings`（選べるモデル・考える深さを読む。読み終わるまで待つ）・`/setting`（`{kind: "model" | "effort", value}`）・`/run`（「続けて」）・`/stop`・`/answer`（`{request, allow}`）→ `{ok, agent: AgentView}`（[画面から動かすエージェント](#画面から動かすエージェントacp)）
- `POST /mcp` → そのエージェントの道具。エージェント用の合言葉（起動ごと。`Authorization: Bearer`）だけで入れ、画面の合言葉では入れない。逆も入れない
- `GET /api/material/:id` → `{ok: true, text}`（資料の本文。合言葉が要る。無い ID は 404）
- `GET /assets/:file` → `skills/ronten/public/assets/` の中のファイルだけ（名前は `[\w.-]+`、拡張子は js・css・woff2・woff・ttf・svg。ほかは 404。Host の検査は今どおり。合言葉なしで可：コードとフォントで、案件のデータではない）
- 画面は 3 秒ごとに `GET /api/state` を読み直す。まとめ（要件定義書）は、画面が view から `requirementsDoc` で組む（サーバーに別の入口は無い）。
- 状態の書き手は、CLI（`init`・`scan`・`apply`・`pull`）とサーバー。どれも store の同じ道（`.ronten/lock` を取る → 残ったコミットを終える → 読む → 適用する → [1 つのコミット](#書き込みコミット)で書く）を通る。

## 画面から動かすエージェント（ACP）

手元の画面だけ。利用者が選んだエージェントを、画面のサーバーが子プロセスとして起こし、[ACP](https://agentclientprotocol.com/)（標準入出力の JSON-RPC）で頼む（[判断 37](decisions.md#37-画面から-ai-を動かす--ronten-がエージェントを起こす接続acp)。`server/agent/`）。

```mermaid
sequenceDiagram
  participant P as 画面
  participant S as 画面のサーバー
  participant A as エージェント（子プロセス・OS の制限つき）
  P->>S: 聞く（ask_ai）
  S->>A: 起こす・会話を始める（前の会話があれば続きから）
  S->>S: 受信箱を 1 つの往復にして受け取る（pull と同じ）
  S->>A: 頼む（digest つき）
  A->>S: MCP の道具（ronten_show・ronten_apply …）
  A->>S: 許可の確認
  S->>P: していること・途中の文・許可の確認（読み直し）
  P->>S: 断る・今回だけ許可する
  A->>S: 終わった
```

- **動かすとき**：問い（`ask_ai`）と「続けて」だけ。決定の確定などは受信箱にたまり、次に頼んだときに一緒に渡る。動いている間に来た問いは、終わってから続けて渡す。ターミナルのエージェントが `pull --wait` で待っていれば、動かさない（そちらが受け取る）。10 分使わなければ閉じる。
- **答え**：エージェントが `note`（`replyTo`）で書く。書かずに終わった問いには、最後の道具のあとの文をサーバーが `note` にする。道具を 1 つも使わずに返した文（アカウントの確認・上限の知らせなど）は答えにせず、止まった理由として出す。何も言わずに終わったとき（agy は、操作を断られるとそうなる）も、そう知らせる。
- **していること**（`activity.ts`。`AgentView.log`）：考え・文・道具を、起きた順に。ronten の道具の中身（何を読んだか・書いた op ごとの 1 行・結果）は、サーバーが `/mcp` で実際に受けた呼び出しから書く（エージェントの知らせは形がばらばらで、欠けることもあるので、始まりと終わりだけに使う）。ほかの道具は、知らせの題・入力・結果をそのまま（見えない文字は見える形に。1 つの欄は 2,000 字まで）。終わっても、次に頼む・選び直す・クリアするまで残す。保存はしない（サーバーを止めると消える）。
- **会話**：1 つの案件に 1 つ。番号を `.ronten/agent.json` に覚え、サーバーを起動し直しても続きから（`session/resume` か `session/load`。できなければ新しく）。`clear_ai` で忘れる。
- **モデルと考える深さ**（`settings.ts`）：一覧は、エージェントが会話を始めたとき・設定を替えたときに出す設定項目（`configOptions` の `category` が `model`・`thought_level`）から読み、`session/set_config_option` で替える（pi は RPC の命令を同じ形に訳す）。ronten は名前も段階も持たない。深さの段階はモデルで変わるので、モデルを替えた応答で読み直す：選んだ深さが残っていればかけ直し、無ければそのモデルの既定にする（空の一覧は、深さの無いモデル）。替えたあとは、確認を求めるモードをかけ直す。選んだものは `agent.json` に覚え、起こすたびにモデル → 深さの順にかけ直す。かけられなければその選びを消し、頼まずに止める（料金や賢さの違うもので、黙って進めない）。選べるのは、動いていないときだけ。
- **道具**（`server/agent/tools.ts`。`POST /mcp`）：`ronten_guide`（SKILL.md・`references/`）・`digest`・`show`・`find`・`scan`・`next`・`apply`・`report`・`status`・`check`。中身は同じ名前の CLI と同じ。人の決める op は無い。JSON-RPC の受け答えは、ホストの MCP と同じ `shared/mcpRpc.ts`。
- **許可**（`permission.ts`。純粋）：ronten の道具・案件のファイルを読む → 聞かずに許す／書く・消す・移す・モードを変える → 聞かずに断る／ほか（コマンド・外のページ・案件の外を読む・知らないもの）→ 人に聞く（全文を見せ、見えない文字は `⟨U+202E⟩` の形に。「今回だけ」だけで、「いつも許可」は無い）。ronten の道具かは、題の文字でなく、エージェントが組んだ欄で見分ける（`profiles.ts` の `isRonten`）。
- **OS の制限**（`sandbox.ts`。macOS の Seatbelt）：書けるのはエージェント自身の置き場と一時フォルダだけで、案件のファイルにも `.ronten/` にも書けない。鍵の置き場（`~/.ssh`・`~/.aws`・`~/.gnupg`）と `server.json`・`agent.json` は読めない。許可の確認は、エージェントが聞いてきたときだけ働くので、こちらが最後の壁。かけられない OS では、聞かずに書く・案件の外を読むことのあるエージェント（omp・agy）を選べない。確認を出さずにすることがあるもの（agy・Grok の Web 検索など）は、選ぶときに見せる（`silent`）。Windows では動かさない。

| エージェント | 起こすもの | 書く前に聞いてくるようにする | 実測 |
|---|---|---|---|
| Claude Code | アダプター `claude-agent-acp` | モード `default`（初めは `auto`＝聞かない） | 答えまで |
| Codex | アダプター `codex-acp` | モード `read-only` | 答えまで |
| agy | `agy acp` | モード `default`。Web の検索と、利用者の設定によっては案件の外を読むのは聞かない | 答えまで |
| omp | `omp acp` | コマンドは聞く。ファイルは聞かない | 答えまで |
| OpenCode | `opencode acp` | 設定を環境変数で渡す（何もしないと聞かない） | 答えまで |
| pi | `pi --mode rpc` | 拡張が、道具の前に聞く（下） | 答えまで |
| Grok | `grok agent --no-leader stdio` | `_meta.yoloMode: false` | 答えまで |

**pi**（`server/agent/pi.ts`）は ACP を話さないので、接続の出入り口で RPC と訳す（`Dialect`）。pi には道具の前の確認も、HTTP の MCP の渡し口も無いので、起動のたびに小さな拡張（一時フォルダに書き、起動が済んだら消す）を読ませる：`POST /mcp` から ronten の道具を足し、**それ以外のすべての道具**（利用者の拡張が足したものも）の前に確認を出す。確認を先に置き、道具を足し終えた印（命令 `ronten-gate`）が無ければ動かさない。利用者の拡張の出した確認・選ぶ画面は、取りやめで返す。案件のフォルダの `.pi` は読ませない（`--no-approve`）。会話は `--session-id` で続きから。

起こすのは、この PC に入っているものだけ（`PATH` と、よくある置き場。アダプターは取りに行かず、入れ方を画面に出す）。モードを決められない・HTTP の MCP を使えない版は、動かさない。

## CLI

`node skills/ronten/ronten.js <command> [--root DIR] [オプション]`。`--root` を省くと、今のディレクトリから親へ `.ronten/` を探し、無ければ今のディレクトリ。出力は JSON 1 つ（例外：`help`・`version` はプレーンテキスト）。

- **引数**：コマンドごとに受けるオプションの表（下の表のとおり。`--root` はどのコマンドも）で、境界で一度だけ parse する。知らないオプション・そのコマンドで使わないオプション（`status --wait` など）・値の要るオプションの値が無い（次が `--…`）ものはエラー。値は `--名前 値` か `--名前=値`。短い形は `-h`・`-v`・`-o`。
- **受けるオプション**：`next`（`--limit`・`--path`・`--from`）・`find`（`--limit`・`--deleted`）・`pull`（`--wait`）・`report`（`--audience`・`-o`/`--out`）・`build`（`-o`/`--out`）・`open`（`--no-open`）。`host` はサブコマンドごと（`HOST_SUB_OPTIONS`。[CLI（ホスト型）](#cliホスト型)）。ほかのコマンドは `--root` だけ。`-h`/`--help`・`-v`/`--version` はどこにでも書ける。位置の引数は `show` の `<ID>` と、`open` の場所（ID か画面の名前。省ける）と、`find` の語（いくつでも。空白で区切った語と同じ）と、`host` のサブコマンド（`host key` はその下の `add`・`list`・`delete` と、`delete` のキーの ID）だけ。
- **失敗**：想定内の失敗（Error と、書けない・排他が取れない・ポートが使えないなどの Fault。Fault は `store/fault.ts`）は `{ok: false, errors: [...]}` と終了コード 1。想定していない例外（Defect）は `{ok: false, errors: ["内部エラー：…（ronten の不具合です。stderr のスタックを添えて知らせてください）"]}` と終了コード 2、スタックは stderr。
- **状態の版**：今の版より新しい `state.json` は「この ronten を新しくしてください」のエラー（[状態の版と移行](#状態の版と移行)）。

| コマンド | 内容 |
|---|---|
| `init` | `.ronten/config.json` の雛形と、空の状態（`emptyState`：名簿に `P-001`「私」だけ）を作る（あれば止まる） |
| `scan` | 資料を一覧にし、新しい・変わった・消えた資料を見つける。メッセージの根拠を今の版に合わせる（無ければ `outdated`） |
| `next [--limit N] [--path P [--from L]]` | 次に読む資料（行番号つき）。`settled` を先に、変わった資料は差分。`--path` は scan の資料だけ |
| `apply` | 標準入力の `ApplyInput`（`{ops, message?}`）を検査して書く。`{ok, round, changes}` |
| `pull [--wait SEC]` | 受信箱を 1 つの往復にし、まだ受け取っていない人の往復を digest にして返し、受け取り済みにする（`status: "new"` と往復・digest。無ければ `status: "none"`）。`--wait` は来るまで待つ（その間 `.ronten/ai-waiting` に pid を書き、画面の印が「AI 待機中」になる。受信箱の最後の操作から 2 秒静かになってから受け取る。時間切れは `status: "none"`） |
| `digest` | AI 向けの要約（`digest` に Markdown） |
| `show <ID>` | `I-`・`S-`・`P-`・`D-`・`A-` の 1 件を Markdown で（`{ok, url?, text}`。`A-` は本文まで。`url` は `find` と同じ） |
| `find <語…> [--limit N] [--deleted]` | 言葉で探す（[find](#find言葉で探す)）。`{ok, notice, words, total, hits}`（`notice` は `DATA_NOTICE`。画面のサーバーが動いていれば、当たったものに合言葉の無い `url`。`--limit` の既定は 20）。語が無ければエラー |
| `report [--audience team\|client\|ai] [-o FILE]` | 案件のまとめ（要件定義書）。既定 `ai`。`-o` を省くと `{ok, text}`、書けば `{ok, file}`。書くのは利用者が指定した場所だけ |
| `status` | 件数（資料・人・論点・スレッド・決定・あなたの確認・受信箱・Markdown にした資料 `materials: {total, edited}` など）と、動いているサーバー |
| `check` | 整合の検査（`{ok, warnings}`）。エラー：参照の実在（スレッドの論点と相手・メッセージのスレッドと論点と発言者と問い・決定の論点とスレッドとメッセージと合意と置き換え・結論の決定と合意・関連の相手）・ID と採番（6 種類）・要件の番号の重複・根拠の元の資料の実在・往復の記録の番号。資料（`A-…`）：エラーは論点が無い・閉じている・メッセージの資料が無い・もとにしたもの（`basis`）の発言・決定・資料が無い（自分自身も）・添付先（`attached`）が無い・発言でない。注意は AI がまとめた資料にもとにしたものが無い・元のファイルが無い・本文のファイルが無い・本文がファイルで直された |
| `build [-o FILE]` | 見るだけの単体 HTML（既定 `.ronten/board.html`） |
| `open [ID\|画面] [--no-open]` | 画面のサーバーを裏で起動し、ブラウザで開いて、合言葉つきの URL を返す。場所（[画面の場所と URL](#画面の場所と-url)）を書けばそこを開く。開けない ID は、サーバーを起こさず・ブラウザを開かずに理由のエラー |
| `stop` | サーバーを止める |
| `serve` | サーバーを前で動かす（`open` が使う） |
| `host <サブコマンド>` | ホスト型（[CLI（ホスト型）](#cliホスト型)）：`init`・`deploy`・`dev`・`publish`・`pull`・`status`・`key add｜list｜delete` |
| `version` / `help` | 版・使い方（`-v`・`-h` でも）。プレーンテキスト（JSON ではない） |

## ホスト型（Cloudflare Workers）

チームで同じ案件を見て、人の op をするための共有の写し（[SPEC の F102〜F106・F109](../SPEC.md#ホスト型チームで共有する)・[判断 29](decisions.md#29-ホスト型--手元が正本でチームは共有の写しに人の-op-を積む)）。**正本は手元の `.ronten/`**。手元が `host publish` で写しを置き、ホストは画面の人の op（`ask_ai` を除く）と、MCP（write のキー）のリモートの AI の op（資料のファイルの照合が要るものを除く）を受けて写しに適用して列に積み、手元が `host pull` で列を取り込む。手元の AI は、取り込んだ人の op を今までどおり `pull` で受け取る（リモートの AI の op は、手元の AI の往復として記録される）。

```mermaid
flowchart LR
  L[手元 .ronten/<br/>正本・AI の往復] -->|host publish：状態・設定・資料の本文| H[ホストの写し<br/>Worker＋Durable Object]
  T[チーム（社内の人）<br/>ブラウザ] -->|人の op（AI との会話の op を除く）| H
  H -->|host pull：op の列（by・created）| L
  A[リモートの AI（MCP）] -->|読む・pull／write のキーは AI の op（apply）| H
```

### 構成（ホスト型）

| 場所 | 中身 |
|---|---|
| `app/src/shared/host/` | 純粋（node なし）。ポート `HostStore`（`ports.ts`）・ユースケース（`core.ts`：`publishCopy`・`applyHostOp`・`applyHostAiInput`・`pullOnHost`・`hostOps`・`ackOps`・`hostStatus`・`hostView`。書き込みは `serial` で 1 つずつ）・ID の付け替え（`sync.ts`）・HTTP の形（`wire.ts`）・認証（`users.ts`・`access-jwt.ts`・`auth-setting.ts`・`throttle.ts`）・API キー（`keys.ts`）・MCP（`mcp.ts`。digest・status・check は手元と同じ `shared` の `buildDigest`・`statusCounts`・`checkState`）・テストのメモリの保存（`memory.ts`）。資料の本文のハッシュは純 JS の `shared/sha256.ts`（store の `materialHash` と同じ 16 進） |
| `app/src/host/` | Hono のアプリ（`app.ts` の `createHostApp(deps)`。Workers でも Node でも動く）・Durable Object（`durable-object.ts`。アプリ全体がこの中で動く）とその保存（`durable-store.ts`）・Worker の入口（`worker.ts`。すべての要求を名前 `ronten` の 1 つの Durable Object に渡す）・Access の公開鍵の取得（`access-keys.ts`）・`wrangler.template.jsonc` |
| `app/src/server/hostDev.ts` | 同じアプリを Node で 127.0.0.1 に動かす（`host dev`）。保存は `<dir>/host.json`（メモリの `HostStore` を、書くたびに一時ファイル → rename で書き出す） |
| `app/scripts/build-host.ts` | `skills/ronten/host/` に `worker.js`（esbuild で 1 つの ESM。`node:*` を含まない）・`wrangler.template.jsonc`・`THIRD-PARTY-LICENSES.txt` |

`app/test/architecture.test.ts` が、`host` は `shared` だけに依り（`store`・`server`・`cli`・`web` に依らない）、`node:*` を使わないこと、`server` だけが `host` に依ってよいことを確かめる。

**Cloudflare の設定**（`wrangler.template.jsonc` → `.ronten/host/wrangler.jsonc`）：Worker 1 つ＝案件 1 つ（案件ごとに 1 回デプロイ）。`main: worker.js`。`assets`（`public/`・バインディング `ASSETS`・`run_worker_first: true`＝すべての要求を先に Worker が受ける）・`durable_objects`（バインディング `HOST`・クラス `RontenHostDurableObject`）・`migrations`（`new_sqlite_classes`）。`vars`（秘密ではない）：`RONTEN_AUTH`（`basic`｜`access`）・`RONTEN_ACCESS_TEAM`・`RONTEN_ACCESS_AUD`。シークレット：`RONTEN_USERS`（入れる人の名簿）。`HOST` が無ければ、すべて 503。

### 保存（Durable Object）

書き手は Durable Object の 1 つ（手元の「状態の書き手は 1 か所」と同じ）。中のストレージ（SQLite のキーと値）に置く。D1 は使わない（デプロイで `d1 create` の出力を読む手間をなくす）。

| キー | 中身 |
|---|---|
| `meta` | `{publishedAt, revision, seq, acked}`（`seq` は受けた op の最後の番号、`acked` は手元が取り込んだと知らせた番号。`seq − acked` が未取り込み） |
| `copy`・`copy:<i>` | 写し（状態と設定の JSON）。1 つの値は 2MB までなので、1MB ごと（UTF-16 で 512K 字。サロゲートの対の間では切らない）の塊に分ける |
| `mat:<ID>`・`matc:<ID>:<i>` | 資料の本文（ハッシュ・行数と、塊） |
| `op:<seq 15 桁>` | ホストで受けた op の列の 1 件（`HostOpEntry`：人の op は `{seq, at, by, kind: "human", op, created}`、MCP の AI の op は `{seq, at, by: キーの名前, kind: "ai", input: ApplyInput, created}`。`kind` の無い項目は人の op として読む）。手元が取り込んで ack した分は消す |
| `key:<ID>` | API キー（名前・秘密の SHA-256・頭の 10 字・scope（`read`｜`write`）・作った時刻・期限・最後に使った時刻）。平文は置かない |
| `att:<キー>` | 総当たり対策の試行の時刻（キーは用途と IP の SHA-256。IP そのものは置かない） |

1 回の書き込み（`HostWrite`）は全部か無しか：先に要るものを読み、そのあと `await` を挟まずに書き・消す（Durable Object がその間の書き込みを 1 つにまとめる）。

### 認証（ホスト型）

**社内の人だけ**。どの経路も（画面・`/api/*`・`/api/host/*`・`/assets/*`）社内の人の認証が要る。MCP（`/mcp`）だけは API キーで、Basic・Access は受けない。

| `RONTEN_AUTH` | 照合 | `RONTEN_USERS`（1 行 1 つ。空の行と `#` の行は読まない） |
|---|---|---|
| `basic`（既定） | `Authorization: Basic`。全員と同じ手間で比べる（定数時間）。失敗は IP ごとに数え、10 分に 20 回で 429（`retry-after: 600`）。失敗は 401（`WWW-Authenticate: Basic realm="ronten"`） | `名前:パスワード` か `名前:sha256=<パスワードの SHA-256 の 16 進 64 桁>` |
| `access` | Cloudflare Access の JWT（ヘッダー `Cf-Access-Jwt-Assertion`、無ければ Cookie `CF_Authorization`）を、`https://<チーム>.cloudflareaccess.com/cdn-cgi/access/certs` の公開鍵で検証してから（`RONTEN_ACCESS_TEAM`・`RONTEN_ACCESS_AUD`。鍵は 1 時間キャッシュ）、名簿と照らす。検証に通らなければ 401、名簿に無ければ 403。鍵が取れなければ 503 | メールアドレス（人）か `token:<クライアント ID>`（サービストークン。手元の CLI 用）。大文字小文字は区別しない |

- 設定が欠けている・読めない（名簿が 0 人・`RONTEN_AUTH` が違う・Access のチーム名や AUD が無い）ときは、すべての経路が 503（理由は 1 行。秘密は含めない）。
- 画面の op の `by`（受けた人）は、Basic のユーザー名か、Access のメールアドレス（サービストークンなら `token:<ID>`）。
- `host dev` も同じ照合（環境変数 `RONTEN_AUTH`・`RONTEN_USERS`・`RONTEN_ACCESS_TEAM`・`RONTEN_ACCESS_AUD`。試すための `RONTEN_ACCESS_JWKS_FILE` は Node だけ）。

### HTTP（ホスト型）

**守り**：どの応答にも `Cache-Control: no-store`（`/assets/*` は `private, max-age=3600`）・`X-Content-Type-Options: nosniff`・`Referrer-Policy: same-origin`。画面は CSP（`default-src 'none'`・スクリプトとスタイルは自分と埋め込み・通信は同じオリジンだけ・`frame-ancestors 'none'`）。GET 以外は、`Origin` があれば同じオリジンだけ（違えば 403）、`/api/` は `X-Requested-With: ronten` も要る（無ければ 403）。本文は上限まで流れで読み、超えたら 413（op と MCP 1MB・publish 64MB・ほか 256KB）。想定していない例外は 500（詳細は出さない）。

| 経路 | 中身 |
|---|---|
| `GET /` | 画面（`mode: "host"`。[ホストの画面](#ホストの画面mode-host)）。まだ写しが無ければ 404「まだ写しがありません（手元で ronten host publish）」 |
| `GET /api/state` | `View`（`host` 欄つき） |
| `POST /api/op` | `HumanOp`（`ask_ai`・`clear_ai`・`unclear_ai` は 400「ホストでは … を受けません（AI との会話は手元で）」）。写しに適用して列に積む → `{ok: true, changes, view}`。失敗は 400 `{ok: false, errors}` |
| `GET /api/material/:id` | `{ok: true, text}`（資料の本文） |
| `GET /api/whoami` | `{ok: true, user}` |
| `GET /assets/:file` | 画面の重い部品（手元のサーバーと同じ名前と拡張子の決まり） |
| `GET /api/host/status` | `{version, publishedAt, revision, pending}`（`version` はホストが読める状態の版） |
| `GET /api/host/ops?after=<seq>` | `{ops: [{seq, at, by, kind, op｜input, created}]}`（`after` より後。`kind` は `human`（画面の人の op。`op`）か `ai`（MCP の AI の op の列。`input`）。`created` はその項目で写しに新しくできた ID の種類ごとの列） |
| `POST /api/host/publish` | `{through, version, state, config, materials: {ID: 本文}}` → `{ok: true, revision, publishedAt}`。`version` がホストの版と違えば 409 `{ok: false, kind: "version", errors}`。`through` より後の op がホストに残っていれば 409 `{ok: false, kind: "pending", errors}`。状態の形を parse してから、写し・資料の本文を差し替え、`through` までの op を列から消す（`seq` は `through` より小さくしない） |

**写す状態**（`shared/host/copy.ts` の `hostCopyOf`。`host publish` が送る前に）：AI との会話を外す。人の問い（`ask`）とその答え（問いへの `note`）・受信箱の `ask_ai`・`clear_ai`・`unclear_ai`・区切り（`aiCleared`）を写さず、外したものを指す参照（資料の `basis.messages`・`attached`、ほかの文の `replyTo`）からも外す。採番は変えない。ホストの画面のベル・MCP の digest・`find`・`show` にも出ない（AI との会話は手元だけ）。資料の `basis.messages` から外した数は、資料ごとに `conversationBasis`（資料 ID → 数）として publish の本文で送り、写しと一緒に置く（`HostCopy.conversationBasis`。前の版の CLI・写しは空）。ホストの view は `ViewMaterial.conversationBasis` に入れ（手元は 0）、画面の「もとにしたもの」・MCP の `show` は「AI との会話 n 件（ホストには出さない）」と示し、`check` は会話だけをもとにしたまとめに「もとにしたものがありません」と言わない。ホストの AI が `update_material` で `basis` を書き直した資料は、数を消す（basis は置き換え）。
| `POST /api/host/ack` | `{through}` → `{ok: true, pending}`（`through` までを列から消す） |
| `POST /api/host/keys`・`GET /api/host/keys`・`DELETE /api/host/keys/:id` | API キーを作る（`{name, scope?: "read"｜"write"（既定 read）, expiresAt?}` → `{ok: true, key, secret}`。秘密はこの応答だけ。50 個まで）・一覧（`{keys}`。秘密・ハッシュは含まない）・消す（すぐ使えなくなる） |
| `POST /mcp` | MCP（下） |

ホストの写しが古い版（ホストを新しくしたあと）なら、画面・`/api/state` は 409「手元から ronten host publish し直す」。

### MCP（リモートの AI）

`POST /mcp`。Streamable HTTP の、ステートレスで JSON を返す形（SSE は使わない）。自前の JSON-RPC 2.0（`initialize`・`ping`・`tools/list`・`tools/call`。プロトコルの版は `2025-11-25`・`2025-06-18`・`2025-03-26`）。リモートの AI が写しを読み、write のキーなら **AI の op だけ**を写しに書く（oshiete と同じ「ホストに MCP、リモートで操作」）。**人の決める op（確定・却下・取り消し・人の発言・メモなど人の op 全部）は出さない**（土台 B。[判断 29 のその後](decisions.md#29-ホスト型--手元が正本でチームは共有の写しに人の-op-を積む)）。正本は手元のままで、書いた op は手元が `host pull` で取り込む。

- **認証**：`Authorization: Bearer rtk_…`（API キー。`rtk_` ＋ 32 バイトの乱数の base64url。保存は SHA-256 だけ。期限つきか無期限）。無い・不正・期限切れ・削除済みは区別せず 401。失敗は IP ごとに 10 分に 20 回まで、通ったキーは 1 分に 120 回まで（超えたら 429）。キーでは `/api/host/*`・画面に入れない。
- **権限**（キーの `scope`）：`read`＝下の `ronten_apply` の外の全部、`write`＝それと `ronten_apply`。read のキーの `tools/list` には `ronten_apply` を出さず、呼ぶと `isError`（「write のキー（`host key add --scope write`）が要ります」）。
- **ツール**（答えの先頭に `DATA_NOTICE`。写しを変えないものは `readOnlyHint`）：

| ツール | 権限 | 中身 |
|---|---|---|
| `ronten_digest` | read | 写しの [digest](#digestai-が読む要約)（手元の `digest` と同じ）。最初に読む |
| `ronten_pull` | read | 写しの受信箱（ホストの画面の人の op と、publish したときの手元の受信箱）を 1 つの往復にして、その digest（「人の新しい往復」つき）を返す。空なら「人の新しい往復はありません」。待たない（`--wait` は無い。待つなら呼ぶ側が間をあける）。写しを変える（`readOnlyHint` でない） |
| `ronten_list_issues` | read | 開いている論点の一覧（ID・題・章・結論の状態・スレッドと決定の数・`url`） |
| `ronten_find` | read | 言葉で探す（`query`・`limit`・`deleted`。[find](#find言葉で探す) と同じ。`url` はホストの画面） |
| `ronten_show` | read | 1 件を Markdown で（`id`：`I-`・`S-`・`P-`・`D-`・`A-`。[show](#show1-件を全部読む) と同じ。先頭に「画面で開く：URL」） |
| `ronten_report` | read | 要件定義書（`audience`：`team`・`client`・`ai`（既定）） |
| `ronten_read_material` | read | 資料の本文（`id`） |
| `ronten_status` | read | 件数（手元の `status` と同じ `statusCounts`。サーバーの欄は無い）と `host: {publishedAt, revision, pending}` |
| `ronten_check` | read | 写しの整合の検査（手元の `check` と同じ `checkState`。資料のファイルの実在と往復の記録はホストに無いので省く。手元の `check` で） |
| `ronten_apply` | write | AI の op の列（`{ops, message?}`。手元の `apply` の標準入力と同じ `ApplyInput`。`inputSchema` はその JSON Schema）を写しに適用する（全部を検査してから書く）→ `{round, changes, next}`。列に `kind: "ai"`・`by: キーの名前` で 1 件積む |

- **ホストでは適用しない AI の op**（`ronten_apply` のエラー「ホストでは資料のファイルを照合できません。手元の AI（ronten apply）で取り込んでください」。何も書かない）：`ingest` の `thread.path`・発言の `lines`・`path` のある既存のスレッドへの取り込み（照合で止まる）・`add_material`／`update_material` の `from.path`。`path` の無いスレッド（Slack・メール・Backlog の貼り付け）の `ingest` と、`from.note` の資料は通す。`mark_read` の「今の版」は写しの資料の一覧のハッシュ（最後に scan した版。手元で取り込むときに手元のファイルで確かめ直す）。
- **往復の記録**：ホストの写しには往復を記録しない（往復の番号は写しの中で進むが、publish で手元の状態に置き換わる）。`ronten_pull` も写しの受信箱を空にするだけで、列には積まない（人の op は列の `kind: "human"` で手元に届き、手元の受信箱から手元の AI にも届く）。`ronten_apply` の op は、手元が取り込むときに手元の AI の往復として記録する（下の[取り込み](#取り込みと-id-の付け替え)）。
- プロトコルの誤りは JSON-RPC の error、業務の失敗（見つからない・まだ写しが無い・通らない op・権限）はツールの結果（`isError`）。写しはホストのもの（チームの op が入った今）で、手元とは取り込むまで違いうる。

### 取り込みと ID の付け替え

ホストの写しと手元の状態は、同じ採番から別々に進む（手元の AI が `apply` で足し、ホストでチームが `add_issue` などで足す）ので、ホストでできた ID と、手元で同じ op を適用してできた ID は違いうる。

- **ホスト**（`applyHostOp`・`applyHostAiInput`）：op（AI の op は列ごと）を写しに適用し、その項目で新しくできた ID を種類ごとに作った順で `created` に記録して列に積む（`createdIds(before, after)`）。
- **手元**（`host pull`。`store/host.ts` の `importHostOps`）：排他の中で、`pulled` より後の項目を `seq` の順に 1 件ずつ、**受けた時刻（`at`）で**適用する。排他の中で接続先（`url`）と取り込み済みの番号（`pulled`）が、項目を取ってきたときと同じかを確かめる（違えば何も書かずに、やり直すよう促すエラー）。適用する前に、項目の**参照の欄**（op の種類ごとの表。人の op・AI の op。配列・入れ子も）のうち、前の項目の写しの ID と完全に一致するものを手元の ID に置き換える（`remapIds`。本文・題・理由・出どころの印・`@ref` は触らない。op を足すと表が型で網羅を求める）。孤児の ID（対にならなかった写しの ID）を指す項目の検出も、同じ参照の欄だけを見る（`referencedIds`）。適用したら、写しの `created` と手元でできた ID を種類ごとに順に対にして対応に足す（`idMap`）。
  - `kind: "human"`：**受けた人（`by`）の人の op として**適用する（受信箱に `by` つきで積まれる）。
  - `kind: "ai"`：**手元の AI の op として**、手元の `apply` と同じ文脈（資料の照合・資料の本文のファイル。同じ取り込みで前の項目が書く資料の本文はその本文）で適用し、手元の AI の往復として記録する（`by: "ai"`・`at` はホストで受けた時刻・`message` は「（<キーの名前>・ホストの MCP で）」＋ AI の一言）。`mark_read` は読み終えた版の本文も残す。受信箱には入れない。
- **飛ばす**（`skipped`：`{seq, kind, op, by, reason}`。`op` は op の種類、AI の列は種類を「・」でつないだもの）：ホストで受けない op（`ask_ai`）・手元で通らない項目（手元で先に消した・確定した、など。理由は適用の失敗の文。AI の列は 1 つでも通らなければ列ごと）。飛ばした項目が写しで作った ID・対にならなかった ID を指す後ろの項目も飛ばす（「飛ばした op で作られた I-003 を指しています」）。飛ばしても `pulled` は進める（同じ項目を何度も試さない）。
- **1 つのコミット**：適用した op（状態・資料の本文・AI の往復の記録・読み終えた版の本文）と `host.json` の `pulled` を、1 つの[コミット](#書き込みコミット)で書く（二重に取り込まない）。そのあとホストに `ack`（失敗は注意だけ。次の `pull` で取り直せる）。
- **publish**（`host publish`）：先に上の取り込みをしてから、手元の状態・設定・資料の本文（本文のファイルがあるものだけ）を `through=pulled` で送る。409 pending（その間にホストで op が増えた）なら取り込みからやり直す（3 回まで）。409 version なら止めて、`host init --force` と `host deploy` でホストを新しくするよう促す。写しは丸ごと差し替わるので、ホストの写しは publish の直後に手元と同じになる。

### CLI（ホスト型）

`node skills/ronten/ronten.js host <サブコマンド> [--root DIR] [オプション]`。出力は JSON 1 つ（`host dev` は動き始めた JSON を 1 行出し、Ctrl-C まで返らない）。サブコマンドごとに受けるオプションの表（`HOST_SUB_OPTIONS`）で検査する。**秘密（パスワード・トークン・API キー・名簿）は出力に出さない**。

| サブコマンド | 内容 |
|---|---|
| `init [--name WORKER] [--force]` | `.ronten/host/` に `worker.js`・`public/`（`skills/ronten/public/` の写し）・`wrangler.jsonc`（Worker の名前を入れる。既定は `ronten-<フォルダ名>`）・`.gitignore` を作る。`{ok, dir, name, files, kept, next}`。既にあれば止まる。`--force` は `worker.js`・`public/` を新しい版にし、`wrangler.jsonc`・`.gitignore` は残す |
| `deploy [--auth basic\|access] [--access-team TEAM] [--access-aud AUD] [--users-file FILE] [--dry-run]` | `.ronten/host/` で `npx --yes wrangler deploy` → （名簿を渡したとき）`npx --yes wrangler secret put RONTEN_USERS`（名簿は標準入力で渡す）。名簿は `--users-file` か環境変数 `RONTEN_USERS`。何かを書く前に、方式・チーム名・AUD・名簿の行をすべて検査する。方式を切り替えるときは名簿が要る。`--auth access` はチーム名が要り、AUD は 1 回目は省ける（Access のアプリケーションはデプロイした URL が無いと作れない。省くと AUD を渡すまで 503）。`vars` を変えるときは `wrangler.jsonc` を組み直す（コメントは消え、`warnings` に出る）。デプロイの出力から `https://….workers.dev` を読めれば `.ronten/host.json` に書く。`{ok, dir, url, auth, done, notes, warnings, next}`。`--dry-run` は `{ok, dryRun, cwd, auth, commands, notes, warnings}`（何も実行しない）。wrangler の失敗は、秘密を `***` に伏せた最後の 12 行 |
| `dev [--port N]` | 手元のホスト（既定のポート 8787。127.0.0.1 だけ。置き場 `.ronten/host-dev/`）。環境変数 `RONTEN_USERS`（要る）・`RONTEN_AUTH` ほか。`{ok, url, auth, dir, note, next}` |
| `publish [--url URL] [--auth basic\|access]` | 取り込んでから写す（上）。`{ok, url, revision, publishedAt, pulled, applied, skipped, warnings}` |
| `pull [--url URL] [--auth basic\|access]` | 取り込む（上）。`{ok, url, applied: [{seq, kind, by, change, round?}], skipped: [{seq, kind, op, by, reason}], pulled, warnings, next?}`（`round` は AI の項目の手元の往復の番号。`next` は人の op を取り込んだときだけ） |
| `status [--url URL] [--auth basic\|access]` | `{ok, url, auth, pulled, host: {version, publishedAt, revision, pending}, warnings?}`（ホストの版が手元と違えば `warnings`） |
| `key add --name NAME [--scope read\|write] [--days N \| --expires ISO] --out FILE [--force]`・`key list`・`key delete <ID>` | MCP の API キー。期限は `--days`（今から 1〜3650 日）か `--expires`（未来の ISO 8601 の時刻）。どちらも無ければ無期限（出力に `unlimited: true`）。両方・範囲外・過去・形の違いは、キーを作らずに失敗。`list` の各キーに `expiresAt` と `status`（`active`・`expired`）。`--scope` は `read`（既定。読むツールだけ）か `write`（AI の op も書ける）。`--name` はホストの MCP で書いた op の「だれ」（往復の記録に残る）。`add` は秘密を `--out` のファイル（権限 600。既にあれば `--force` なしで失敗。キーを作る前に確かめる）にだけ書き、`{ok, key, out, note}`（秘密を含まない）。`list` は `{ok, total, keys}`、`delete` は `{ok, id, note}`。`--url`・`--auth` も受ける |。`--out` のファイルは、ホストでキーを作る前に 600 で確保する（書けない置き場ならキーを作らずに失敗。作ったあとに書けなければ、ホストのキーを消してから失敗）

- **接続先**：`--url`（`https://`。`http://` は 127.0.0.1・localhost だけ。ユーザー名・パスワードを URL に入れない）・`--auth` か `.ronten/host.json`。変われば `host.json` に書く。
- **証明は環境変数だけ**（保存しない）：`basic` は `RONTEN_HOST_USER`・`RONTEN_HOST_PASSWORD`、`access` は `RONTEN_HOST_ACCESS_CLIENT_ID`・`RONTEN_HOST_ACCESS_CLIENT_SECRET`（サービストークン。`CF-Access-Client-Id`・`CF-Access-Client-Secret` のヘッダーで送る）。
- **失敗**：`{ok: false, errors}`・終了コード 1。HTTP の状態ごとに案内を添える（401 は証明を確かめる・403 は許されていない・404 はホストを新しく・429 は 10 分待つ・503 は `host deploy` で名簿・Access の設定）。

## 0.1 からの移行（版 9 → 10）

`store/migrate/to02.ts`（`upgradeState` の版の表から呼ぶ）。実物の例は `app/test/fixtures/state-v9.json`。

| 0.1 | 0.2 |
|---|---|
| 確認先の名前（確認事項の確認先・回答の相手・決まりの合意の相手） | 人。`P-001`「私」（`me`）のほか、`社内` は `us`、ほかは `client` |
| 論点 | 論点。閉じていないものは `open`（保留も `open`）、タグの先頭を章に。まとめた論点は `closed`・`mergedInto`。結論は文・状態・`decidedAt` を移し、`agreed` はその論点の有効な決まりの合意先の人、`decisions` はその論点の有効な決まり |
| 確認事項（隠していないもの） | スレッド 1 つ（`key` は `ronten:K-0001`・経路 `other`・`label` は確認事項の ID・`about` は文の頭 60 字・相手は確認先の人・決着した・やめたものは `settled`・`reviewedAt` は移行の時刻） |
| 質問の文・案と回答 | 送った質問は質問の文（案の文があればそれ）をあなたの `said`、送っていなければ案の文を AI の `draft`。回答は確認先の人の `said`（`key` は回答の ID。資料の根拠なら `evidence`） |
| 決まり | 決定。案の行は、結論が案の論点なら `proposed`、ほかは捨てる。区分は 確定・今回対応 → 今回対応、進める前提 → 前提、次期 → 次期、拒否 → 対象外、ほか → 今回対応。`agreed` は合意先の人（無ければ `P-001`）。論点の無い決まりは「その他の決まり（0.1 から）」の論点を 1 つ作って入れる。有効なものには確定した順に要件の番号 |
| 依頼と答え | スレッドの外の `ask`（答えは `note` の `replyTo`） |
| AI のメッセージ（ベル） | スレッドの外の `note` |
| あらすじ | きょうの報告（`brief`） |
| 論点の関連（`links`：relates・conflicts・supersedes） | 論点の関連（conflicts → `relates`。閉じた論点・消えた論点への関連は捨てる） |
| 論点のメモ（`issues[].memos` の `{id, at, text}`） | 移した先の論点のメモ（スレッドの外の `memo`・`by` はあなた・`author: human`・`at` はメモの時刻。まとめた論点のメモはまとめ先へ。書いた順。空の文は捨てる） |
| 取り込み・ルール・札・タグ・相手に出す文 | 捨てる |

受信箱は空にする（前の版の人の op は渡せない）。`seq` は数え直す（`round` と `issue` は引き継ぐ）。
