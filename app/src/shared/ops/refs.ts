// op が書いた参照の引き方：既存の ID と、同じ op の列の `@ref`（論点・確認事項・回答・取り込みで 1 つの名前空間）。
import { withdrawnReplyOf } from '../answers';
import { ANSWER_ID, FACT_ID, ISSUE_ID, ITEM_ID } from '../ids';
import type { Answer, Fact, Issue, Item, Letter, Rule, State } from '../model';
import { fail, invariant, ok, type Result } from '../result';

const NO_REFS: ReadonlyMap<string, string> = new Map();

/** `@ref` を、この op の列で採番した ID にする（既存の ID はそのまま）。pattern は引きたい ID の形 */
export function realId(
  id: string,
  refs: ReadonlyMap<string, string>,
  pattern: RegExp,
  what: string,
): Result<string, string> {
  if (!id.startsWith('@')) return ok(id);
  const real = refs.get(id.slice(1));
  if (real === undefined) return fail(`${id} は、この op の列のどこにも ref がありません`);
  return pattern.test(real) ? ok(real) : fail(`${id} は${what}ではありません（${real}）`);
}

/** 論点を引く。`needOpen` なら、統合で閉じた論点はエラー */
export function findIssue(
  s: State,
  id: string,
  needOpen: boolean,
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<Issue, string> {
  const real = realId(id, refs, ISSUE_ID, '論点');
  if (!real.ok) return real;
  const issue = s.issues[real.value];
  if (!issue) return fail(`論点 ${real.value} がありません`);
  if (needOpen && issue.status === 'closed')
    return fail(`論点 ${issue.id} は${issue.mergedInto ? ` ${issue.mergedInto} にまとめられて` : ''}閉じています`);
  return ok(issue);
}

/** 確認事項を引く。AI が取り下げた確認事項は引けない（記録だけが残る） */
export function findItem(s: State, id: string, refs: ReadonlyMap<string, string> = NO_REFS): Result<Item, string> {
  const real = realId(id, refs, ITEM_ID, '確認事項');
  if (!real.ok) return real;
  const item = s.items[real.value];
  if (!item) return fail(`確認事項 ${real.value} がありません`);
  return item.withdrawn === null ? ok(item) : fail(`確認事項 ${item.id} は AI が取り下げました（引けない）`);
}

/** 回答を引く（AI の op：深掘り・派生元）。人が取り消した返事の回答は引けない */
export function findAnswer(s: State, id: string, refs: ReadonlyMap<string, string> = NO_REFS): Result<Answer, string> {
  const real = realId(id, refs, ANSWER_ID, '回答');
  if (!real.ok) return real;
  const answer = s.answers[real.value];
  if (!answer) return fail(`回答 ${real.value} がありません`);
  const withdrawn = answer.evidence ? withdrawnReplyOf(s, answer.evidence.path) : undefined;
  return withdrawn
    ? fail(`回答 ${answer.id} は、人が取り消した返事 ${withdrawn.id} の回答です（答えとして扱わない）`)
    : ok(answer);
}

export function findRule(s: State, id: string): Result<Rule, string> {
  const rule = s.rules[id];
  return rule ? ok(rule) : fail(`ルール ${id} がありません`);
}

export function findFact(s: State, id: string, refs: ReadonlyMap<string, string> = NO_REFS): Result<Fact, string> {
  const real = realId(id, refs, FACT_ID, '決まり');
  if (!real.ok) return real;
  const fact = s.facts[real.value];
  return fact ? ok(fact) : fail(`決まり ${real.value} がありません`);
}

/** `ref` を、この op の列の中で使えるようにする */
export function defineRef(refs: Map<string, string>, ref: string | undefined, id: string): Result<null, string> {
  if (ref === undefined) return ok(null);
  if (refs.has(ref)) return fail(`ref「${ref}」が、この op の列で 2 度使われています`);
  refs.set(ref, id);
  return ok(null);
}

// ---------- あるはずの参照（論点・確認事項・文は消さない＝設計原則 D。無いのは契約違反で、止める） ----------

export function mustIssue(s: State, id: string): Issue {
  const issue = s.issues[id];
  invariant(issue, `論点 ${id} がありません（状態の参照が壊れています）`);
  return issue;
}

export function mustItem(s: State, id: string): Item {
  const item = s.items[id];
  invariant(item, `確認事項 ${id} がありません（状態の参照が壊れています）`);
  return item;
}

export function mustLetter(s: State, id: string): Letter {
  const letter = s.letters[id];
  invariant(letter, `相手に出す文 ${id} がありません（状態の参照が壊れています）`);
  return letter;
}

/** 確認事項の論点（未分類は null） */
export const issueOfItem = (s: State, item: Item): Issue | null =>
  item.issue === null ? null : mustIssue(s, item.issue);

/** 確認事項の論点の ID（未分類は null） */
export const itemIssueId = (s: State, item: string): string | null => mustItem(s, item).issue;
