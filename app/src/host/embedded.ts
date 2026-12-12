// ビルドのとき esbuild の define で埋め込む値（Worker は実行時にファイルを読まない）。ソースのまま動かすとき（テスト・host dev）は無い。
//   __RONTEN_VERSION__  ronten の版（ルートの package.json の version）
declare const __RONTEN_VERSION__: string | undefined;

export const EMBEDDED_VERSION: string = typeof __RONTEN_VERSION__ === 'string' ? __RONTEN_VERSION__ : '0.0.0-dev';
