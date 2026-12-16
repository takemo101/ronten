// 雛形に埋め込まれた起動データ（`#ronten-boot`）を読む。形は境界で 1 回だけ zod で確かめる（shared/model/viewSchema.ts）。
import type { z } from 'zod';
import type { Boot } from '../shared/model/view';
import { bootSchema } from '../shared/model/viewSchema';

export type BootRead =
  | { readonly kind: 'ok'; readonly boot: Boot }
  /** 置換されていない雛形（開発のとき） */
  | { readonly kind: 'placeholder' }
  | { readonly kind: 'broken'; readonly reason: string };

export function readBoot(doc: Document): BootRead {
  const text = doc.getElementById('ronten-boot')?.textContent?.trim();
  if (text === undefined) return { kind: 'broken', reason: '#ronten-boot がありません' };
  // 置換前は `__BOOT_JSON__`。その文字列を JS に書くと、雛形の置換で JS まで書き換わるので、先頭の `__` で見分ける（JSON は `_` で始まらない）
  if (text.startsWith('__')) return { kind: 'placeholder' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (fault) {
    return {
      kind: 'broken',
      reason: `起動データの JSON が壊れています（${fault instanceof Error ? fault.message : String(fault)}）`,
    };
  }
  const boot = bootSchema.safeParse(raw);
  if (!boot.success) return { kind: 'broken', reason: `起動データの形が違います（${firstProblem(boot.error)}）` };
  return { kind: 'ok', boot: boot.data };
}

/** parse の失敗の、最初の問題（`view.issues.0.title：…`。場所が無ければ文だけ） */
export function firstProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return '';
  return issue.path.length > 0 ? `${issue.path.map(String).join('.')}：${issue.message}` : issue.message;
}
