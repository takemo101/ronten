// op の適用の 1 回分（AI の op の列・人の op 1 つ）の形。
// 領域ごとの適用は、op の種類 → 適用の表（AiSteps・HumanSteps）にし、型で網羅させる（apply.ts が組む）。
// 参照の引き方は refs.ts、変更の文の部品は changes.ts。
import type { MaterialId } from '../ids';
import type { AiOp, HumanOp, State } from '../model';
import type { Result } from '../result';
import type { AiApplyContext, HumanApplyContext } from './context';

/** 1 つの op の結果：変更の文 */
export type Step = Result<string[], string>;

export interface AiRun {
  readonly s: State;
  readonly ctx: AiApplyContext;
  /** この適用の往復の番号 */
  readonly round: number;
  /** `@ref` → 採番した ID（人・論点・スレッド・メッセージ・決定・資料で 1 つの名前空間） */
  readonly refs: Map<string, string>;
  /** 書く資料の本文（null は front matter だけ。`Applied.materialWrites`） */
  readonly writes: Map<MaterialId, string | null>;
}

export interface HumanRun {
  readonly s: State;
  readonly ctx: HumanApplyContext;
  readonly writes: Map<MaterialId, string | null>;
}

export type AiSteps = {
  readonly [K in AiOp['op']]: (run: AiRun, op: Extract<AiOp, { op: K }>) => Step;
};

/**
 * 人の op 1 種類の扱い：適用・変更の文（適用した直後の状態で作る）・経緯を書く論点（op の論点・スレッドの論点・決定の論点。null は除く）。
 * `at` は適用した時刻
 */
export interface HumanStep<O extends HumanOp> {
  readonly apply: (run: HumanRun, op: O) => Result<null, string>;
  readonly describe: (state: State, op: O, at: string) => string;
  readonly issues: (state: State, op: O, at: string) => readonly (string | null)[];
}

export type HumanSteps = {
  readonly [K in HumanOp['op']]: HumanStep<Extract<HumanOp, { op: K }>>;
};
