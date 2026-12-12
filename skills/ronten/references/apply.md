# apply の入力（AI の op）

```bash
ronten apply <<'JSON'
{"ops": [ … ], "message": "この回でしたこと（1 文。任意）"}
JSON
```

- op は順に適用する。**1 つでも失敗したら、どれも書かない**（`errors` を読んで直し、列ごと出し直す）。
- `ref` を付けた op（`add_person`・`add_issue`・`ingest` の `thread`・`note`・`draft`・`propose_decision`・`add_material`）は、同じ列の後ろの op で `@ref` と書いて指せる。取り込んだメッセージには `ref` が無い：決定の根拠にするメッセージは、取り込んだあとに `ronten show S-…` で `M-…` を引く。
- 人は `P-…`・`@ref`・名前か別名で指せる（名簿と照らす。知らない名前はエラー。`ingest` の発言者だけは、知らない名前を名前のまま残す）。
- 返り値の `changes` は、人と AI が読む変更の文（往復の記録・画面にも残る）。
- 下の例は、`config.md` の名簿（`P-001` 佐藤＝あなた・`P-002` 山田＝客先の課長・`P-003` 鈴木＝社内）の案件で、上から順に流した形（ID はその順で振られたもの）。前提：案件に議事録 `議事録/2026-12-02_定例.md` があり（14〜15 行が「取り込む」の会議の発言）、`ronten scan` 済み。途中の 2 か所は、人が画面で押したあとに流す（その例の前に書いてある）。`<next が返した hash>` は `ronten next --path …` の返り値に置き換える。

## 人

```json
{"ops": [
  {"op": "add_person", "ref": "tanaka", "name": "田中", "org": "発注元・中央図書館", "role": "窓口担当", "side": "client", "aliases": ["田中 次郎"]},
  {"op": "update_person", "person": "山田", "aliases": ["山田 花子", "yamada.h", "生涯学習課 山田"]}
], "message": "窓口担当を名簿に足した"}
```

- `add_person`：`name`・`side`（`me`・`us`・`client`）は必須。`org`・`role` は省くと空、`decider` は `false`、`aliases` は空。同じ名前・別名の人がいればエラー。`me` は 1 人だけ。足すと、その名前・別名のだれか分からない発言が、この人の発言になる。
- `update_person`：書いた欄だけ直す。`aliases` は置き換え（今の別名も残すなら、すべて書く）。別名を変えると、当たるだれか分からない発言を結ぶ。

## 論点

```json
{"ops": [
  {"op": "add_issue", "ref": "jougen", "title": "予約の上限冊数", "chapter": "予約"},
  {"op": "add_issue", "ref": "renraku", "title": "取り置きの連絡手段", "chapter": "予約"}
], "message": "論点を足した"}
```

```json
{"ops": [
  {"op": "update_issue", "issue": "I-002", "title": "取り置きの連絡の手段", "chapter": "連絡"},
  {"op": "update_issue", "issue": "I-001", "chapter": null}
]}
```

同じことを決める論点が 2 つできたとき（あとから足した `I-003` を `I-001` にまとめる）：

```json
{"ops": [{"op": "add_issue", "title": "予約できる冊数", "chapter": "予約"}]}
```

```json
{"ops": [{"op": "merge_issues", "from": ["I-003"], "into": "I-001"}], "message": "同じことを決める論点をまとめた"}
```

- `chapter`：要件定義書の章。`null` で外す（「その他」に入る）。
- `merge_issues`：`from`（`I-…`。`@ref` は書けない）のスレッド・決定・スレッドの外のメッセージ・関連を `into` へ移し、`from` は閉じる。`into` に結論が無ければ `from` の結論を移す。ほかの論点から `from` への関連は `into` へ付け替わる。

## 論点の関連

```json
{"ops": [
  {"op": "link", "issue": "I-002", "to": "I-001", "type": "premise", "note": "取り置きの連絡は、予約の上限が決まってから、取り置きの冊数に合わせて決める"}
], "message": "論点の関連を付けた"}
```

```json
{"ops": [
  {"op": "unlink", "issue": "I-002", "to": "I-001", "reason": "上限は連絡の手段に関わらないと分かったので、前提ではない"},
  {"op": "link", "issue": "I-002", "to": "I-001", "type": "relates", "note": "どちらも予約の流れの中の話"}
], "message": "前提を関連に直した"}
```

