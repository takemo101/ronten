// 失敗の扱い（docs/design-principles.md の 5）。
// - Error（想定内・呼び出し元が対処）→ Result で返す。
// - Defect（契約違反・バグ）→ assertNever / invariant で、即、止める。
// - Fault（ディスク・ネットワーク・localStorage）→ 境界（アダプタ）だけで catch して、縮退する。

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly E[] };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const fail = <E>(...errors: E[]): Result<never, E> => ({ ok: false, errors });

/** 契約違反（バグ）。握りつぶさずに、止める */
export class DefectError extends Error {
  override readonly name = 'DefectError';
}

export function assertNever(x: never, what = '到達しないはずの値'): never {
  throw new DefectError(`${what}: ${JSON.stringify(x)}`);
}

export function invariant(cond: unknown, message: string): asserts cond {
  if (!cond) throw new DefectError(message);
}
