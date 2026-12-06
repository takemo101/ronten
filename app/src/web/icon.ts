// ronten のアイコン（論点＝問いかけの吹き出しと、その中の 1 点）。ファビコン（ビルドで app.html の head に入れる。vite.config.ts）と、
// OS の通知（notify.ts）の 1 か所。外のファイルは読まない（data: URL）。地の色は app.css の `--accent`（ライト。oklch(47% 0.15 265)）の sRGB。
// 16px のタブでも形が分かるように、細い線・文字を使わず、余白を少なめにする。

export const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">' +
  '<rect width="64" height="64" rx="14" fill="#3054ae"/>' +
  '<path d="M20 11H44A11 11 0 0 1 55 22V36A11 11 0 0 1 44 47H28L17 56V46.2A11 11 0 0 1 9 36V22A11 11 0 0 1 20 11Z" fill="#fff"/>' +
  '<circle cx="32" cy="29" r="8" fill="#3054ae"/>' +
  '</svg>';

export const ICON_HREF = `data:image/svg+xml,${encodeURIComponent(ICON_SVG)}`;

/** 通知のアイコンの大きさ（px） */
const PNG_SIZE = 128;

/**
 * 通知のアイコン（PNG の data URL）。macOS の Chrome の通知は SVG のアイコンを出せないことがあるので、canvas に描いて PNG にする。
 * 描けなければ null（通知はアイコンなしで出す）
 */
export function iconPng(): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PNG_SIZE;
    canvas.height = PNG_SIZE;
    const context = canvas.getContext('2d');
    if (!context) {
      resolve(null);
      return;
    }
    context.drawImage(image, 0, 0, PNG_SIZE, PNG_SIZE);
    try {
      resolve(canvas.toDataURL('image/png'));
    } catch {
      // ブラウザが canvas を読ませない（汚れた canvas など）：アイコンなしで通知する
      resolve(null);
    }
  };
  image.onerror = () => resolve(null);
  image.src = ICON_HREF;
  return promise;
}