- `link`：`issue` から `to` への関連。`type` は `relates`（関連：一緒に読むとよい）・`premise`（前提：`to` が決まらないと `issue` が決まらない）・`supersedes`（置き換え：`issue` が `to` の決め方を置き換える）。`note`（なぜ関係するか。1 文）は必須。同じ相手・同じ種類が既にあれば `note` を書き直す。どちらも開いている論点（閉じた論点・自分自身はエラー）。`@ref` も書ける。
- `unlink`：`issue` から `to` への関連をすべて外す（理由は必須。変更の文に残る）。その組の関連が無ければエラー。人も画面の「関係する論点」で外せる。

## 取り込む（ingest）

```json
{"ops": [
  {"op": "ingest",
   "thread": {"key": "backlog:LIB-12", "issue": "I-001", "channel": "backlog", "label": "LIB-12", "about": "予約の上限冊数", "with": ["山田"], "url": "https://example.backlog.com/view/LIB-12"},
   "messages": [
     {"key": "LIB-12", "by": "佐藤", "at": "2026-12-01", "text": "予約できる冊数の上限を教えてください。"},
     {"key": "LIB-12#c-1234567", "by": "山田", "at": "2026-12-04T15:10", "text": "1人10冊までにしてください。延滞中の方は予約できないようにしてください。"}
   ]},
  {"op": "ingest",
   "thread": {"ref": "slack1", "key": "slack:C01ABCDEF/1764720000.000100", "channel": "slack", "label": "#lib-dev", "about": "取り置きの連絡手段", "with": ["山田"], "url": "https://example.slack.com/archives/C01ABCDEF/p1764720000000100"},
   "messages": [
     {"key": "slack:1764720000.000100", "by": "sato", "at": "2026-12-03T09:20", "text": "取り置きの連絡は、メールだけで足りますか？"},
     {"key": "slack:1764720300.000200", "by": "高橋", "at": "2026-12-03T09:25", "text": "メールとSMSの両方でお願いします。SMSは希望者だけで大丈夫です。"}
   ]}
], "message": "Backlog と Slack から取り込んだ"}
```

- `thread`：`key`・`channel`（`qa`・`backlog`・`slack`・`mail`・`meeting`・`chat`・`doc`・`other`）・`label`・`about` は必須。`key` のスレッドがあれば、書いた欄だけ直し、メッセージを足す。`issue` を省くと、新しいスレッドは未分類（あるスレッドの論点は変えない）。`null` は未分類にする。
- `messages`：`by`・`text` は必須。`key`（無ければ 発言者・日時・本文の組）が同じメッセージは飛ばす。名簿に無い発言者（上の `高橋`）は、名前のまま入る（だれか分からない発言者）。
- 資料から取り込むとき（`thread.path`）は、発言ごとの **`text` そのもの**を資料と照合する（`lines` は探す位置の手がかり。省けば資料の全体を探す）。`text` は資料の原文のまま、続いた 1 か所を写す（何行かにまたがってよい。空白・改行の違いは照合で無視される）。資料に無い文が 1 文でも混ざればエラー。

```json
{"ops": [
  {"op": "ingest",
   "thread": {"key": "meeting:議事録/2026-12-02_定例.md", "channel": "meeting", "label": "12/2 の定例", "about": "延滞と予約", "with": ["山田"], "path": "議事録/2026-12-02_定例.md"},
   "messages": [
     {"by": "山田", "at": "2026-12-02", "text": "延滞中の方の予約は、返却した日から受け付ける形で進めてください。", "lines": [14, 15]}
   ]}
]}
```

（議事録の 14〜15 行が「山田：延滞中の方の予約は、返却した日から」「受け付ける形で進めてください。」のように 2 行に折り返していても、`text` は 1 つの文のまま照合で通る。このスレッドは `S-003`、発言は `M-0005`。`issue` を省いたので未分類。）

## スレッド

```json
{"ops": [
  {"op": "update_thread", "thread": "S-002", "issue": "I-002", "about": "取り置きの連絡の手段"},
  {"op": "reviewed", "threads": ["S-001", "S-002"]}
], "message": "未分類のスレッドを振り分けた"}
```

