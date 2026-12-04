// 外からの値を、境界で一度だけ zod で parse する。エラーは「場所: 理由」の文にする（日本語）。
import { z } from 'zod';
import { fail, ok, type Result } from '../shared';

let japanese = false;

export function parseWith<T>(schema: z.ZodType<T>, value: unknown, label: string): Result<T, string> {
  if (!japanese) {
    z.config(z.locales.ja());
    japanese = true;
  }
  const r = schema.safeParse(value);
  if (r.success) return ok(r.data);
  return fail(
    ...r.error.issues.map((i) => `${label}${i.path.length ? ` の ${i.path.map(String).join('.')}` : ''}：${i.message}`),
  );
}

/** JSON の文字を parse して、形を検査する */
export function parseJsonWith<T>(schema: z.ZodType<T>, text: string, label: string): Result<T, string> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return fail(`${label} が JSON として読めません：${e instanceof Error ? e.message : String(e)}`);
  }
  return parseWith(schema, value, label);
}
