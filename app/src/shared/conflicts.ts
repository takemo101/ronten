// 食い違いの確認：新しい回答・決まりの候補・人が書いた決まりに近い、今効いている決まりを並べる（apply の返り値・pull の digest）。
// 近さは recall の決まりの点数（タグ・文字の近さ）。ぶつかるかどうかは AI が判断する（CLI は意味を見ない）。保存しない。
import { isWithdrawnAnswer } from './answers';
import { conflictSides, liveFacts, writtenFactSource } from './facts';
import { type AnswerId, byId, type FactId, type IssueId } from './ids';
import { nearFactsFinder } from './knowledge/recall';
import type { Answer, Fact, RoundRecord, State } from './model';

export interface NearFact {
  readonly id: FactId;
  readonly text: string;
  readonly issue: IssueId | null;
}

/** 新しい回答（A-…）・決まりの候補か人が書いた決まり（D-…）と、それに近い今効いている決まり（点数の高い順に最大 3） */
export interface Near {
  readonly target: AnswerId | FactId;
  readonly facts: readonly NearFact[];
}

/** もう食い違いを付けた組：ぶつけた回答・候補・新しい決まり → 古い決まり（決着していても、付け直さない） */
function raisedPairs(state: State): Map<string, Set<FactId>> {
  const out = new Map<string, Set<FactId>>();
  for (const issue of Object.values(state.issues))
    for (const c of issue.conflicts) {
      const sides = conflictSides(c);
      const target = c.answer ?? sides.fact;
      if (!target) continue;
      const set = out.get(target) ?? new Set<FactId>();
      for (const id of sides.old) set.add(id);
      out.set(target, set);
    }
  return out;
}

/**
 * 回答・決まり（候補・人が書いた決まり）ごとに、近い今効いている決まり（近いものがあるものだけ）。回答は質問の文と回答の文、
 * 質問と論点のタグで引く。決まりは自分の文とタグで引き、自分と、自分が置き換える決まりは除く。もう食い違いを立てた組も除く
 */
export function nearFacts(state: State, answers: readonly Answer[], facts: readonly Fact[]): Near[] {
  const live = liveFacts(state);
  if (live.length === 0) return [];
  const find = nearFactsFinder(live);
  const raised = raisedPairs(state);
  const out: Near[] = [];
  const add = (target: AnswerId | FactId, skip: (id: FactId) => boolean, text: string, tags: readonly string[]) => {
    const hits = find(text, tags, skip);
    if (hits.length) out.push({ target, facts: hits.map(({ id, text, issue }) => ({ id, text, issue })) });
  };
  for (const answer of answers) {
    const item = state.items[answer.item];
    const issue = item?.issue ? state.issues[item.issue] : undefined;
    const done = raised.get(answer.id);
    add(answer.id, (id) => done?.has(id) ?? false, `${item?.text ?? ''}\n${answer.text}`, [
      ...(item?.tags ?? []),
      ...(issue?.tags ?? []),
    ]);
  }
  for (const fact of facts) {
    const done = raised.get(fact.id);
    add(
      fact.id,
      (id) => id === fact.id || fact.supersedes.includes(id) || (done?.has(id) ?? false),
      fact.text,
      fact.tags,
    );
  }
  return out;
}

/** apply の返り値：この適用で作った回答・決まりの候補（同じ列で一緒に出した候補は、まだ有効でないので互いに出ない） */
export function nearApplied(before: State, after: State): Near[] {
  const answers = Object.values(after.answers)
    .filter((a) => !before.answers[a.id])
    .sort(byId);
  const facts = Object.values(after.facts)
    .filter((f) => !before.facts[f.id] && f.status === 'proposed')
    .sort(byId);
  return nearFacts(after, answers, facts);
}

/** 人の往復で、人が画面で書いた返事（write_reply）から生まれた回答（取り消した返事のものは除く。ID の順） */
export function writtenReplies(state: State, rounds: readonly RoundRecord[]): Answer[] {
  const found = new Map<AnswerId, Answer>();
  for (const round of rounds)
    for (const op of round.ops) {
      if (op.op !== 'write_reply') continue;
      const answer = Object.values(state.answers)
        .filter((a) => a.via === 'reply' && a.item === op.item && a.text === op.text && !isWithdrawnAnswer(state, a))
        .sort(byId)
        .at(-1);
      if (answer) found.set(answer.id, answer);
    }
  return [...found.values()].sort(byId);
}

/**
 * 人の往復で、人が画面で書いた決まり（add_fact）のうち、今も効いているもの（ID の順）。
 * 書いた出どころと文（取り込みの全文）を根拠に持つ決まりで引く（あとで文を直しても、根拠は変わらない）
 */
export function writtenFacts(state: State, rounds: readonly RoundRecord[]): Fact[] {
  const sources = new Set<string>();
  for (const round of rounds) for (const op of round.ops) if (op.op === 'add_fact') sources.add(writtenFactSource(op));
  if (sources.size === 0) return [];
  return liveFacts(state).filter((f) => f.by === 'human' && f.evidence.some((e) => sources.has(e.quote)));
}
