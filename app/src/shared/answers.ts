// 回答の列と論点の確認事項：「ある確認事項の回答（ID の順）」「最新の回答」「深掘りしていないもの」「論点の確認事項」と、回答の記録。
import { answerId, byId } from './ids';
import type { Answer, AnswerVia, Item, State } from './model';
import { isPending } from './sending';

/** 論点の確認事項（ID の順）。null は未分類 */
export const itemsOf = (state: State, issue: string | null): Item[] =>
  Object.values(state.items)
    .filter((i) => i.issue === issue)
    .sort(byId);

/** 確認事項の回答（ID の順＝古い順） */
export const answersOf = (state: State, item: string): Answer[] =>
  Object.values(state.answers)
    .filter((a) => a.item === item)
    .sort(byId);

/** 確認事項 → その回答（ID の順）。すべての確認事項の回答を、1 回の走査で引く */
export function answerIndex(state: State): Map<string, Answer[]> {
  const index = new Map<string, Answer[]>();
  for (const answer of Object.values(state.answers).sort(byId)) {
    const list = index.get(answer.item);
    if (list) list.push(answer);
    else index.set(answer.item, [answer]);
  }
  return index;
}

/** 列（ID の順）の最新の回答。via を書けば、その経路から来たものの最新 */
export const latestAnswer = (answers: readonly Answer[], via?: AnswerVia): Answer | undefined =>
  via === undefined ? answers.at(-1) : answers.findLast((a) => a.via === via);

/** 深掘りしていない回答 */
export const unexplored = (answers: readonly Answer[]): Answer[] => answers.filter((a) => !a.explored);

/** 案件の、深掘りしていない回答（ID の順）。統合で閉じた論点の確認事項の回答は数えない。digest と status が同じ数を出す */
export const unexploredAnswers = (state: State): Answer[] =>
  unexplored(Object.values(state.answers).sort(byId)).filter((a) => {
    const issue = state.items[a.item]?.issue ?? null;
    return issue === null || state.issues[issue]?.status !== 'closed';
  });

/** 回答を記録した：答えになっていれば（settles）、未決の確認事項は「答えあり」になる */
export function addAnswer(s: State, answer: Omit<Answer, 'id'>, settles = true): Answer {
  s.seq.answer += 1;
  const stored: Answer = { id: answerId(s.seq.answer), ...answer };
  s.answers[stored.id] = stored;
  const item = s.items[answer.item];
  if (item) {
    if (settles && isPending(item.status)) item.status = 'answered';
    item.updated = answer.recorded;
  }
  return stored;
}
