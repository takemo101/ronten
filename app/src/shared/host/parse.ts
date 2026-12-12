// 外からの値を、境界で一度だけ zod で parse する（ホスト型の口。store/parse.ts と同じ作り：エラーは「場所：理由」の日本語の文）。
import { z } from 'zod';
import { fail, ok, type Result } from '../result';

let japanese = false;

export function parseHostInput<T>(schema: z.ZodType<T>, value: unknown, label: string): Result<T, string> {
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
