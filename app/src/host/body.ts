// ホスト型の要求の本文：経路ごとの上限と、JSON として読むこと。読めないもの・大きすぎるものは HttpError（onError が応答にする）。
import type { Context } from 'hono';
import { bodyTooLargeMessage, readBodyBytes } from './request-body';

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

/** 本文を JSON にする。上限を超えれば 413、読めなければ 400。文字は Web の標準どおり（先頭の BOM は外す） */
export async function readJson(c: Context, limit: number): Promise<unknown> {
  const bytes = await readBodyBytes(c.req.raw, limit);
  if (bytes === undefined) throw new HttpError(413, bodyTooLargeMessage(limit));
  const text = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new HttpError(400, `本文が JSON として読めません：${e instanceof Error ? e.message : String(e)}`);
  }
}
