// ホスト型のポート。実装（アダプタ）は外側：host/durable-store.ts（Durable Object）・server/hostDev.ts（ファイル）・memory.ts（テスト）。
// 保存するもの：写し（状態・設定）・資料の本文・ホストで受けた人の op の列・API キー（ハッシュ）・総当たり対策の数。
import type { Config, State } from '../model';
import type { MaterialBody } from '../ops/context';
import type { ConversationBasis } from '../view';
import type { HostOpEntry, KeyScope } from './wire';

/** 総当たり対策：キーごとの試行の記録 */
export interface AttemptLog {
  count(key: string, sinceMs: number): Promise<number>;
  record(key: string, atMs: number): Promise<void>;
}

/** 写しの印。seq はホストで受けた op の最後の番号、acked は手元が取り込んだと知らせた番号（seq − acked が未取り込み） */
export interface HostMeta {
  readonly publishedAt: string | null;
  readonly revision: number;
  readonly seq: number;
  readonly acked: number;
}

export const EMPTY_HOST_META: HostMeta = { publishedAt: null, revision: 0, seq: 0, acked: 0 };

/** 写し（手元から publish した状態と設定。ホストで受けた op を適用した今） */
export interface HostCopy {
  readonly state: State;
  readonly config: Config;
  /** 資料 ID → もとにしたもののうち、写しに入れなかった AI との会話の数（publish で受ける。ホストの AI が basis を直すと消える） */
  readonly conversationBasis: ConversationBasis;
}

/** 版の違う写し（ホストを新しい版にする前に置いたもの）。状態の形が違うので版だけを読む。publish し直すまで使えない */
export interface StaleCopy {
  readonly staleVersion: number;
}

/** 保存してある写し */
export type StoredCopy = HostCopy | StaleCopy;

/** 1 回の書き込み（全部か無しか） */
export interface HostWrite {
  readonly meta: HostMeta;
  readonly copy?: HostCopy;
  /** 資料の本文。replace は全部を差し替える（publish） */
  readonly materials?: { readonly replace: boolean; readonly set: ReadonlyMap<string, MaterialBody> };
  readonly appendOp?: HostOpEntry;
  /** この seq までの op を列から消す（手元が取り込んだ） */
  readonly dropThrough?: number;
}

export interface StoredKey {
  readonly id: string;
  readonly name: string;
  /** 秘密の SHA-256（平文は保存しない） */
  readonly keyHash: string;
  readonly prefix: string;
  readonly scope: KeyScope;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;
}

export interface HostStore {
  readMeta(): Promise<HostMeta>;
  /** まだ publish していなければ undefined */
  readCopy(): Promise<StoredCopy | undefined>;
  readMaterial(id: string): Promise<MaterialBody | undefined>;
  readMaterials(): Promise<ReadonlyMap<string, MaterialBody>>;
  /** seq が after より後の op（seq の順） */
  readOps(after: number): Promise<readonly HostOpEntry[]>;
  commit(w: HostWrite): Promise<void>;

  /** 作った順 */
  listKeys(): Promise<readonly StoredKey[]>;
  findKeyByHash(keyHash: string): Promise<StoredKey | undefined>;
  /** ハッシュが重なれば足さずに false */
  addKey(key: StoredKey): Promise<boolean>;
  /** あれば消して true */
  deleteKey(id: string): Promise<boolean>;
  touchKey(id: string, at: string): Promise<void>;
  readonly attempts: AttemptLog;
}

/** 乱数（暗号用）。Workers・Node とも `crypto.getRandomValues` */
export interface RandomSource {
  bytes(length: number): Uint8Array;
}

export const webRandom: RandomSource = {
  bytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
};
