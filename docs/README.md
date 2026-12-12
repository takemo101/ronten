# docs の案内

| 文書 | 読む場面 |
|---|---|
| [../SPEC.md](../SPEC.md) | **要件の入口**：位置づけ・ループ・用語・機能要件（F-ID・状態。0.1 の廃止した要件も番号を残す）・非機能要件・対象外・未決事項・利用者の判断 |
| [design.md](design.md) | **技術の契約**（要件は SPEC.md）：構成・置き場・用語と ID・根拠の照合・op（AI・人）・導くもの・view・digest・show・案件のまとめ（要件定義書）・画面の構成・HTTP・CLI・0.1 からの移行。形の定義は `app/src/shared/model/`（`config`・`state`・`ops`・`view`・`vocab`）と `app/src/shared/ids.ts` |
| [design-principles.md](design-principles.md) | **設計原則**（製品の土台と、okite-ai から選んだもの）と用語（人・論点・スレッド・メッセージ・決定・結論・要件定義書）。設計・実装の変更で、該当の節を見る |
| [decisions.md](decisions.md) | 判断の記録。なぜそうしたか・採らなかった案・その後の変更。判断 1〜23 は 0.1 の形、判断 24 が 0.2 の作り直し、判断 25・26 が資料（写し・AI がまとめた資料・draw.io・添付） |

スキル本体（エージェントが `/ronten` で読む）は [../skills/ronten/SKILL.md](../skills/ronten/SKILL.md) と `references/`（config・collect・decide・apply・loop・materials）。開発の規約は [../AGENTS.md](../AGENTS.md)。
