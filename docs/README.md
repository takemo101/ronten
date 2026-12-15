# docs の案内

| 文書 | 読む場面 |
|---|---|
| [../SPEC.md](../SPEC.md) | **要件の入口**：位置づけ・ループ・用語・機能要件（F-ID・状態。0.1 の廃止した要件も番号を残す）・非機能要件・対象外・未決事項・利用者の判断 |
| [design.md](design.md) | **技術の契約**（要件は SPEC.md）：構成・置き場と状態の版の移行・用語と ID・資料・根拠の照合・op（AI・人）・導くもの・点検・view・digest・show・案件のまとめ（要件定義書）・画面の構成（表示の密度・ホストの画面）・書き込み（コミット）・HTTP・CLI・ホスト型（Cloudflare Workers：構成・保存・認証・HTTP・MCP・取り込みと ID の付け替え・CLI）・0.1 からの移行。形の定義は `app/src/shared/model/`（`config`・`state`・`ops`・`view`・`vocab`）と `app/src/shared/ids.ts` |
| [design-principles.md](design-principles.md) | **設計原則**（製品の土台と、okite-ai から選んだもの）・置き場（変更理由ごとのモジュール）と用語（人・論点・スレッド・メッセージ・決定・結論・資料・要件定義書）。設計・実装の変更で、該当の節を見る |
| [decisions.md](decisions.md) | 判断の記録。なぜそうしたか・採らなかった案・その後の変更。判断 1〜23 は 0.1 の形（「まだ採っていないもの」はその時点のもの）、判断 24 が 0.2 の作り直し、判断 25・26 が資料（写し・AI がまとめた資料・draw.io・添付）、判断 27 が設計原則に沿った整理（取り込みの照合・客先に出す版・書き込みの束・CLI の引数）、判断 28 が LLM Wiki を参考にした点検と、AI の答えを資料に戻すこと、判断 29 がホスト型（手元が正本・AI を封印・MCP は読むだけ）、判断 30 がコンパクト表示、判断 31 が 0.1 の 2 つを戻すこと（発言について聞く・下書きを「送った」にする）、判断 32 が削除（ゴミ箱。隠すと一つにし、人と AI が CRUD できる）、判断 33 が確かめのダイアログと MCP の画面の整理、判断 34 が AI との会話のクリア |

スキル本体（エージェントが `/ronten` で読む）は [../skills/ronten/SKILL.md](../skills/ronten/SKILL.md) と `references/`（config・collect・decide・apply・loop・materials・lint・host）。開発の規約は [../AGENTS.md](../AGENTS.md)。
