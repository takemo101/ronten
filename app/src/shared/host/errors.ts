// ホスト型のユースケースの失敗（業務の失敗。想定外は投げる）。HTTP の状態への対応は host/app.ts。
export type HostError =
  | { readonly kind: 'invalid'; readonly errors: readonly string[] }
  | { readonly kind: 'not-found'; readonly what: string }
  /** まだ publish していない */
  | { readonly kind: 'unpublished' }
  /** 手元がまだ取り込んでいない op がある（pull からやり直す） */
  | { readonly kind: 'pending'; readonly pending: number }
  /** 状態の版が違う（host deploy で更新する／publish し直す） */
  | { readonly kind: 'version'; readonly host: number; readonly given: number }
  | { readonly kind: 'key-limit'; readonly max: number }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'throttled' };

export function describeHostError(e: HostError): string[] {
  switch (e.kind) {
    case 'invalid':
      return [...e.errors];
    case 'not-found':
      return [`${e.what} はありません`];
    case 'unpublished':
      return ['まだ写しがありません（手元で ronten host publish）'];
    case 'pending':
      return [
        `ホストで受けて、手元がまだ取り込んでいない op が ${e.pending} 件あります（ronten host pull からやり直す）`,
      ];
    case 'version':
      return e.given === e.host
        ? [`ホストの写しの版が古いままです（手元から ronten host publish し直す）`]
        : [
            `状態の版が違います（手元 ${e.given}・ホスト ${e.host}）。ronten host deploy でホストを更新してから publish してください`,
          ];
    case 'key-limit':
      return [`API キーは ${e.max} 個までです（使わないキーを消してください）`];
    case 'unauthorized':
      return ['認証が必要です'];
    case 'throttled':
      return ['試行が多すぎます。しばらくしてから、やり直してください'];
  }
}
