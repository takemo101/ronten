// ブラウザ（localStorage）に覚える 1 つの値。人ごと・端末ごとの値で、状態には書かない（判断 15・16）。
// localStorage が使えない（無効・容量・file:// の制限）ときは覚えないだけ：その Fault の境界は、ここ 1 か所。

export interface BrowserMemory {
  /** 覚えた文字。無い・読めなければ null */
  read(): string | null;
  /** null で消す。書けなければ何もしない */
  write(value: string | null): void;
}

/** localStorage で試す。使えない・書けないときは fallback */
function attempt<T>(run: (storage: Storage) => T, fallback: T): T {
  try {
    return run(window.localStorage);
  } catch {
    // 使えない設定のブラウザ・容量などで書けない：覚えない（次に開いたときに既定へ戻るだけ）
    return fallback;
  }
}

export function browserMemory(key: string): BrowserMemory {
  return {
    read: () => attempt((s) => s.getItem(key), null),
    write: (value) =>
      attempt((s) => {
        if (value === null) s.removeItem(key);
        else s.setItem(key, value);
      }, undefined),
  };
}

/** このブラウザで覚えられるか（覚えられないなら、閉じても毎回出るものは出さない） */
export const canRemember = (): boolean => attempt(() => true, false);
