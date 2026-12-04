# ronten

資料（会議録・要件・QA 表・設計書・Excel・Word・PowerPoint など）と相手との質疑から、AI が**論点**と**確認事項**を根拠つきで洗い出し、相手の回答を受けて**深掘り**し、**結論**の案まで出すスキル（`/ronten`）です。人が確定した結論はタグと関連でつながり、AI がすぐ引ける**ナレッジ**になります。開けば「全体がどうだったか・いま・次にだれが何をするか」がすぐ分かる画面で、忘れても戻れます。

**試作**です（0.1.0）。

## 何が楽になるか

- **開いた瞬間に思い出せる**：「いま」の画面の一番上に、次にすることを 1 文。**あなたの番**（いま自分が押せば済むこと）を 1 つずつ大きく、AI が書き直し続ける**あらすじ**、最近の変化（前に見たときより新しいものに印）。論点には**ひとこと**（何の話か）と**次の一手**（あなた・AI・相手のだれが何をするか）。
- **返事は、その質問の場所か会話で**：相手から返事が来たら、画面のその質問の「返事を書く」に書く。長いやり取り（Backlog・メール・チャット）は、エージェントとの会話に貼るだけ。どちらも原文のまま残り、AI が確認事項への回答を**引用で**抜き出して（言い換えない）深掘りする。Excel の台帳は表の取り込みで読む。
- **画面は見て決めるだけ**：質問の案・結論の案を、その場のボタンで決める。決めたことはエージェントに自動で届く（エージェントが待っていれば数秒で続きをする）。質問は確認先ごとにコピーして送り、「相手に送った」を押すと相手待ちになり、返事が遅ければ知らせる。
- **深掘りのループ**：回答から AI が追加の確認事項・新しい論点を出す。問い → 回答 → 追加の問い、の流れで見られる。相手の課題キー（`ABC-12` など）は追加の質問にも引き継がれる。
- **結論とナレッジ**：深掘りが尽きたら AI が結論の案（理由・前提・根拠・残るリスク）を出し、人が確定する。確定した結論はタグと関連でつながり、`recall` で AI が引ける。根拠の資料が変わる・新しい回答が入ると「見直し」に戻る。
- **根拠は機械が照合**：確認事項・回答・結論の根拠は、資料・貼った文・回答の原文への引用で、本当にあるかを CLI が確かめる。
- **メモ**：論点について AI に聞いた答えを、その論点に残せる。

## 構成

```mermaid
flowchart LR
  S[資料] -->|scan / next| AI((AI))
  AI -->|apply：論点・確認事項・回答・結論・あらすじ| ST[.ronten/]
  ST --> B[画面 127.0.0.1]
  B -->|承認・確定・送った・メモ（受信箱）| ST
  ST -->|pull：digest / recall| AI
  ST -->|export| Q[相手に出す質問の下書き]
  ST -->|knowledge| K[ナレッジの Markdown]
```

- 状態は対象プロジェクトの `.ronten/`（設定・状態・追記だけの往復の記録）。
- 利用者に要るのは Node.js 22 以上だけ。CLI（`skills/ronten/ronten.js`）と画面（`skills/ronten/public/app.html`）は同梱済み。
- 実行時に外へ通信しません。画面のサーバーは 127.0.0.1 だけで、起動ごとの合言葉で守ります。

## 必要なもの

- Node.js 22 以上（利用者に `npm install` は要りません。CLI も画面も、ビルド済みのものを `skills/ronten/` に同梱しています）
- Claude Code・omp・pi・grok・agy・codex・opencode など、スキル（`SKILL.md`）を読めるエージェント
- 画面を開くブラウザ（Chrome・Edge・Safari・Firefox の新しい版）

## インストール

どれか 1 つの方法で入れます。入れたあと、エージェントを開き直してください。

### プラグインとして入れる

| エージェント | コマンド | 呼び出し |
|---|---|---|
| Claude Code | `claude plugin marketplace add takemo101/ronten` → `claude plugin install ronten@ronten` | `/ronten:ronten` |
| omp | `omp plugin marketplace add takemo101/ronten` → `omp plugin install ronten@ronten` | `/skill:ronten` |
| pi | `pi install git:github.com/takemo101/ronten` | `/skill:ronten` |
| grok | `grok plugin install takemo101/ronten --trust` | `/ronten` |
| agy | clone して `agy plugin install ./ronten` | `/ronten` |
| codex | `codex plugin marketplace add takemo101/ronten` → `codex plugin add ronten@ronten` | （各エージェントの表示に従う） |

opencode 用のプラグインはありません（下の、スキルとして置く方法を使います）。

プラグインの中身は、どれも同じ `skills/ronten/` です（マニフェストは `plugin.json`・`.claude-plugin/`・`.agents/plugins/`・`package.json` の `pi`）。呼び出しの名前は各エージェントのドキュメントによるもので、実際のエージェントで `/ronten` を通しで使うことは確かめていません。

### スキルとして置く（どのエージェントでも）

```bash
git clone https://github.com/takemo101/ronten.git
cd ronten
bash install.sh      # ~/.claude/skills/ronten/ にコピーされる
```

`~/.claude/skills/` を読むエージェント（Claude Code・opencode）で使えます。ほかのエージェントは、`skills/ronten/` をそのエージェントのスキルの置き場にコピーします。

| エージェント | スキルの置き場 |
|---|---|
| Claude Code・opencode | `~/.claude/skills/ronten/`（`bash install.sh`） |
| pi | `~/.pi/agent/skills/ronten/` |
| grok | `~/.grok/skills/ronten/` |
| agy | `~/.gemini/config/skills/ronten/` |

置き場を変えるときは `CLAUDE_SKILLS_DIR=<ディレクトリ> bash install.sh`（`<ディレクトリ>/ronten/` にコピーします）。アンインストールは、置いたディレクトリを消します。

## 使い方

対象のプロジェクトでエージェントを開き、「論点を洗い出して」「/ronten」と頼むと、`SKILL.md` の手順で進みます（初回は、資料の場所とだれに聞くかだけ聞かれます）。画面（`ronten open`）で決めたことはエージェントに届きます。裏でコマンドを動かせるエージェント（omp・Claude Code など）は画面の操作を待って自動で続け、そうでないエージェントでは、画面で決めたあと会話で「続けて」と言います。

## 開発

要件（これから足す深掘り・結論・ナレッジを含む）は [SPEC.md](SPEC.md)、規約は [AGENTS.md](AGENTS.md)、契約・設計原則・判断の記録は [docs/](docs/README.md)。

```bash
pnpm --dir app install
pnpm test && pnpm typecheck && pnpm lint
pnpm build        # skills/ronten/ に CLI と画面を出力
pnpm test:e2e     # 実際の Chrome（先に pnpm build）
```

構成：`app/`（TypeScript：React 19・Vite・Tailwind CSS 4・Zustand・zod・Hono・fflate・Vitest・Playwright・Biome）→ ビルドして `skills/ronten/`。設計は [oshiete](https://github.com/takemo101/oshiete) に倣っています。

