# docs の案内

| 文書 | 読む場面 |
|---|---|
| [../SPEC.md](../SPEC.md) | **要件の入口**：位置づけ・目指すループ・用語・機能要件（F-ID・状態）・非機能要件・対象外・未決事項・利用者の判断 |
| [design.md](design.md) | **技術の契約**（要件は SPEC.md）：構成・置き場・用語・op・view・digest・書き出し・CLI・HTTP。形の定義は `app/src/shared/model/`（`config`・`state`・`ops`・`view`・`vocab`） |
| [design-principles.md](design-principles.md) | **設計原則**（製品の土台と、okite-ai から選んだもの）と用語。設計・実装の変更で、該当の節を見る |
| [decisions.md](decisions.md) | 判断の記録。なぜそうしたか・採らなかった案・未実装の機能の形の案・進める順番 |

スキル本体（エージェントが `/ronten` で読む）は [../skills/ronten/SKILL.md](../skills/ronten/SKILL.md) と `references/`。開発の規約は [../AGENTS.md](../AGENTS.md)。
