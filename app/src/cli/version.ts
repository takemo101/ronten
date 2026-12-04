// ronten の版：ルートの package.json の `version` が正本。ビルドのとき `__RONTEN_VERSION__` を置き換える（esbuild の define）。
declare const __RONTEN_VERSION__: string | undefined;

export const VERSION: string = typeof __RONTEN_VERSION__ === 'string' ? __RONTEN_VERSION__ : '0.0.0-dev';
