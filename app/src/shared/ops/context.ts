// op の適用が外から受けるもの（時刻・確認先・根拠の照合）と、適用の結果の形。
// apply.ts（列と受信箱を回す）と ops/*.ts（領域ごとの適用）の両方が読むので、どちらにも依らない置き場にする。
import type { Evidence, EvidenceInput, State } from '../model';
import type { Result } from '../result';

export interface Clock {
  now(): string;
}

/** 人の op の適用に要るもの */
export interface HumanApplyContext {
  /** ISO 8601 */
  readonly now: string;
  /** 確認先の名前をそろえる（別名 → 正式な名前）。知らない名前はエラー */
  readonly normalizeParty: (name: string) => Result<string, string>;
  /** 社内の確認先の名前 */
  readonly internalParty: string;
  /** 決まりの区分（設定の factKinds。先頭が既定） */
  readonly factKinds: readonly string[];
}

/** AI の op の適用に要るもの */
export interface AiApplyContext extends HumanApplyContext {
  /** 根拠を資料のファイルと照合する（store が資料を読んで、同期で照合する）。`intake:`・`answer:` は適用が自分で照合する */
  readonly resolveEvidence: (input: EvidenceInput) => Result<Evidence, string>;
  /** 資料の今の版のハッシュ（無い資料は null。ronten の中の文はパスそのもの） */
  readonly currentHash: (path: string) => string | null;
}

export interface Applied {
  readonly state: State;
  readonly changes: string[];
}