- `update_thread`：書いた欄だけ直す。`issue: null` で未分類へ。`settled: true` で決着（もうやり取りが要らない）、`false` で戻す。
- `reviewed`：そのスレッドの今のメッセージまで読んだ（digest の「AI が読んでいないメッセージ」から外す）。

## 解説・答え・下書き

```json
{"ops": [
  {"op": "note", "thread": "S-002", "text": "SMS は希望者だけ、という条件が付いている。希望の受け方（登録画面か窓口か）はまだ決まっていない。"},
  {"op": "draft", "thread": "S-002", "text": "ご回答ありがとうございます。SMS を希望される方は、利用者登録の画面で選べるようにする想定でよろしいでしょうか。"}
], "message": "連絡手段の下書きを書いた"}
```

人が画面の「AI に聞く」で問いを送ったあと（その問いが `M-0008`）：

```json
{"ops": [
  {"op": "note", "replyTo": "M-0008", "text": "予約の上限は、LIB-12 で山田さんが「1人10冊まで」と答えています（S-001）。決定の案を出したので、画面で確かめてください。"}
]}
```

- `note`：`thread` を書けば論点はスレッドの論点。`issue` だけなら論点の解説、どちらも無ければ案件の全体。`replyTo` は人の問い（`ask`）の `M-…` だけで、答えは問いと同じ場所に置かれる（この答えは `M-0009`）。発言についての問い（画面の「この発言について AI に聞く」。digest の問いの下に「対象の発言 M-…」）にも、同じく `replyTo` で答える（答えは問いと同じスレッドに置かれる）。
- `draft`：相手に送る文（人がコピーして送る）。社内の文・ID を書かない。

```json
{"ops": [{"op": "edit_message", "message": "M-0007", "text": "ご回答ありがとうございます。SMS を希望される方は、利用者登録の画面か窓口で選べる想定でよろしいでしょうか。"}]}
```

```json
{"ops": [{"op": "delete_message", "message": "M-0007", "reason": "SMS の受け方が決まったので、下書きが古くなった"}]}
```

