// ronten のドメインの形（設定・状態・操作・画面へ渡す形）。境界（ファイル・標準入力・HTTP）で一度だけ parse する。
// ここは DOM も node も使わない。形を変えたら docs/design.md も同じ変更で直す。領域ごとのファイルに分け、ここから出す。

export * from './config';
export * from './ops';
export * from './state';
export * from './view';
export * from './viewSchema';
export * from './vocab';
