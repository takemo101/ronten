// `.ronten/` の置き場（docs/design.md「置き場」）。
import fs from 'node:fs';
import path from 'node:path';

export const RONTEN_DIR = '.ronten';

export const rontenDir = (root: string): string => path.join(root, RONTEN_DIR);
export const configFile = (root: string): string => path.join(root, RONTEN_DIR, 'config.json');
export const stateFile = (root: string): string => path.join(root, RONTEN_DIR, 'state.json');
export const roundsDir = (root: string): string => path.join(root, RONTEN_DIR, 'rounds');
export const roundFile = (root: string, n: number): string =>
  path.join(roundsDir(root), `${String(n).padStart(6, '0')}.json`);
export const snapFile = (root: string, hash: string): string => path.join(root, RONTEN_DIR, 'snap', `${hash}.txt`);
export const serverFile = (root: string): string => path.join(root, RONTEN_DIR, 'server.json');
/** 前回のサーバーのポート（次も同じポートを先に試す） */
export const portFile = (root: string): string => path.join(root, RONTEN_DIR, 'port');
/** エージェントが `pull --wait` で待っている間だけある（中身は pid） */
export const aiWaitingFile = (root: string): string => path.join(root, RONTEN_DIR, 'ai-waiting');
/** 画面から動かすエージェントの選び（と、続きから始めるための会話の番号）。この PC だけのもの */
export const agentFile = (root: string): string => path.join(root, RONTEN_DIR, 'agent.json');
export const lockFile = (root: string): string => path.join(root, RONTEN_DIR, 'lock');
/** 書き込みの途中の記録（rename する組の一覧）。コミットの間だけある（commit.ts） */
export const commitFile = (root: string): string => path.join(root, RONTEN_DIR, 'commit.json');
export const boardFile = (root: string): string => path.join(root, RONTEN_DIR, 'board.html');
/** ホスト型の接続先（URL・認証の方式・取り込み済みの seq。秘密は置かない） */
export const hostConfigFile = (root: string): string => path.join(root, RONTEN_DIR, 'host.json');
/** `host init` が作るデプロイの材料（wrangler.jsonc・worker.js・public/） */
export const hostDeployDir = (root: string): string => path.join(root, RONTEN_DIR, 'host');
/** `host dev` の置き場（手元で試すホストの写しと op の列） */
export const hostDevDir = (root: string): string => path.join(root, RONTEN_DIR, 'host-dev');
/** 資料（A-001）の本文：`.ronten/materials/<ID>.md` */
export const materialFile = (root: string, id: string): string => path.join(root, RONTEN_DIR, 'materials', `${id}.md`);

/** `--root` を省いたとき：今のディレクトリから親へ `.ronten/` を探し、無ければ今のディレクトリ */
export function findRoot(cwd: string): string {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, RONTEN_DIR))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(cwd);
  }
}

/** 資料のパス（root からの相対・`/` 区切り）を、絶対パスにする */
export const sourcePath = (root: string, rel: string): string => path.join(root, ...rel.split('/'));