- `edit_message`：AI が書いた `note`・`draft` の文を直す（上の `M-0007` は、上で書いた下書き）。取り込んだ発言・人の文はエラー。人が画面の「送った」で送った下書き（それを `draft` に持つ発言がある）もエラー（人が送ったものは人のもの）。
- `delete_message`：メッセージを削除する（ゴミ箱。下の [削除と戻す](#削除ゴミ箱と戻す)）。

## 決定

```json
{"ops": [
  {"op": "add_person", "name": "高橋", "org": "発注元・中央図書館", "role": "係長", "side": "client"},
  {"op": "propose_decision", "ref": "jogen10", "thread": "S-001", "message": "M-0002", "quote": "1人10冊までにしてください。", "text": "予約できるのは 1 人 10 冊まで", "kind": "今回対応", "agreed": ["山田"]},
  {"op": "propose_decision", "ref": "entai", "thread": "S-001", "message": "M-0002", "quote": "延滞中の方は予約できないようにしてください。", "text": "延滞中の利用者は予約できない", "agreed": ["山田"]},
  {"op": "propose_decision", "thread": "S-002", "message": "M-0004", "quote": "SMSは希望者だけで大丈夫です。", "text": "取り置きの連絡はメールで送り、希望者には SMS でも送る", "agreed": ["高橋", "佐藤"]},
  {"op": "propose_conclusion", "issue": "I-001", "text": "予約は 1 人 10 冊まで、延滞中はできない。", "agreed": ["山田"], "decisions": ["@jogen10", "@entai"]}
], "message": "決定の案と結論の案を出した"}
```

1 つ目の `add_person`（`P-005`）で、だれか分からない発言者だった `高橋` の発言（`M-0004`）が高橋さんの発言になり、`agreed` に書ける（`agreed` は名簿の人だけ）。決定は `D-0001`〜`D-0003`。

- `propose_decision`：`text`・`agreed`（1 人以上）は必須。`thread` を書けば論点はスレッドの論点（未分類のスレッドはエラー）。`thread` が無ければ `issue` が要る。`message` はそのスレッドの `said` の発言、`quote` はその本文の中の文（正規化して照合）。`kind` は `今回対応`（既定）・`前提`・`次期`・`対象外`。`replaces` は置き換える有効な決定（`D-…`）。同じ論点に同じ文の案・却下された同じ文があればエラー。
- `propose_conclusion`：`issue`・`text`・`agreed`・`decisions`（論点の有効な決定か、出した案。同じ列の `@ref` も）。確定した結論にも出せる（見直し。人が確定するまで案に戻る）。

人が画面で `D-0001` を「決定にする」で有効にしたあと（`replaces` は有効な決定だけ）：

```json
{"ops": [
  {"op": "propose_decision", "thread": "S-001", "message": "M-0002", "quote": "1人10冊までにしてください。", "text": "予約できるのは 1 人 10 冊まで（取り置き中の本を含む）", "agreed": ["山田", "佐藤"], "replaces": ["D-0001"]},
  {"op": "withdraw_decision", "decision": "D-0003", "reason": "メールの部分は S-002 の前の発言で、高橋さんの発言は SMS の条件だけだった。分けて出し直す"}
]}
```

- `replaces`：有効な決定を置き換える案（この案は `D-0004`）。人が確定すると、古い決定は置き換え済みになる（要件定義書の「変更の記録」に出る）。
- `withdraw_decision`：AI の案（人が確定していない、AI が出したもの）だけ。理由は必須。

## 資料

本文は Markdown（`text` は本文の全体）。書き方は `materials.md`。

```json
{"ops": [
  {"op": "add_material", "ref": "yoyaku", "title": "予約の運用ルール（窓口の手引き）", "issues": ["I-001"], "from": {"note": "12/2 の定例で山田さんから受け取った手引き"}, "text": "# 予約の運用ルール\n\n- 予約は 1 人 10 冊まで\n- 延滞中は予約できない\n\n| 場合 | 扱い |\n|---|---|\n| 取り置き中 | 冊数に数える |\n"},
  {"op": "update_material", "material": "@yoyaku", "issues": ["I-001", "I-002"]}
], "message": "予約の手引きを資料にした"}
```

この資料は `A-001`。AI がまとめた資料（頼まれたとき）と、添付（資料がメッセージと一緒に来たとき）：

```json
{"ops": [
  {"op": "add_material", "ref": "hikaku", "kind": "summary", "title": "予約の上限と延滞の扱い（AI のまとめ）", "issues": ["I-001"], "from": {"note": "2026-12-12 に佐藤さんに頼まれて、予約の論点の決定と発言から AI がまとめた"}, "basis": {"messages": ["M-0002", "M-0005"], "decisions": ["D-0001"], "materials": ["A-001"]}, "text": "# 予約の上限と延滞の扱い\n\n| こと | 扱い | 出どころ |\n|---|---|---|\n| 予約の上限 | 1 人 10 冊まで | LIB-12 の山田さんの回答・手引き |\n| 取り置き中の本 | 10 冊に数える | 手引き |\n| 延滞中の予約 | できない。返却した日から受け付ける | LIB-12・12/2 の定例 |\n"},
  {"op": "add_material", "title": "体制図（発注元）", "from": {"note": "LIB-12 の山田さんのコメントの添付"}, "attach": ["M-0002"], "text": "# 体制図（発注元）\n\n| 役割 | 名前 |\n|---|---|\n| 課長 | 山田 |\n"},
  {"op": "update_material", "material": "A-001", "attach": ["M-0005"]}
], "message": "予約の上限と延滞の扱いをまとめ、体制図と手引きを発言に添付した"}
```

まとめは `A-002`、体制図は `A-003`。人が `A-001` の本文を直したあと（digest の「人が直した資料」。人が画面の「＋ 資料を書く」で書いた資料（種類 `written`）も同じ）と、削除：

```json
{"ops": [
  {"op": "read_material", "materials": ["A-001"]},
  {"op": "update_material", "material": "A-001", "title": "予約の運用ルール（窓口の手引き 第2版）"},
  {"op": "delete_material", "material": "A-003", "reason": "体制図は LIB-12 のコメントの添付ではなかった（別のメールの添付だった）"}
], "message": "人が直した資料を読み、取り違えた体制図を削除した"}
```

- `add_material`：`title`・`from`・`text` は必須。`from` は `path`（root からの相対パス。実パスが root の中・`.ronten/` の外の在る通常のファイル）か `note` の少なくとも 1 つ。`issues` は開いている論点（`@ref` も）。
- `add_material` の `kind`：`copy`（元の資料の写し。既定）か `summary`（AI がまとめた資料。`basis` に発言・決定・ほかの資料を 1 つ以上。在るもの・`@ref` 可・自分自身は不可）。`from.note` に「〜に頼まれて AI がまとめた」。
- `attach`：添付されたメッセージ（`M-…` か `@ref`。在る発言 `said` だけ。AI の文・問い・メモには付けない）。
- `update_material`：`material` は `A-…` か `@ref`。書いた欄だけ置き換える（`issues`・`basis`・`attach` も置き換え）。
- `delete_material`：資料を削除する（ゴミ箱。ファイルは残る。下の [削除と戻す](#削除ゴミ箱と戻す)）。
- `read_material`：人が直した・書いた資料を読み直した印（digest の「人が直した資料」から外れる）。同じ列で先に本文を書いた資料なら、その本文を読んだことになる。
- 資料は決定の根拠にしない（`propose_decision` の `message` は発言だけ）。AI は人が書いた資料（`written`）を足さない（`kind` は `copy`・`summary` だけ）。

## 削除（ゴミ箱）と戻す

論点・スレッド・メッセージ・資料は、AI も削除できる（人のものも）。削除したものは画面・一覧・検索・digest・まとめから外れるが、記録は残り、人は画面の「削除したもの」から、AI は `restore_*` で戻せる。論点を削除すると、中のスレッドは未分類に戻る。

```json
{"ops": [{"op": "add_issue", "title": "取り置きの期限", "chapter": "予約"}]}
```

```json
{"ops": [
  {"op": "delete_issue", "issue": "I-004", "reason": "取り置きの期限は I-002（取り置きの連絡の手段）の話の一部で、論点に分けるほどではなかった"}
], "message": "分けすぎた論点を削除した"}
```

人が「やはり分けておきたい」と言ったとき（人は画面の「削除したもの」からも戻せる）：

```json
{"ops": [{"op": "restore_issue", "issue": "I-004"}], "message": "論点を戻した"}
```

- `delete_issue`・`delete_thread`・`delete_message`・`delete_material`：`reason` は必須（変更の文に残り、画面のゴミ箱・きょうの「AI が削除したもの」に出る）。人のものも削除できるが、誤って取り込んだ・重複した・人に頼まれた、など理由がはっきりしたときだけ。決定・結論は削除しない（決めるのは人）。
- 論点の削除：中のスレッドは未分類に戻る（スレッドは残る）。結論・決定・論点のメモは論点と一緒に外れる。`restore_issue` で戻すと、まだ未分類のスレッドは論点へ戻る。
- スレッドの削除：中のメッセージも一緒に外れる。同じ `key` の取り込みはエラーになる（戻すなら `restore_thread`）。
- 削除したものを指す op はエラー（「… は削除されています（戻すなら restore_…）」）。削除したものは `ronten find --deleted` で探せ、`ronten show` で読める。
- `restore_issue`・`restore_thread`・`restore_message`・`restore_material`：削除したものを戻す。削除したスレッドの中・削除した論点の中のメッセージは、メッセージだけでは戻せない（先にスレッド・論点を戻す）。

## 案件

```json
{"ops": [
  {"op": "overview", "text": "市立図書館の予約・貸出システムの更新。対象は予約・取り置き・延滞の扱いと、利用者への連絡。発注元は生涯学習課（山田課長）。"},
  {"op": "brief", "text": "Backlog と Slack から 2 スレッドを取り込み、決定の案を 3 件、結論の案を 1 件出しました。\n- 確かめること：予約の上限（10 冊）と延滞中の予約・取り置きの連絡\n- まだ決まっていないこと：SMS の受け方（登録画面か窓口か）"},
  {"op": "mark_read", "path": "議事録/2026-12-02_定例.md", "hash": "<next が返した hash>"}
], "message": "きょうの報告を書いた"}
```

- `overview`・`brief`：書き直す（前の文は残らない）。Markdown で書ける。
- `mark_read`：`next` が返した資料の `path` と `hash`（今の版と違えばエラー）。読み終えた資料を scan の未読・変更から外す。
