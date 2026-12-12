// 雛形に埋め込まれた起動データ（`#ronten-boot`）を読む。作るのは CLI・サーバー（同じリポジトリのコード）なので、形の確かめは最小限。
import type { Boot, View } from '../shared/model';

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
  if (!isBoot(raw)) return { kind: 'broken', reason: '起動データの形が違います（mode・view）' };
  return { kind: 'ok', boot: raw };
}

function isBoot(raw: unknown): raw is Boot {
  if (typeof raw !== 'object' || raw === null || !('mode' in raw) || !('view' in raw)) return false;
  const { mode, view } = raw;
  if (mode !== 'static' && mode !== 'live' && mode !== 'host') return false;
  if (view === null) return mode !== 'static'; // live・host は、最初の view をサーバーから読む
  return isView(view);
}

/** view の形の最小限の確かめ（論点の並びがある） */
export function isView(raw: unknown): raw is View {
  return typeof raw === 'object' && raw !== null && 'issues' in raw && Array.isArray(raw.issues);
}
