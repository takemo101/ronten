// op の適用が外から受けるもの（時刻・資料の照合・資料の今の版）と、適用の結果の形。
// apply.ts（列と受信箱を回す）と ops/*.ts（領域ごとの適用）の両方が読むので、どちらにも依らない置き場にする。
import type { Evidence, EvidenceInput, State } from '../model';
import type { Result } from '../result';

/** 今の時刻（store・cli・server が作って渡す） */
export interface Clock {
  now(): string;
}

/** 人の op の適用に要るもの */
export interface HumanApplyContext {
  /** ISO 8601 */
  readonly now: string;
}

/** AI の op の適用に要るもの */
export interface AiApplyContext extends HumanApplyContext {
  /** 取り込んだ発言の原文を、資料のファイルと照合する（store が資料を読んで、同期で照合する） */
  readonly resolveEvidence: (input: EvidenceInput) => Result<Evidence, string>;
  /** 資料の今の版のハッシュ（無い資料は null） */
  readonly currentHash: (path: string) => string | null;
}

export interface Applied {
  readonly state: State;
  readonly changes: string[];
}
