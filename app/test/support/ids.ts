// テスト用の作り物の ID：境界と同じく zod の parse を通して、branded の ID にする（as を書かない）。
import {
  type AnswerId,
  answerIdSchema,
  type FactId,
  factIdSchema,
  type IntakeId,
  type IssueId,
  type ItemId,
  intakeIdSchema,
  issueIdSchema,
  itemIdSchema,
  type LetterId,
  letterIdSchema,
} from '../../src/shared';

export const issueIdOf = (id: string): IssueId => issueIdSchema.parse(id);
export const itemIdOf = (id: string): ItemId => itemIdSchema.parse(id);
export const answerIdOf = (id: string): AnswerId => answerIdSchema.parse(id);
export const intakeIdOf = (id: string): IntakeId => intakeIdSchema.parse(id);
export const letterIdOf = (id: string): LetterId => letterIdSchema.parse(id);
export const factIdOf = (id: string): FactId => factIdSchema.parse(id);
