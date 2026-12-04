#!/usr/bin/env bash
# ronten を ~/.claude/skills/ronten にコピーする。
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dest="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}/ronten"
command -v node >/dev/null || { echo "Node.js 22 以上が必要です" >&2; exit 1; }
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node.js 22 以上が必要です" >&2; exit 1; }
mkdir -p "$dest"
rsync -a --delete "$here/skills/ronten/" "$dest/"
echo "インストールしました: $dest"
echo "エージェントを開き直すと /ronten が使えます"
