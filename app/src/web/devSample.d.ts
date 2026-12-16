// 開発（vite の dev）だけで読む見本の view（test/web/sample.ts）。vite.config.ts の alias で、この名前を見本のファイルに向ける。
// 画面の層は test を import しないので、形はここでは問わず、main.tsx が viewSchema で確かめる。
declare module 'ronten-dev-sample' {
  export function sampleView(mode?: 'static' | 'live'): unknown;
  export const SAMPLE_MATERIAL_TEXTS: Readonly<Record<string, string>>;
}
