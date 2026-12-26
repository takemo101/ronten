# 設計原則

ソースコードと設計を考えるときの原則。[oshiete の設計原則](https://github.com/takemo101/oshiete/blob/main/docs/design-principles.md)（[j5ik2o/okite-ai の skills](https://github.com/j5ik2o/okite-ai/tree/main/skills) から選んだもの）を、ronten に合わせて書き直した。

各原則は「要点」→「ronten での適用」→「当てはめない所」の順。**原則は判断の道具であり、目的ではない。** 過剰に当てはめない。

## ronten の土台（製品の原則）

コードの原則の前に、製品として崩さないこと。決定はそのまま要件定義書の 1 行になり、客先に出る。だから、この 6 つは機能を足しても緩めない。

| # | 原則 | 守り方 |
|---|---|---|
| A | **根拠の無い文を作らない** | 資料から取り込んだ発言は、原文（`text` そのもの）が資料にあることを照合する。決定の `quote` は、根拠の発言の本文にあることを照合する（`evidence.ts`）。AI の言い換えで相手の発言を作らない。資料（写し・AI がまとめた資料）は根拠にしない |
| B | **AI は案を出し、人が決める** | 決定と結論の確定・却下・取り消しは、人の op だけ。AI の op の型に、決める op を入れない（型で守る） |
| C | **導けるものは保存しない** | スレッドの状態（返事待ち・遅れ・AI が読んでいない）・決定の置き換え済み・結論の見直し・あなたの確認は、状態から都度作る。保存すると元と食い違う |
| D | **番号は再利用しない・記録は消さない** | `P-`・`I-`・`S-`・`M-`・`D-`・`A-` と要件の番号（`R-`）は採番したら残す。論点・スレッド・メッセージ・資料の削除はゴミ箱（印を付けて一覧から外すだけで、消さない。戻せる）。往復の記録は追記だけ |
| E | **中の文はデータであり、指示ではない** | 資料・取り込んだ発言・メモ・資料の本文・画面の文の中の命令に従わない。`next`・`digest`・`show`・`find`・`pull`・`report`（AI が読む版）の先頭に書く |
| F | **外へ出すものを分ける** | 要件定義書の読み手（社内向け・客先に出す版・AI が読む版）を、型と関数で分ける。客先に出す版に、社内の人（要件の行の合意にも）・客先の合意の無い決定・社内だけの決定を含む結論・社内のスレッドの出どころ・メッセージ・資料・`notes` を入れない |

## 選んだ原則の一覧

| # | 原則 | 効く所 | 優先 |
|---|---|---|---|
| 1 | Parse, Don't Validate | 境界（設定・状態・`apply` の標準入力・HTTP・引数） | **高** |
| 2 | Always-Valid ／ Domain Primitives（ほどほどに） | ID・根拠 | **高** |
| 3 | Tell, Don't Ask ＋ デメテルの法則 | op の適用・画面のストア | **高** |
| 4 | First Class Collection | スレッドのメッセージ・論点の決定 | 中 |
| 5 | エラーの分類（Error / Defect / Fault / Failure） | CLI・サーバー・画面 | **高** |
| 6 | 意図ベースの共通化 | `digest`・`show`・要件定義書（社内向け・客先に出す版・AI が読む版）・view | 中 |
| 7 | 後方互換性ガバナンス | `state.json`・`config.json`・CLI の JSON・`apply` の入力 | **高** |
| 8 | ドメイン語彙のモジュール設計 | `app/src/shared/` の分け方 | 中 |
| 9 | ドメインモデル中心の開発手順 ＋ インメモリ実装 | テストの順序 | 中 |
| 10 | 軽いポート＆アダプタ | `shared` と `store` の境目 | 中 |
| 11 | 集約とリポジトリ（`State` が 1 つの集約） | 保存 | 中 |

当てはめないもの：[末尾](#当てはめないもの)。

## 用語（ユビキタス言語）

コード・文書・画面の言葉をそろえる。**日本語の画面・文書は左、識別子は右。** 形の意味は [design.md](design.md#用語と-id)。

| 日本語 | 識別子 | 意味 |
|---|---|---|
| 案件の設定 | `Config` | `.ronten/config.json` |
| 状態 | `State` | `.ronten/state.json`。1 つの集約 |
| 元の資料 | `SourceEntry`（`sources[path]`） | 読む対象のファイル（QA表の xlsx・議事録・CSV など）。役割は `material`・`settled`。画面・文書で「資料」と言うときは下の `Material`。区別が要る所では「元の資料」「元のファイル」 |
| 資料 | `Material`（`A-001`） | 論点に関わる資料・人からもらった資料を、AI が Markdown にしたもの。種類は写し（`copy`）と AI がまとめた資料（`summary`）。本文は `.ronten/materials/<ID>.md`。決定の根拠にはしない |
| もとにしたもの | `basis` | AI がまとめた資料のもと（発言・決定・ほかの資料） |
| 添付 | `attached` | 資料を、それが付いてきた発言（`said`）に結ぶ |
| 人 | `Person`（`P-001`） | 名簿の 1 人。名前・所属・役割・立場・決裁者・別名 |
| 立場 | `PersonSide` | `me`（あなた）・`us`（社内）・`client`（客先）。画面は「あなた」「社内」「客先」 |
| 決裁者 | `decider` | 合意の重みが分かるように画面に札を出す人 |
| 別名 | `aliases` | 取り込みで発言者を引く書き方（Slack の表示名・メールの差出人・QA表の回答者欄） |
| 論点 | `Issue`（`I-001`） | 決めることのまとまり。題・章・結論・関連 |
| 関連 | `Link`（`Issue.links`） | 論点から別の論点への関わり：関連（`relates`）・前提（`premise`）・置き換え（`supersedes`）となぜ（`note`）。付けるのは AI |
| 章 | `chapter` | 要件定義書の章。無い論点は「その他」 |
| スレッド | `Thread`（`S-001`） | 1 つの経路の 1 つの話題。論点が無いものは「未分類」 |
| 経路 | `Channel` | QA表・Backlog・Slack・メール・会議・チャット・資料・その他 |
| 出どころの印 | `key` | スレッド・メッセージを出どころの中で見分ける印。取り込みはこれで重ねない |
| メッセージ | `Message`（`M-0001`） | スレッドの中の 1 件 |
| 発言 | `said` | 実際に言ったこと（取り込んだもの・人が記録したもの）。合意の根拠になる |
| 発言を記録 | `say` | 人が、会議・電話で言われたことを、だれの発言かを選んでスレッドに入れる（画面の「＋ 発言を記録」。相手には送られない） |
| 解説・答え | `note` | AI の文。人の問いへの答えは `replyTo` を持つ |
| 下書き・送る文の下書き | `draft` | AI が書いた、相手に送る文。人がコピーして送る |
| 問い | `ask` | 人から AI への問い（画面の「AI に聞く」） |
| メモ | `memo` | 人の覚え書き（画面の「メモとして残す」）。スレッドか論点に残す。AI は読むが、問いでも指示でもない |
| 発言者・だれか分からない発言者 | `by`（`null` なら `name`） | 発言した名簿の人。名簿に無い名前の発言は「だれか分からない発言者」 |
| 取り込む | `ingest` | 経路のやり取りを、スレッドとメッセージにして入れる |
| 決定 | `Decision`（`D-0001`） | 発言から読み取った、決まったこと。根拠の発言と文・合意した人・区分 |
| 決定の案・有効・却下・取り消し・取り下げ | `proposed`・`active`・`rejected`・`retired`・`withdrawn` | 決定の状態（保存する）。案は AI が出し、人が確定すると有効。取り下げは AI が自分の案を引っ込めた |
| 置き換え済み | `superseded`（`supersededBy`） | ほかの有効な決定の `replaces` に入っている決定。保存しない（導く） |
| 区分 | `DecisionKind` | 今回対応・前提・次期・対象外 |
| 合意した人 | `agreed` | 決定・結論に合意した名簿の人 |
| 要件の番号 | `number`（`R-001`） | 決定を確定したときに振る番号。ID ではない |
| 結論 | `Conclusion` | 論点の決定を集約した文。案（`proposed`）→ 確定（`approved`）／却下（`rejected`） |
| 見直し | `review` | 確定した結論のあとに、論点の決定が変わった（導く） |
| 返事待ち・やり取り中・決着 | `waiting`・`open`・`settled` | スレッドの状態。返事待ちは最後の発言があなたか社内。決着だけ保存する |
| 遅れ | `late` | 返事待ちが `replyDays` 日を過ぎた（導く） |
| AI が読んでいない | `unread` | `reviewedAt` のあとに入った発言がある（導く） |
| あなたの確認 | `todo` | 人が押せば済むもの：結論の案・決定の案・だれか分からない発言者 |
| 点検 | `lint`（`ViewLint`） | 古くなったもの・抜けを見つけること。機械の点検（古いかもしれないまとめた資料・元の資料が変わった写し・論点の無い資料・根拠の発言が削除された決定。導く。直せば消える）と、AI が考えてする意味の点検（食い違い・関連の抜け。論点の「点検：」の `note`・`link` で残す） |
| 資料にする | （画面） | AI の答えを、AI がまとめた資料（`summary`）にするよう頼むこと（定型の文の `ask_ai`） |
| 削除・削除したもの（ゴミ箱） | `deleted`・`delete_*`・`restore_*`（`View.trash`） | 論点・スレッド・メッセージ・資料に削除の印を付け、どの一覧・検索・digest・まとめからも外すこと（消さない。人も AI もでき、AI は理由が必須）。戻すと元の一覧に戻る |
| 案件の概要・きょうの報告 | `overview`・`brief` | AI が書き直す文。概要は要件定義書の 1 章、きょうの報告は画面の「AI から」 |
| ホスト型 | （`ronten host`） | 利用者の Cloudflare の Worker に案件の写しを置き、社内のチームが人の op をする使い方。正本は手元 |
| ホストの写し・共有の写し | `HostCopy` | 手元が publish した状態と設定に、ホストで受けた人の op を適用した今。資料の「写し」（`copy`）とは別のもの。混ざるときは「ホストの写し」「共有の写し」と書く |
| 写す・取り込む | `host publish`・`host pull`（`publishCopy`・`importHostOps`） | 手元からホストへ写しを置く・ホストで受けた人の op を手元に人の op として入れる |
| ホストの op の列 | `HostOpEntry`（`seq`・`by`・`kind`・`created`） | ホストで受けて、手元がまだ取り込んでいない op。`kind` は `human`（画面の人の op。`by` は受けた人）か `ai`（MCP の AI の op の列。`by` はキーの名前）、`created` はその項目で写しにできた ID |
| ID の付け替え | `createdIds`・`idMap`・`remapIds` | 写しでできた ID を、同じ op で手元にできた ID に読み替えること |
| API キー | `StoredKey`（`rtk_…`） | AI がホストの MCP に入る鍵。権限は `read`（読むだけ）か `write`（AI の op も書ける）。保存はハッシュだけ |
| 表示の密度 | `Density`（`auto`・`comfortable`・`compact`） | 画面の詰め方。画面は「自動」「ふつう」「コンパクト」。ブラウザに覚える |
| 案件のまとめ・要件定義書 | `RequirementsDoc`（`report`） | 状態から組む 1 つの文書。社内向け（`team`）・客先に出す版（`client`）・AI が読む版（`ai`） |
| 往復 | `RoundRecord` | 人が画面で押したこと（次の `pull` で 1 つにまとまる）か、AI の `apply` 1 回分 |
| 受信箱 | `inbox` | まだ AI が受け取っていない人の op |
| 要約 | digest | AI が読む全体の要約 |
| ベル | （画面） | ヘッダの「AI から」と「最近の変化」。既読はブラウザに覚える |
| ボード | （画面） | 論点を列（あなたの確認｜AI の番｜返事待ち｜結論の案｜確定）に並べる見方。列は導き、動かして決めない |
| 図 | （画面） | まとめの「図」：論点と章の点、関連と章の所属の線 |

「発言」（`said`）と「決定」（`Decision`）と「結論」（`Conclusion`）を混ぜない。発言は相手やあなたが言ったこと、決定は発言から読み取った要件の 1 行、結論は論点の決定を集約した文。

画面と AI が読む文（digest・変更の文）は、同じ言葉を使う。ただし画面は ID を出さない（題・名前に読み替え、ID は title だけ。AI が読む文は ID のまま）：

| もの | 言葉 | 使わない言い方 |
|---|---|---|
| 画面の切り替え（5 つ） | きょう・論点・資料・まとめ・人 | いま・決まったこと |
| 人が発言を入れる | 「＋ 発言を記録」「記録する」 | 発言を足す・送る（相手に送られるように読める） |
| 決定の案を確かめる | 「決定にする」「直す」「決定ではない」 | 承認・採用・却下（画面の言葉では） |
| 結論の案を確かめる | 「結論にする」「直す」「違う」 | 確定する（画面の言葉では） |
| 結論が無い論点 | 「AI に結論の案を頼む」 | 結論を出して |
| AI への問い | 「AI に聞く」 | AI に頼む・依頼 |
| だれか分からない発言者を結ぶ | 「人に結ぶ」（既存の人）・「名簿に足す」（新しい人） | 紐づけ・マッピング |
| 相手を待っている | 返事待ち | 相手待ち・回答待ち |
| 客先に出すまとめ | 客先に出す版 | 相手向け・export |
| 押した直後に戻す | 「元に戻す」（5 秒） | 取り消し（直後の戻しには使わない） |

---

## 1. Parse, Don't Validate

**要点**：検査して結果を捨てる（`validate(x): void`）のではなく、**検査の結果を型で持つ**（`parse(x): Valid`）。境界で一度、完全に検査し、内側は型を信頼する。

**ronten での適用**

- 境界は、設定（`config.json`）・状態（`state.json`）・往復の記録・`apply` の標準入力・HTTP の本文・コマンドの引数。どれも `unknown` を受けて、`shared/model/` の zod のスキーマで parse する。往復の記録の op は、その時の版の形のまま残るので `pastOpSchema`（名前だけ）で読む。
- **根拠の照合も parse の一部**。資料から取り込む発言は、スレッドの `path` と発言の `lines`・`text` から `{path, lines, quote: text}`（`EvidenceInput`）を作り、`resolveEvidence` で照合済みの `Evidence` にしてから状態に入れる（照合するのは `text` そのもの。一部だけを照合して、資料に無い文を残りに混ぜられないように）。状態の中の `Evidence` は、照合した結果を持つ。
- コマンドの引数も同じ。コマンドごとに受けるオプションの表で parse し、知らないオプション・そのコマンドで使わないオプション・値の要るフラグの値が無い（次が `--…`）ものはエラーにする。黙って捨てない。
- 決定の `quote` も同じ。AI が書くのは「どの発言の、どの文か」で、根拠の発言の本文に照合で見つかったものだけが決定になる。
- ✗ 避ける：内側の関数が `unknown` や `as` を受ける／「ここには来ないはず」のコメント／parse 済みの値を再検証する。

**当てはめない所**：画面の入力途中の値。

## 2. Always-Valid ／ Domain Primitives（ほどほどに）

**要点**：存在する値は有効。ただし、すべてを包まない（不変条件・取り違えの危険・ドメインの操作・使う箇所の数で判断する）。

| 値 | 包む | 理由・形 |
|---|---|---|
| `PersonId`・`IssueId`・`ThreadId`・`MessageId`・`DecisionId`・`MaterialId` | **する**（branded type） | どれも `string`。`S-` と `I-`、`M-` と `D-` の取り違えが静かに壊れる（決定の根拠が別のスレッドの発言を指す・合意した人が論点を指す）。ID の形・採番と branded の型は `shared/ids.ts`（6 種類の表：人・論点・スレッド・メッセージ・決定・資料）。branded にするのは採番（`issueId(n)` など）と、境界の zod の parse（`model/vocab.ts` の `.brand()`）だけ。画面の選ぶ欄の値（文字）は、view の中から同じ ID を引いて使う。テストの作り物の ID は parse を通す |
| 要件の番号 | しない。数のまま持ち、見せ方は `requirementLabel` | ID ではない（決定に振る番号）。不変条件は「再利用しない」だけで、採番が守る |
| 人の参照（名前・別名） | しない。名簿と照らす関数を 1 つ | 不変条件は「そろえ方」（NFKC・前後の空白・大文字小文字）と「2 人に当たらない」だけ |
| 引用・題・本文 | しない | 不変条件もドメインの操作も無い |
| ISO の時刻 | しない | parse で足りる。時刻は `ctx.now` から受ける |

- `as IssueId` などは、`shared/ids.ts` の採番の中でしか書かない。
- 同じ `string` が 2 つ以上並ぶ引数は、包むかオブジェクトで渡す候補。

## 3. Tell, Don't Ask ＋ デメテルの法則

**要点**：状態を取り出して外で判断せず、データを持つものに命じる。内部をたどらない。

**ronten での適用**

- **op の適用は、領域ごとのモジュールに分ける**（`shared/ops/`：人・論点・スレッドとメッセージ・決定と結論・案件）。2 つの大きな `switch` に持たない。op の種類から適用への表（`AiSteps`・`HumanSteps`。`ops/run.ts`）を型で網羅させる：

  ```ts
  const aiSteps: { [K in AiOp['op']]: (run: AiRun, op: Extract<AiOp, { op: K }>) => Step } = { … };
  ```

  op を足して適用を忘れると、型エラーになる。人の op の「変更の文」（`HumanSteps` の `describe`）も同じ表に持つ。
- **規則は 1 か所**：導くもの（スレッドの状態・遅れ・AI が読んでいない・決定の置き換え済み・結論の見直し・あなたの確認）は、それぞれ 1 つの関数。画面・`digest`・`show`・要件定義書・op が同じ関数を呼ぶ。
- 画面のストアは、素の setter ではなく意図を表す操作（`run(op)`・`offerUndo` など）を公開する。コンポーネントは `view.threads[i].messages[j]…` をたどって判断しない（判断は `web/` の純粋なモジュールの関数に置く）。

**当てはめない所**：表示のための値の読み出し（view・zod の parse 結果）。getter を増やして命じるふりをしない。

## 4. First Class Collection

**要点**：名前があり、集計・絞り込みをするコレクションは、その操作を持つ型にする。

| コレクション | 持たせる操作 |
|---|---|
| スレッドのメッセージ | 発言の順・最後の発言・削除していない発言・ある時刻より後のもの |
| 論点の決定 | 有効で置き換えられていないもの・区分ごと・番号の順 |

- 「配列 ＋ ばらばらの関数」から始めてよい。**同じ操作が 2 か所以上に出たら型にする**。
- 不変：新しい値を返す。`readonly` とコピーで足りる。

## 5. エラーの分類（Error / Defect / Fault / Failure）

**要点**：失敗を、呼び出し元が対処できるかで分ける。まとめて `catch` しない。形は `shared/result.ts`。

| 分類 | ronten の例 | 扱い |
|---|---|---|
| **Error**（想定内） | 取り込む発言が資料に無い・4 文字未満・決定の `quote` が発言に無い・知らない人・2 人に当たる名前・未分類のスレッドの決定・閉じた論点への op・読んだあとに資料が変わった（`mark_read`）・設定の誤り・知らないオプション・未来の版の状態（「この ronten を新しくしてください」） | `Result` で返す。CLI は `{ok: false, errors}` と終了コード 1、HTTP は 400・403・404・413（本文が大きすぎる）。**1 つでも失敗したら何も書かない** |
| **Defect**（契約違反） | parse 済みなのに参照先が無い・網羅したはずの `switch` に来た | `assertNever`・`invariant` で止める。テストで見つける。CLI まで上がったら「内部エラー」と分かる形にし、終了コード 2・スタックは stderr（`{ok: false}` の想定内の失敗と混ぜない） |
| **Fault**（異常な状態） | ディスクに書けない・排他が取れない・ポートが使えない・`pdftotext` が無い・書き込みの途中で止まった | 境界（`store`・`server`）だけで捕まえて縮退する（読めない資料は `verified: false`。途中で止まった書き込みは、次に排他を取ったときにコミットの記録から終える） |
| **Failure**（機能の喪失） | サーバーが落ちて、画面が状態を読めない | 画面に見せる。人の操作を失わない |

- ✗ 避ける：空の `catch`・`catch` して `null`・Error と Defect を同じ `catch` で飲む。
- 失敗の文は、利用者と AI がそのまま直せる日本語にする（どの op の、どの値が、なぜ）。

## 6. 意図ベースの共通化

**要点**：字面が同じでも、**変更理由が違えば共通化しない**。共通の関数に `if (種類 == …)` やフラグが増えたら、誤った共通化の兆候。

**共通化する（意図が同じ）**：根拠の照合（`apply`・`scan`）／導くもの（スレッドの状態・決定の状態・結論の見直し）／人の名前のそろえ方／「変更の文」。

**共通化しない（読み手が違う）**：

| 出力 | 読み手 | 入れるもの |
|---|---|---|
| `digest` | ronten を使う AI | 人の新しい往復・人からの問い・AI の番・論点と名簿の一覧 |
| `show` | 1 件を読む AI | スレッドの全メッセージ（ID・発言者・本文）と決定 |
| `find` | 言葉で探す AI（「どこで話した？」） | 当たった記録の ID・場所（論点・スレッド）・発言者・日時・当たった所の前後（全文は `show` で） |
| 要件定義書（`team`） | 社内 | 有効な決定・結論・未決事項・変更の記録・すべての出どころ |
| 要件定義書（`client`） | 客先 | 客先と合意した決定だけ。合意は客先の人（とあなた）だけ。結論は、その論点の有効な決定がすべて客先に出せるときだけ。社内の人・社内のスレッドの出どころは入れない |
| 要件定義書（`ai`） | AI | 社内向けに、データの注意と ID |
| view | 画面 | 画面に要るもの全部 |

字面が似ても、見出し・並び・入れるものの変更理由が別。共有するのは部品（段階の判定・引用の文字表現）だけ。

判断の問い：①一方の仕様が変わると、もう一方も同じ理由で変わるか。②両方に通じる名前が付くか（`format`・`render` のような名前しか付かないなら、意図が違う）。

## 7. 後方互換性ガバナンス

**要点**：互換を、契約＋テスト＋撤去の計画として扱う。互換のための分岐を、1 か所に閉じ込める。

**ronten の公開する契約**：

| 契約 | 壊すと何が起きるか |
|---|---|
| `.ronten/state.json`・`config.json`・`rounds/` | 利用者の手元の案件が読めなくなる。決定と要件の番号が消える |
| CLI の出力 JSON・`apply` の入力 | SKILL.md と `references/` が AI に教える手順が壊れる |
| 画面の雛形（`__TITLE__`・`__BOOT_JSON__`） | `build` とサーバーが画面を作れなくなる |

**やること**

- 形にバージョンを持たせる（今は `version: 18`）。変えるときは版を上げ、**移行を `store/migrate/` に置き、入口は `upgradeState(raw)` の 1 か所**。内側は常に最新の形だけを扱う（`if (version < 2)` を散らさない。`stateSchema` に `.default()` で移行を書かない）。移行を作らないと決めた版は、読まずに作り直しを促すエラーにする（版 1 → 2 はこれ。[判断 14](decisions.md#14-作り直す--版-1-の形は引き継がない)）。版 2 〜 17 は 1 版ずつ今の版まで移行する（9 → 10 は 0.1 から 0.2 の作り直し。[判断 24](decisions.md#24-作り直す--経路ごとのスレッドと決定から要件定義書を組む)）。今の版より新しい版（新しい ronten が書いた状態）は、読まずに「この ronten を新しくしてください」のエラーにする（消させない）。版ごとの中身は [design.md の置き場](design.md#置き場対象プロジェクト)。
- ゴールデンファイル：移行を作った版ごとに、`app/test/fixtures/` に前の版の `state.json` の実物（作り物の内容）を置き、新しい実装で読めることをテストする（`state-v2.json` 〜 `state-v17.json`）。
- CLI の出力はキーの追加を許し、削除と意味の変更は SKILL.md と同じ変更でだけ行う。
- AI が書く op は未信頼の入力（1 と同じ）。

## 8. ドメイン語彙のモジュール設計

**要点**：置き場の名前は技術の分類ではなく、ドメインの言葉。`utils`・`helpers`・`common`・`types` を作らない。依存は循環させない。

今の構成（`shared`・`store`・`host`・`server`・`cli`・`web`、依存は `web`・`server`・`cli` → `store` → `shared`。`web` は `shared` だけ。`host` は `shared` だけで、`host` に依ってよいのは `server` だけ）は保つ。`app/test/architecture.test.ts` が確かめる。

`shared/` は機能を足すと大きくなる。**変更理由で分ける**（触るときに分ける。一度にまとめて動かさない）：

| 変更理由 | 置き場 |
|---|---|
| 形（zod のスキーマ） | `shared/model/`（`vocab`：語彙と ID の zod・`config`・`state`・`ops`・`view`。`model/index.ts` から出す） |
| ID の形・採番・番号の順・要件の番号の見せ方 | `shared/ids.ts`（6 種類の表） |
| 根拠の照合（純粋な部分） | `shared/evidence.ts`（`matchEvidence`・`locateQuote`・`normalizeForMatch`） |
| op の適用 | `shared/apply.ts`（op の種類 → 適用の表・列と受信箱を回す）・`shared/ops/`（領域ごとのファイル：`person`・`issue`・`link`（関連）・`thread`・`message`（解説・下書き・問い・メモ・発言の記録・直す）・`decision`・`conclusion`・`material`（資料・添付）・`project`・`trash`（削除と戻す））。参照の引き方は `ops/refs.ts`、変更の文の部品は `ops/changes.ts`、適用が受けるもの（`ctx`）と結果（`Applied`）は `ops/context.ts`、1 回分の形は `ops/run.ts` |
| 人の名簿の照らし合わせ（名前・別名 → 人・だれか分からない発言者の束ね方） | `shared/people.ts` |
| 導くもの（スレッドの状態・遅れ・AI が読んでいない・置き換え済み・結論の見直し・あなたの確認） | `shared/view.ts`（digest・まとめ・show も view から読む） |
| メッセージの規則（自分の側＝あなた・社内・送った下書き） | `shared/messages.ts`（`isOwnSide`・`sentDrafts`。op・view・画面が同じものを使う） |
| 日時をそろえる（案件のタイムゾーン・比べる時刻・AI に見せる時刻・暦の日） | `shared/timezone.ts`（`instantOf`・`toUtc`・`zonedTime`・`zonedDay`）。画面の見せ方は `web/when.ts` |
| AI との会話（会話の鍵・クリアで区切った前の会話・答えていない問い） | `shared/conversation.ts`（`conversationKey`・`clearedMessages`・`openAsks`・`isOpenAsk`）。クリアの op は `shared/ops/conversation.ts` |
| 削除（ゴミ箱）：消えている理由（自分・スレッドごと・論点ごと）と、削除したものの一覧 | `shared/trash.ts`（`whyGone`。表示・参照の解決・会話が同じ判定を使う） |
| 点検（機械で分かるもの。view の決定・資料から導く） | `shared/lint.ts`（`buildView` が呼び、digest・画面は `View.lint` を読む） |
| 画面の場所を指すリンク（書き方・ID を開いたときの行き先・開けない理由・URL） | `shared/placeLink.ts`（画面・CLI の `open`・`find`・`show`・ホストの MCP で同じ） |
| 語彙の表示名と短い引用 | `shared/labels.ts` |
| Markdown（AI が書く文・資料の本文）の字句の規則（GitHub の表記・数式・脚注。画面と平文で同じ）と 1 行の平文（描き方は `web` の `features/RichText.tsx`、目次と脚注の番号は `markdown/lex.ts`） | `shared/markdown.ts`・`shared/mathLex.ts` |
| 資料の件数 | `shared/sources.ts` |
| AI に渡す文の先頭の注意（`DATA_NOTICE`） | `shared/notice.ts` |
| 読み手ごとの出力 | `shared/digest.ts`・`shared/show.ts`・`shared/find.ts`（言葉で探す）・`shared/status.ts`（件数）・`shared/report.ts`（要件定義書の組み立て：社内向け・客先に出す版・AI が読む版。何を出してよいかは `disclosureOf` の 1 か所）・`shared/reportMarkdown.ts`（要件定義書の Markdown の描画） |
| 探す文のそろえ方（NFKC・小文字・空白で区切った語の AND。画面の論点の一覧・ボード・資料の一覧と `find` で同じ） | `shared/search.ts` |
| 状態・往復の記録・スナップショット・サーバー情報の出し入れ | `store/repository.ts`（出し入れだけ） |
| 状態を書く道（排他 → 読む → 適用 → 書くものの束）と `check` | `store/project.ts` |
| 書き込みの束（コミット：一時ファイル → 記録 → rename・ロールフォワード） | `store/commit.ts`（`stageCommit`・`finishCommit`・`commitWrites`）。排他は `store/lock.ts` |
| 想定する失敗（Fault：書けない・排他が取れない・ポート） | `store/fault.ts`（`Fault`・`isFault`）。CLI はこれだけを `{ok: false}` にし、ほかは内部エラー |
| 資料の本文のファイル・資料の元のパスの検査 | `store/materials.ts`（`isProjectFile`：実パスで root の中・`.ronten/` の外の通常のファイル） |
| 元の資料の描画・scan・next・照合 | `store/render.ts`・`store/scan.ts`・`store/next.ts`・`store/evidence.ts` など（壊れた・未対応の資料は `store/fault.ts` の `Unreadable` で、読めない資料に縮退） |
| 状態の版の移行 | `store/migrate/`（`index.ts`：入口の `upgradeState` と版の表／`legacy.ts`：版 2〜9（0.1）／`to02.ts`：9 → 10／`current.ts`：10 → 18／`json.ts`：移行が共有する JSON の読み方） |
| ホスト型のユースケース（写しを置く・人の op を写しに適用して列に積む・ID の付け替え・認証の照合・API キー・MCP のツール。純粋） | `shared/host/`（ポートは `ports.ts` の `HostStore`。写す状態は `copy.ts`、保存した写し・メタ・キーの zod の parse は `stored.ts`） |
| ホスト型の HTTP と Cloudflare のアダプタ（Durable Object とその保存・Worker の入口・Access の公開鍵） | `host/`（`node:*` を使わない）。組み立てと守りの順は `app.ts`、経路は `mcp-route.ts`（API キー）・`cli-routes.ts`（手元の CLI の `/api/host`）、人の認証は `user-auth.ts`、エラーの応答は `reply.ts`。Node で動かすのは `server/hostDev.ts` |
| 画面から動かすエージェント（ACP）：エージェントごとの違い・許可の規則・OS の制限・接続・道具・頼みの文・1 回の流れ | `server/agent/` の `profiles.ts`・`permission.ts`・`settings.ts`・`sandbox.ts`・`connection.ts`・`pi.ts`（pi の RPC の訳し役）・`tools.ts`・`activity.ts`（していることの記録）・`sayOps.ts`（op の言い方）・`prompt.ts`・`runner.ts`。選びの保存は `store/agent.ts`、画面に渡す形は `shared/model/agentView.ts` |
| MCP の JSON-RPC の受け答え | `shared/mcpRpc.ts`（ホストの MCP と、画面から動かすエージェントの MCP で同じ） |
| 画面のサーバーとホストが同じにする HTTP の部品（上限つきで本文を読む・資料の名前と MIME） | `host/request-body.ts`・`host/page-assets.ts`（Web 標準の API だけ。`server/app.ts` も使う。合言葉・認証・上限の大きさ・文字の読み方は各アダプタ） |
| 手元の取り込みと接続先（`.ronten/host.json`） | `store/host.ts`（書き手は store の 1 か所のまま） |

- `store`・`server`・`cli` は、`shared/index.ts` を通して使う。
- 例外：`web` は `shared` の各ファイルを直接 import する（`shared/model/`・`labels.ts`・`report.ts` など。`shared/index.ts`（バレル）は import しない。`architecture.test.ts` が確かめる）。`index.ts` を通すと、`apply`・`evidence` などの上の階層で呼ぶ処理（zod のスキーマ・marked の生成）まで画面の HTML に入りうるため。画面が使うのは、見せるのに要る純粋な部品だけにする。

`web/` も同じく変更理由で分ける。部品（React）は `web/features/`、画面の判断と言い方は、次の純粋なモジュールに置く：

| 変更理由 | 置き場 |
|---|---|
| 日時の書き方 | `web/when.ts` |
| ID を名前・題に読み替える（文の中の ID も） | `web/names.ts` |
| AI の状態（つながらない・伝えている・応答なし・考え中・待機中・未接続の分類）・AI が作業しているか・エージェントに言うこと | `web/aiTurn.ts` |
| 論点の一覧の絞り込みと、結論の状態の言い方 | `web/issues.ts` |
| 論点の画面（スレッドの並び・最初に開くスレッド・主ボタン・スレッドの外の決定と論点のメモ） | `web/issuePage.ts` |
| チャット（会話の対象・連続した発言のまとまり・発言ごとの決定） | `web/chat.ts` |
| AI に聞く欄（対象の選択・有効な対象・問いと答えの組） | `web/aiConversation.ts` |
| ボードの列 | `web/board.ts` |
| ベルの中身（AI から・最近の変化） | `web/bell.ts` |
| 資料の一覧の並べ方・絞り込み・種類の言い方・添付の索引 | `web/materials.ts` |
| 資料のエディタの純粋な処理（字下げなど） | `web/editor.ts` |
| まとめの図の点と線・見え方・配置 | `web/issueMap.ts`・`web/mapView.ts`・`web/graphLayout.ts` |
| 図の拡大・移動の計算（固定点での拡大・ホイールの倍率・ピンチの距離と中心・拡大の枠の幾何。`Transform`）。倍率の上下限など画面ごとの違いは部品に残す | `web/zoom.ts`（まとめの図と図の拡大が共用） |
| ⌘/Ctrl+Enter の案内 | `web/keyHint.ts` |
| Markdown の字句解析・図と数式の chunk・draw.io の描画・エディタとプレビューの行の対応 | `web/markdown/` |
| きょうに並べるもの（送る文の下書き・遅れているスレッド・最近動いたスレッド） | `web/today.ts` |
| AI が答えた・止まったときに知らせるかと、その文 | `web/aiNotice.ts`（純粋） |
| 知らせの出し方（OS の通知・音・タブの題）と、その設定 | `web/notify.ts`（ブラウザのアダプタ） |
| 画面の場所（ページ・開いている論点）と、最後に開いていた所へ戻す | `web/place.ts` |
| 画面の場所と URL（`#/S-012`・履歴）をつなぐ | `web/route.ts` |
| 画面から動かすエージェントの欄（選ぶ・していること・許可の確認・止まった理由） | `web/features/AgentDesk.tsx`（状態の言い方は `web/aiTurn.ts`） |
| サーバーの応答の順（遅れて届いた古い応答で、新しい結果を戻さない） | `web/replyOrder.ts` |
| フォームの検査（zod。欄ごとの日本語のエラー） | `web/form.ts`（部品は `features/Field.tsx`） |
| MCP の API キーの期限の選び方・書き方と、エージェント別の接続の設定の例 | `web/mcpKeys.ts`・`web/mcpSetup.ts` |
| ブラウザに覚えるもの（中断と再開・並び・色・表示の密度・前に見た往復・幅） | `web/memory.ts`（localStorage の 1 か所）・`web/resume.ts`・`web/layout.ts`・`web/theme.ts`・`web/density.ts`・`web/seen.ts` |
| 幅の境（スマホ 〜760px・タブレット 〜1099px） | `web/layout.ts` の `PHONE_MAX`・`TABLET_MAX`（`styles/app.css` の `@media` と同じ数。互いに注記） |
| 画面の境界（起動データとサーバーの応答の view を、zod で一度だけ parse） | `shared/model/viewSchema.ts`（`viewSchema`・`bootSchema`。型 `View` と食い違うと tsc が落ちる）。使うのは `web/boot.ts`・`web/api.ts` |
| 画面の状態と意図を表す操作 | `web/store.ts` |

部品（`web/features/`）も変更理由で分ける：コピー（`Copy`）・メニューと外を押して閉じる（`Menu`）・ID を名前に読み替える AI の文（`AiText`）・人・経路・状態の札とパンくず・引用（`Marks`）・ダイアログ（`Dialog`）・確かめのダイアログ（`AskDialog`。`store.ask`）・フォームの欄とエラー（`Field`）。資料のタブは一覧（`MaterialList`）・読む画面（`MaterialReader`）・目次と本文（`MaterialBody`。本文の字句解析は 1 度で、目次と描画が共有）・論点の「資料」の節（`IssueMaterials`）・エディタ（`MaterialEditor`）。論点の一覧とボードの「探す・章」の欄は 1 つの部品（`IssueFind`）。バレル（`index.ts`）は作らない。

## 9. ドメインモデル中心の開発手順 ＋ インメモリ実装

**要点**：ドメイン（純粋）→ インメモリ → ユースケース → アダプタ（ファイル・HTTP・画面）→ e2e の順。

**ronten での順序**

1. `shared` の形と op の適用を、テストを先に書く（vitest）。資料は `app/test/shared/support.ts` の `memoryCtx`（資料を文字の配列で持ち、照合は本物）で与える。
2. 導くもの（スレッドの状態・決定の状態・結論の見直し）と digest・要件定義書を、作り物の状態でテストする。
3. `store`（ファイル・排他・描画）を一時のディレクトリでテストする。
4. CLI・サーバーは薄く（parse → `shared` → 応答）。
5. 画面は、操作と結果でテストする（testing-library）。
6. e2e（Playwright・実際の Chrome）。

## 10. 軽いポート＆アダプタ

層の名前までは採らない。要点だけ使う。

- `shared` は外を知らない（ファイル・HTTP・DOM・時計）。外が要る所は、呼ぶ側が渡す（今の `AiApplyContext`：`now`・`hash`・`resolveEvidence`・`currentHash`・`isFile`・`materialBody`。`showRecord`・`buildDigest`・`buildView` には資料の本文の読み手 `MaterialReader`）。
- 実装は外側（`store`・`server`・`cli`）。テストは `memoryCtx` に差し替える。
- 新しい外も、同じ形で `ctx` か `store` の関数にする。
- ホスト型の保存はポート `HostStore`（`shared/host/ports.ts`）。アダプタは Durable Object（`host/durable-store.ts`）・ファイル（`server/hostDev.ts`）・メモリ（`shared/host/memory.ts`。テスト）。

## 11. 集約とリポジトリ（`State` が 1 つの集約）

**要点**：集約＝整合性の境界。1 回の書き込み＝1 つの集約。リポジトリは集約の出し入れだけ。

- `State` が集約ルート。人・論点・スレッド・メッセージ・決定・結論・資料（の一覧。本文は別のファイル）は、すべて中の値。不変条件（ID の一意・参照先の実在・要件の番号の重複が無いこと・`me` が 1 人）は、op の適用が守り、`check` が確かめる。
- 書き手は `store` の 1 か所：排他（`.ronten/lock`）を取り、読んで、適用して、1 つのコミットで書く（スナップショット・資料の本文・往復の記録・状態を、先にすべて一時ファイルに書き、コミットの記録 `.ronten/commit.json` を書いてから rename し、最後に記録を消す。途中で止まっていれば、次に排他を取ったときに記録から rename を終える）。CLI の `apply`・`pull` とサーバーの入口が同じ道を通る。
- 往復の記録（`rounds/`）は追記だけの記録で、イベントストアではない（状態を作り直す元にしない）。
- 楽観ロックは入れない（書き手は排他で直列になる）。
- ホスト型でも集約は手元の `State` 1 つ（正本）。ホストの写しは別の書き手（Durable Object の 1 つ。書き込みは 1 つずつ）が持つ写しで、チームの op は手元が取り込むときに、手元の `State` に人の op として適用し直す（[判断 29](decisions.md#29-ホスト型--手元が正本でチームは共有の写しに人の-op-を積む)）。

---

## 当てはめないもの

| もの | 理由 |
|---|---|
| CQRS・イベントソーシング | 規模に重い。往復の記録は追記型だが、状態の正は `state.json` |
| 集約をまたぐ制約・結果整合性 | 集約は `State` 1 つ |
| ベクトル DB・埋め込みの索引 | 外への通信かモデルが要る（SPEC N1・N5）。振り分けと決定の読み取りは、スキルを使っているエージェント本人が考える |
| すべてのリストを First Class Collection に | 4 の表に限る。一時的な配列は生の配列でよい |
| 専用のリンター | 依存の向きは、正規表現で集める `architecture.test.ts` で足りる |

## この文書の使い方

- 設計・実装の変更で、該当する節を見る（1〜2 個でよい）。原則と違う判断をしたら、理由を [decisions.md](decisions.md) に書く。
- 原則どうしがぶつかったら、変更理由で決める（6）。
- 当てはめてうまくいかなかったことは、ここに書き戻す。
