// ホスト型のユースケースの失敗（HostError）を HTTP の応答にする：状態の番号と `{ok: false, errors}`（409 は kind も）。
import type { Context } from 'hono';
import { describeHostError, type HostError } from '../shared';

type FailStatus = 400 | 401 | 403 | 404 | 409 | 429;

export function statusOf(e: HostError): FailStatus {
  switch (e.kind) {
    case 'invalid':
    case 'key-limit':
      return 400;
    case 'not-found':
    case 'unpublished':
      return 404;
    case 'pending':
    case 'version':
      return 409;
    case 'unauthorized':
      return 401;
    case 'throttled':
      return 429;
  }
}

export const failJson = (c: Context, e: HostError): Response =>
  c.json(
    {
      ok: false,
      ...(e.kind === 'pending' || e.kind === 'version' ? { kind: e.kind } : {}),
      errors: describeHostError(e),
    },
    statusOf(e),
  );

/** 本文・クエリの誤り（400） */
export const invalid = (c: Context, errors: readonly string[]): Response => failJson(c, { kind: 'invalid', errors });

/** 失敗の最初の 1 つで応答する（ユースケースの失敗は 1 つずつ） */
export const failFirst = (c: Context, errors: readonly HostError[]): Response =>
  failJson(c, errors[0] ?? { kind: 'invalid', errors: ['不明な失敗です'] });
