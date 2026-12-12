// op の適用が外から受けるもの（時刻・資料の照合・資料の今の版・資料の本文のファイル）と、適用の結果の形。
// apply.ts（列と受信箱を回す）と ops/*.ts（領域ごとの適用）の両方が読むので、どちらにも依らない置き場にする。
import type { MaterialId } from '../ids';
import type { Evidence, EvidenceInput, State } from '../model';
import type { Result } from '../result';

/** 今の時刻（store・cli・server が作って渡す） */
export interface Clock {
  now(): string;
}

/** 資料（A-001）の本文のファイルの今（front matter の後ろ）。lines は本文の行数 */
export interface MaterialBody {
  readonly text: string;
  readonly hash: string;
  readonly lines: number;
}

/** 本文の行数（最後の改行の後ろは数えない） */
export const bodyLines = (text: string): number =>
  text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/** 資料の本文のファイルを読む（store が読む）。ファイルが無ければ null */
export type MaterialReader = (id: MaterialId) => MaterialBody | null;

/** 人の op の適用に要るもの */
export interface HumanApplyContext {
  /** ISO 8601 */
  readonly now: string;
  /** 資料の本文のハッシュ（store が sha256 で作る。ファイルの本文のハッシュと同じ作り方） */
  readonly hash: (text: string) => string;
}

/** AI の op の適用に要るもの */
export interface AiApplyContext extends HumanApplyContext {
  /** 取り込んだ発言の原文を、資料のファイルと照合する（store が資料を読んで、同期で照合する） */
  readonly resolveEvidence: (input: EvidenceInput) => Result<Evidence, string>;
  /** 資料の今の版のハッシュ（無い資料は null） */
  readonly currentHash: (path: string) => string | null;
  /** root からの相対パス（`/` 区切り）が、在るファイルか（資料の元の path を確かめる） */
  readonly isFile: (path: string) => boolean;
  /** 資料の本文のファイル（read_material がハッシュを取り込む） */
  readonly materialBody: MaterialReader;
}

export interface Applied {
  readonly state: State;
  readonly changes: string[];
  /**
   * 書く資料の本文（store が front matter を付けて `.ronten/materials/<ID>.md` に書く）。
   * 値が null は front matter だけ書き直す（本文はファイルのまま）
   */
  readonly materialWrites: ReadonlyMap<MaterialId, string | null>;
}
