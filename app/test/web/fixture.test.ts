// 見本の view（test/fixtures/view-sample.json）が View の形に合い、画面で確かめたいものを含むこと。
import { describe, expect, it } from 'vitest';
import {
  AI_FLAGS,
  ANSWER_VIAS,
  AUTO_FLAGS,
  answerSchema,
  evidenceSchema,
  FACT_STATES,
  factSchema,
  ITEM_KINDS,
  ITEM_STATUSES,
  intakeSchema,
  memoSchema,
  messageSchema,
  PHASES,
  ruleSchema,
  storySchema,
  TURNS,
  type View,
} from '../../src/shared/model';
import sample from '../fixtures/view-sample.json';

/** JSON の import は、文字の型が広がる（'static' → string）。View の文字の型を広げて、形（欄・null・入れ子）を型で確かめる */
type Widen<T> = T extends string
  ? string
  : T extends readonly (infer U)[]
    ? readonly Widen<U>[]
    : T extends object
      ? { readonly [K in keyof T]: Widen<T[K]> }
      : T;

const typed: Widen<View> = sample; // 型の確かめ（欄が足りない・型が違うと、tsc が落ちる）

describe('view-sample.json', () => {
  // 広げた文字の型は、値で確かめる
  const view = typed as View;
  const items = [...view.issues.flatMap((i) => i.items), ...view.unassigned];
  const answers = items.flatMap((i) => i.answers);

  it('語彙（段階・だれの番・種類・状態・札・経路）と、保存する形が model.ts のものだけ', () => {
    expect(['static', 'live']).toContain(view.mode);
    if (view.story) expect(storySchema.parse(view.story)).toEqual(view.story);
    for (const issue of view.issues) {
      expect(PHASES).toContain(issue.phase);
      expect(TURNS).toContain(issue.turn);
      for (const f of issue.flags) expect(AI_FLAGS).toContain(f.type);
      for (const f of issue.autoFlags) expect(AUTO_FLAGS).toContain(f.type);
      for (const m of issue.memos) expect(memoSchema.parse(m)).toEqual(m);
      expect(issue.counts).toEqual({
        unexplored: issue.items.flatMap((i) => i.answers).filter((a) => !a.explored && !a.withdrawn).length,
        facts: view.facts.filter((f) => f.issue === issue.id && f.state === 'active').length,
      });
    }
    for (const item of items) {
      expect(ITEM_KINDS).toContain(item.kind);
      expect(ITEM_STATUSES).toContain(item.status);
      for (const e of item.evidence) expect(evidenceSchema.parse(e)).toEqual(e);
      for (const f of item.autoFlags) expect(AUTO_FLAGS).toContain(f.type);
      for (const a of item.answers) expect(a.item).toBe(item.id);
    }
    for (const { withdrawn: _withdrawn, ...a } of answers) {
      expect(answerSchema.parse(a)).toEqual(a);
      expect(ANSWER_VIAS).toContain(a.via);
    }
    for (const t of view.intakes) expect(intakeSchema.parse(t)).toEqual(t);
    for (const r of view.rules) expect(ruleSchema.parse(r)).toEqual(r);
    for (const m of view.messages) expect(messageSchema.parse(m)).toEqual(m);
    for (const { state, supersededBy, reviewIn: _reviewIn, ...fact } of view.facts) {
      expect(factSchema.parse(fact)).toEqual(fact);
      expect(FACT_STATES).toContain(state);
      expect(view.factKinds).toContain(fact.kind);
    }
  });

  it('派生元・前提・関連の参照が、見本の中にある', () => {
    const answerIds = new Set(answers.map((a) => a.id));
    const issueIds = new Set(view.issues.map((i) => i.id));
    for (const item of items) if (item.from) expect(answerIds).toContain(item.from);
    for (const issue of view.issues) {
      if (issue.from) expect(answerIds).toContain(issue.from);
      for (const p of issue.conclusion?.premises ?? []) expect(issueIds).toContain(p);
      for (const l of issue.links) expect(issueIds).toContain(l.issue);
    }
    for (const t of view.todo) if (t.issue) expect(issueIds).toContain(t.issue);
    const itemIds = new Set(items.map((i) => i.id));
    for (const t of view.todo) if (t.item) expect(itemIds).toContain(t.item);
    // 回答の出どころ（取り込み）は、見本の取り込みにある
    const intakeIds = new Set(view.intakes.map((t) => `intake:${t.id}`));
    for (const a of answers) if (a.evidence?.path.startsWith('intake:')) expect(intakeIds).toContain(a.evidence.path);
    for (const o of view.outbox) expect(view.parties).toContain(o.party);
    // 取り消した返事：取り込みに印があり、その回答は withdrawnPaths にある
    const withdrawn = new Set(view.withdrawnPaths);
    for (const t of view.intakes) expect(withdrawn.has(`intake:${t.id}`)).toBe(t.withdrawn !== null);
    for (const a of answers) expect(withdrawn.has(`answer:${a.id}`)).toBe(a.withdrawn);
    // 決まりの論点・置き換え・関係する決まりは、見本の中にある
    const factIds = new Set(view.facts.map((f) => f.id));
    for (const f of view.facts) {
      if (f.issue) expect(issueIds).toContain(f.issue);
      for (const id of [...f.supersedes, ...(f.supersededBy ? [f.supersededBy] : [])]) expect(factIds).toContain(id);
    }
    for (const item of items) for (const id of item.relatedFacts) expect(factIds).toContain(id);
    // 食い違い：ぶつかっている決まり・候補・回答は見本の中にあり、見直し中の決まりは、その食い違いの論点が持つ
    const answerById = new Map(answers.map((a) => [a.id, a]));
    for (const issue of view.issues) {
      const c = issue.conflict;
      if (!c) continue;
      for (const id of [...c.facts, ...(c.fact ? [c.fact] : [])]) expect(factIds).toContain(id);
      if (c.answer) expect(answerById.get(c.answer.id)).toMatchObject({ item: c.answer.item, text: c.answer.text });
      for (const e of c.evidence) expect(evidenceSchema.parse(e)).toEqual(e);
    }
    for (const f of view.facts)
      if (f.reviewIn) expect(view.issues.find((i) => i.id === f.reviewIn)?.conflict?.facts).toContain(f.id);
    // 結論の行：見本の決まりにあり、結論の案の行（draft）は案の結論の行だけ
    const rows = new Set(
      view.issues.flatMap((i) => (i.conclusion?.state === 'proposed' ? (i.conclusion.facts ?? []) : [])),
    );
    for (const issue of view.issues) for (const id of issue.conclusion?.facts ?? []) expect(factIds).toContain(id);
    for (const f of view.facts) expect(rows.has(f.id)).toBe(f.state === 'draft');
  });

  it('画面で確かめたいもの（全段階・全だれの番・回答と派生・結論の 3 状態・メモと AI への依頼・関連・取り込み・todo・相手に出す質問・recent）を含む', () => {
    expect(new Set(view.issues.map((i) => i.phase))).toEqual(new Set(PHASES));
    expect(new Set(view.issues.map((i) => i.turn))).toEqual(new Set(TURNS));
    expect(view.issues.some((i) => i.status === 'parked')).toBe(true);
    expect(new Set(answers.map((a) => a.via))).toEqual(new Set(ANSWER_VIAS));
    expect(answers.some((a) => !a.explored)).toBe(true);
    expect(items.some((i) => i.from !== null)).toBe(true);
    expect(new Set(view.issues.flatMap((i) => (i.conclusion ? [i.conclusion.state] : [])))).toEqual(
      new Set(['proposed', 'approved', 'rejected']),
    );
    expect(new Set(items.flatMap((i) => (i.draft ? [i.draft.state] : [])))).toEqual(
      new Set(['proposed', 'approved', 'rejected']),
    );
    expect(view.issues.some((i) => i.memos.length > 0)).toBe(true);
    // AI への依頼：論点への・質問への・全体への、答えたものと答え待ち
    expect(view.requests.some((r) => r.issue === null)).toBe(true);
    expect(view.requests.some((r) => r.item !== null)).toBe(true);
    expect(new Set(view.requests.map((r) => r.answer === null))).toEqual(new Set([true, false]));
    expect(new Set(view.issues.flatMap((i) => i.links.map((l) => l.type)))).toEqual(
      new Set(['relates', 'conflicts', 'supersedes', 'derived', 'premise']),
    );
    expect(view.unassigned.length).toBeGreaterThan(0);
    expect(new Set(view.intakes.map((t) => t.read))).toEqual(new Set([true, false]));
    expect(new Set(view.todo.map((t) => t.kind))).toEqual(
      new Set(['conclusion', 'facts', 'draft', 'send', 'nudge', 'internal', 'assign', 'rule']),
    );
    // 決まり：有効・候補・置き換え済み・却下・結論の案の行、社内だけ、論点なし、関係する決まり
    expect(new Set(view.facts.map((f) => f.state))).toEqual(
      new Set(['active', 'proposed', 'superseded', 'rejected', 'draft']),
    );
    expect(view.facts.some((f) => f.state === 'active' && f.agreedWith === null)).toBe(true);
    expect(view.facts.some((f) => f.issue === null)).toBe(true);
    expect(items.some((i) => i.relatedFacts.length > 0)).toBe(true);
    // 食い違い（ぶつけた回答つき）と、見直し中の決まり。前の版の結論（行を持たない）と、行を持つ結論
    expect(view.issues.some((i) => i.conflict?.answer)).toBe(true);
    expect(view.facts.some((f) => f.reviewIn !== null)).toBe(true);
    expect(view.issues.some((i) => i.conclusion?.facts === null)).toBe(true);
    expect(view.issues.some((i) => (i.conclusion?.facts?.length ?? 0) > 0)).toBe(true);
    expect(view.outbox.length).toBeGreaterThan(0);
    expect(items.some((i) => i.askedAt !== null && (i.status === 'open' || i.status === 'asking'))).toBe(true);
    expect(view.recent.length).toBeGreaterThan(1);
    expect(view.tags.some((t) => t.name.includes(':'))).toBe(true);
    expect(view.messages.some((m) => !m.read)).toBe(true);
    // 取り消した返事（回答とやり取りの吹き出しに印）
    expect(answers.some((a) => a.withdrawn)).toBe(true);
    expect(view.issues.some((i) => i.timeline.some((m) => m.kind === 'reply' && m.withdrawn))).toBe(true);
  });
});
