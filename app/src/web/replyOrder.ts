// サーバーの応答の順序（画面の状態 store.ts が使う）：呼び出しに始めた順の番号を振り、それまでに使ったものより新しい応答だけを使う
// （遅れて届いた古い state で、op の結果を戻さない）。描き直しに使わない値なので、画面の状態には入れない。

export interface ReplyOrder {
  /** 呼び出しを始める（その番号を返す） */
  start(): number;
  /** その番号の応答を使うか：これまでに使った応答より古くなければ使う（使ったことにする） */
  take(seq: number): boolean;
}

export function replyOrder(): ReplyOrder {
  let issued = 0;
  let applied = 0;
  return {
    start: () => ++issued,
    take: (seq) => {
      if (seq < applied) return false;
      applied = seq;
      return true;
    },
  };
}
