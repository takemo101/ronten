// 画面の重い部品（`assets/<名前>`：図・数式の chunk とフォント）として配ってよい名前と、その Content-Type。
// 手元のサーバー（server/app.ts）とホスト型（host/app.ts）が使う。置き場からの読み方・キャッシュ・認証は、それぞれの側。

/** 区切りの無い 1 つの名前で、決まった拡張子のもの */
const ASSET_NAME = /^[\w.-]+\.(js|css|woff2|woff|ttf|svg)$/u;
const ASSET_TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  svg: 'image/svg+xml',
};

/** 配る部品なら Content-Type。配らない名前は undefined */
export function pageAssetType(name: string): string | undefined {
  const ext = ASSET_NAME.exec(name)?.[1];
  return ext === undefined ? undefined : ASSET_TYPES[ext];
}
