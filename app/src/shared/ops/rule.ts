// ルールの op：AI は提案だけ。人が承認すると効く。
import { ruleId } from '../ids';
import type { HumanOp, State } from '../model';
import { fail, ok, type Result } from '../result';
import { quoted } from './changes';
import { findRule } from './refs';
import type { AiSteps, HumanRun, HumanSteps } from './run';

export const ruleAiSteps: Pick<AiSteps, 'propose_rule'> = {
  propose_rule: ({ s, ctx }, op) => {
    s.seq.rule += 1;
    const id = ruleId(s.seq.rule);
    s.rules[id] = { id, text: op.text, why: op.why, status: 'proposed', created: ctx.now, decidedAt: null };
    return ok([`ルール ${id} を提案した：${quoted(op.text, 40)}`]);
  },
};

type RuleOp = Extract<HumanOp, { op: 'approve_rule' | 'reject_rule' | 'retire_rule' }>;

const DECISIONS = {
  approve_rule: { need: 'proposed', to: 'active', verb: '承認した' },
  reject_rule: { need: 'proposed', to: 'rejected', verb: '却下した' },
  retire_rule: { need: 'active', to: 'retired', verb: 'やめた' },
} as const;

function decideRule({ s, ctx }: HumanRun, op: RuleOp): Result<null, string> {
  const found = findRule(s, op.rule);
  if (!found.ok) return found;
  const rule = found.value;
  const { need, to } = DECISIONS[op.op];
  if (rule.status !== need)
    return fail(`ルール ${rule.id} は「${rule.status}」です（${op.op} は「${need}」のルールだけ）`);
  rule.status = to;
  rule.decidedAt = ctx.now;
  return ok(null);
}

const describeRule = (s: State, op: RuleOp): string =>
  `ルール ${op.rule} を${DECISIONS[op.op].verb}：${quoted(s.rules[op.rule]?.text ?? '', 40)}`;

export const ruleHumanSteps: Pick<HumanSteps, 'approve_rule' | 'reject_rule' | 'retire_rule'> = {
  approve_rule: { apply: decideRule, describe: describeRule, issue: () => null },
  reject_rule: { apply: decideRule, describe: describeRule, issue: () => null },
  retire_rule: { apply: decideRule, describe: describeRule, issue: () => null },
};
