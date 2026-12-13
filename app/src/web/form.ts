// 画面のフォームの検査（zod。サーバー・CLI の境界と同じ道具）。欄ごとのエラー文（日本語）を返し、画面はその欄の下に出す（features/Field.tsx）。
// 検査するのは利用者が直せること（空・長さ・日付・URL・選んでいない）だけ。op の形そのものは、送った先（store → サーバー）が検査する。
import { z } from 'zod';

/** 欄の名前 → その欄のエラー文（最初の 1 つ） */
export type FieldErrors = Readonly<Record<string, string>>;

export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: FieldErrors };

/** フォームの値を検査する。だめなら欄ごとの最初のエラー（欄の名前は zod の path の頭） */
export function checkForm<T>(schema: z.ZodType<T>, input: unknown): Checked<T> {
  const r = schema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  const errors: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const key = String(issue.path[0] ?? '');
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}

/** 書くのが要る文（前後の空白を除く）。max は字数の上限 */
export const requiredText = (what: string, max?: number) => {
  const base = z.string().trim().min(1, `${what}を書いてください`);
  return max === undefined ? base : base.max(max, `${what}は ${max} 字までです`);
};

/** 省ける文（空は null） */
export const optionalText = z
  .string()
  .trim()
  .transform((s) => (s === '' ? null : s));

/** 選ぶのが要るもの（`<select>` の空の選び）。値の型は呼ぶ側の選びの型 */
export const chosen = <T extends string>(what: string) =>
  z.custom<T>((s) => typeof s === 'string' && s !== '', `${what}を選んでください`);

/** 日付の欄（`<input type="date">`。空は null）。ブラウザが日付と読めない書き方は弾く */
export const optionalDate = z
  .string()
  .refine((s) => s === '' || /^\d{4}-\d{2}-\d{2}$/u.test(s), '日付を YYYY-MM-DD で選んでください')
  .transform((s) => (s === '' ? null : s));

/** URL の欄（空は null。http・https だけ） */
export const optionalUrl = z
  .string()
  .trim()
  .refine((s) => s === '' || /^https?:\/\/\S+$/u.test(s), 'URL は http:// か https:// から書いてください')
  .transform((s) => (s === '' ? null : s));

/** 1 つ以上選ぶのが要る並び（unit は数え方：人・つ） */
export const pickedAtLeastOne = <T>(what: string, unit = 'つ') =>
  z.array(z.custom<T>()).min(1, `${what}を 1 ${unit}以上選んでください`);
