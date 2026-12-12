// 要求の本文を、上限を数えながら読む（Workers にも Node にもある ReadableStream だけ。Buffer は使わない）。
import type { Context } from 'hono';

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 413,
    message: string,
  ) {
    super(message);
  }
}

/** 本文の上限（バイト） */
export const LIMITS = {
  /** 画面の op（手元のサーバーと同じ）・MCP（ronten_apply の op の列） */
  op: 1024 * 1024,
  /** publish（状態・資料の本文の全部） */
  publish: 64 * 1024 * 1024,
  /** そのほか（ack・キー） */
  small: 256 * 1024,
} as const;

const tooLarge = (limit: number): HttpError =>
  new HttpError(
    413,
    `本文が大きすぎます（${limit >= 1024 * 1024 ? `${limit / 1024 / 1024}MB` : `${limit / 1024}KB`} まで）`,
  );

export async function readText(c: Context, limit: number): Promise<string> {
  const declared = Number(c.req.header('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge(limit);
  const reader = c.req.raw.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader !== undefined) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge(limit);
    }
    chunks.push(next.value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(all);
}

/** 本文を JSON にする。読めなければ 400 */
export async function readJson(c: Context, limit: number): Promise<unknown> {
  const text = await readText(c, limit);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new HttpError(400, `本文が JSON として読めません：${e instanceof Error ? e.message : String(e)}`);
  }
}
