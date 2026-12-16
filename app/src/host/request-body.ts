// 要求の本文を、上限を数えながら読む（Web 標準の Request・ReadableStream だけ。node も DOM も使わない）。
// 手元のサーバー（server/app.ts）とホスト型（host/body.ts）が使う。上限の大きさ・文字への読み方・失敗の見せ方は、それぞれの側。

/** 本文のバイト列。上限を超えたら undefined（長さの宣言が上限より大きければ読まずに、読んでいて超えたらそこで読むのをやめる。宣言は信じない） */
export async function readBodyBytes(req: Request, limit: number): Promise<Uint8Array | undefined> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return undefined;
  const reader = req.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(next.value);
  }
  if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
}

/** 上限を超えたときの文（413） */
export const bodyTooLargeMessage = (limit: number): string =>
  `本文が大きすぎます（${limit >= 1024 * 1024 ? `${limit / 1024 / 1024}MB` : `${limit / 1024}KB`} まで）`;
