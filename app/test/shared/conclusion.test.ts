// 結論の行（決まったこと）：結論の案が決まりの行（draft）を持ち、人の「確定する」1 回で結論と行が一緒に有効になる。
// 直して確定（行の文を直す・外す）・却下（行も採らない）・元に戻す（両方戻る）・確定を取り消す（その確定で有効になった行は無効）・置き換え。
import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildDigest,
  buildFactsExport,
  buildReport,
  buildView,
  humanOpSchema,
  progressOf,
  type State,
  viewFacts,
} from '../../src/shared';
import { aiStep, answered, humanCtx, humanStep, memoryCtx, NOW, stateWithSources, testConfig } from '../support/memory';

const config = testConfig({ parties: ['発注元'] });
const docs = { 'spec.md': ['# 見本', '請求は月末締めで翌月払い。', '解約は 30 日前までに申し出る。'] };
const ai = aiStep(docs, { config });
const person = humanStep({ config });
const tryAi = (s: State, raw: unknown[]) =>
  applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs, { config }));
const tryHuman = (s: State, raw: unknown) => applyHumanOp(s, humanOpSchema.parse(raw), humanCtx({ config }));
const errorsOf = (r: { ok: boolean; errors?: readonly string[] }): string => (r.ok ? '' : (r.errors ?? []).join('\n'));
const LATER = '2026-04-02T09:00:00.000Z';
const LAST = '2026-04-03T09:00:00.000Z';
const stateOf = (s: State, id: string) => viewFacts(s).find((f) => f.id === id)?.state;
const next = (s: State) => {
  const issue = s.issues['I-001'];
  if (!issue) throw new Error('I-001 がありません');
  return progressOf(s, issue, '社内');
};

const answer = [{ path: 'answer:A-0001', quote: '月末締めで確定です。' }];
const rows = [
  { text: '請求は月末締めとする', kind: '確定', tags: ['請求'], evidence: answer },
  { text: '支払いは翌月とする', agreedWith: null, evidence: [{ path: 'spec.md', quote: '翌月払い' }] },
];
const propose = (facts: unknown[] = rows) => ({
  op: 'propose_conclusion',
  issue: 'I-001',
  text: '**請求は月末締め・翌月払い。**',
  why: '発注元の回答',
  evidence: answer,
  facts,
});

/** I-001 請求の締め日：発注元の答え（A-0001）が来て、結論の案（行 D-0001・D-0002）が出た */
function proposed(facts: unknown[] = rows): State {
  let s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', title: '請求の締め日', tags: ['請求'] },
    {
      op: 'add_item',
      issue: 'I-001',
      text: '締め日は月末で確定か',
      party: '発注元',
      evidence: [{ path: 'spec.md', quote: '月末締め' }],
    },
  ]);
  s = answered(s, 'K-0001', '月末締めで確定です。');
  return ai(s, [{ op: 'explore', answer: 'A-0001', note: '足すことは無い' }, propose(facts)]);
}

describe('結論の案の行（propose_conclusion の facts）', () => {
  test('行は結論の案の行（draft）：propose_fact と同じ形と検査（区分は先頭・合意は回答の確認先）。候補として 1 件ずつ承認しない', () => {
    const s = proposed();
    expect(s.issues['I-001']?.conclusion?.facts).toEqual(['D-0001', 'D-0002']);
    expect(s.facts['D-0001']).toMatchObject({
      status: 'draft',
      kind: '確定',
      agreedWith: '発注元',
      issue: 'I-001',
      tags: ['請求'],
      by: 'ai',
      decidedAt: null,
    });
    expect(s.facts['D-0002']).toMatchObject({ status: 'draft', kind: '確定', agreedWith: null });
    expect(s.issues['I-001']?.log.at(-1)?.text).toContain(
      '結論の案を出した：「請求は月末締め・翌月払い。」（決まったこと 2 行：D-0001・D-0002）',
    );
    // 候補ではない：決まりの候補を確かめる・候補の todo・承認待ちの数・書き出しに出ない。approve_facts でも有効にできない
    expect(next(s)).toMatchObject({ turn: 'you', next: '結論の案を確かめる' });
    const view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.todo.map((t) => t.kind)).toEqual(['conclusion']);
    expect(buildDigest(s, config, { now: NOW })).not.toContain('承認待ちの候補');
    expect(buildFactsExport(s, config, 'md', true).count).toBe(0);
    expect(errorsOf(tryHuman(s, { op: 'approve_facts', facts: ['D-0001'] }))).toContain('結論の案の行');
    // 現状のまとめの案には、行も出す
    expect(buildReport(s, config, { now: NOW, audience: 'ai' })).toContain('**案の決まったこと（確定すると有効）**');
  });

  test('facts は必須（空も可）。行の区分・置き換え・根拠が 1 つでも通らなければ、結論の案ごと何も書かない', () => {
    expect(applyInputSchema.safeParse({ ops: [{ ...propose(), facts: undefined }] }).success).toBe(false);
    const empty = proposed([]);
    expect(empty.issues['I-001']?.conclusion?.facts).toEqual([]);
    const base = proposed([]);
    for (const [bad, error] of [
      [{ text: 'x', kind: '仮', evidence: answer }, '区分「仮」は設定の factKinds にありません'],
      [{ text: 'x', supersedes: ['D-0009'], evidence: answer }, '置き換える決まり D-0009 がありません'],
      [{ text: 'x', evidence: [{ path: 'spec.md', quote: '資料に無い文' }] }, ''],
    ] as const) {
      const r = tryAi(base, [propose([rows[0], bad])]);
      expect(r.ok).toBe(false);
      expect(errorsOf(r)).toContain(error);
    }
  });

  test('出し直すと、前の案の行は取り下げる（記録は残る）', () => {
    const s = ai(proposed(), [propose([rows[0]])]);
    expect(s.issues['I-001']?.conclusion?.facts).toEqual(['D-0003']);
    expect(s.facts['D-0001']).toMatchObject({ status: 'withdrawn', reason: '結論の案を出し直した' });
    expect(s.facts['D-0003']?.status).toBe('draft');
  });
});

describe('確定 1 回で、結論と行が決まったことになる', () => {
  test('確定する：行が有効（承認の時刻は確定の時刻）。結論を決まりに分ける・決まりの候補を確かめる、は出ない', () => {
    const s = person(proposed(), { op: 'approve_conclusion', issue: 'I-001' }, LATER);
    expect(s.issues['I-001']?.conclusion).toMatchObject({ state: 'approved', decidedAt: LATER });
    expect([s.facts['D-0001'], s.facts['D-0002']].map((f) => [f?.status, f?.decidedAt])).toEqual([
      ['active', LATER],
      ['active', LATER],
    ]);
    expect(next(s)).toMatchObject({ phase: 'settled', turn: 'none', next: '確定' });
    expect(s.inbox.at(-1)?.change).toContain(
      'の結論を確定した：「請求は月末締め・翌月払い。」（決まったこと：D-0001・D-0002）',
    );
    expect(buildFactsExport(s, config, 'md', false).count).toBe(2);
    expect(buildDigest(s, config, { now: LATER })).not.toContain('結論を決まりに分ける');
  });

  test('置き換え（supersedes）の行は、確定すると古い決まりを置き換え済みにする', () => {
    let s = person(proposed([rows[0]]), { op: 'approve_conclusion', issue: 'I-001' }, LATER);
    s = person(s, { op: 'undo_conclusion', issue: 'I-001' }, LATER);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, LATER);
    // 見直し（確定のあとの回答）で出し直す：D-0001 を置き換える行
    s = answered(s, 'K-0001', '20 日締めに変わりました。', LAST);
    s = ai(
      s,
      [
        propose([
          {
            text: '請求は 20 日締めとする',
            supersedes: ['D-0001'],
            evidence: [{ path: 'answer:A-0002', quote: '20 日締めに変わりました。' }],
          },
        ]),
      ],
      memoryCtx(docs, { config, now: LAST }),
    );
    expect(stateOf(s, 'D-0001')).toBe('active');
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, '2026-04-04T09:00:00.000Z');
    expect(viewFacts(s).find((f) => f.id === 'D-0001')).toMatchObject({ state: 'superseded', supersededBy: 'D-0002' });
    expect(stateOf(s, 'D-0002')).toBe('active');
  });

  test('直して確定：行の文を直す（人が直した印）・書かなかった行は外す（却下）。区分・合意はそのまま', () => {
    const s = person(
      proposed(),
      {
        op: 'edit_conclusion',
        issue: 'I-001',
        text: '**請求は月末締め。**',
        facts: [{ id: 'D-0001', text: '請求は毎月末締めとする' }],
      },
      LATER,
    );
    expect(s.issues['I-001']?.conclusion).toMatchObject({
      state: 'approved',
      by: 'human',
      facts: ['D-0001', 'D-0002'],
    });
    expect(s.facts['D-0001']).toMatchObject({
      status: 'active',
      text: '請求は毎月末締めとする',
      by: 'human',
      kind: '確定',
      decidedAt: LATER,
    });
    expect(s.facts['D-0002']).toMatchObject({ status: 'rejected', reason: '直して確定で外した' });
    expect(s.inbox.at(-1)?.change).toContain('（決まったこと：D-0001）（外した行：D-0002）');
    // 行でない ID・案でない結論の行は直せない
    expect(
      errorsOf(
        tryHuman(proposed(), {
          op: 'edit_conclusion',
          issue: 'I-001',
          text: 'x',
          facts: [{ id: 'D-0009', text: 'y' }],
        }),
      ),
    ).toContain('D-0009 はこの結論の案の行ではありません');
    expect(errorsOf(tryHuman(s, { op: 'edit_conclusion', issue: 'I-001', text: 'x', facts: [] }))).toContain(
      '直せる結論の案の行がありません',
    );
  });

  test('却下：行も採らない（却下・理由）。決まったことに出ない', () => {
    const s = person(proposed(), { op: 'reject_conclusion', issue: 'I-001', reason: '締め日が違う' }, LATER);
    expect(s.issues['I-001']?.conclusion).toMatchObject({ state: 'rejected', reason: '締め日が違う' });
    expect([s.facts['D-0001']?.status, s.facts['D-0002']?.status]).toEqual(['rejected', 'rejected']);
    expect(s.facts['D-0001']?.reason).toBe('結論の案を却下した');
    expect(buildFactsExport(s, config, 'md', true).count).toBe(0);
    expect(s.inbox.at(-1)?.change).toContain('（採らなかった行：D-0001・D-0002）');
  });

  test('5 秒の元に戻す：結論も行も案に戻る（直して確定で外した行も）', () => {
    let s = person(proposed(), { op: 'approve_conclusion', issue: 'I-001' }, LATER);
    s = person(s, { op: 'undo_conclusion', issue: 'I-001' }, LATER);
    expect(s.issues['I-001']?.conclusion).toMatchObject({ state: 'proposed', decidedAt: null });
    expect([s.facts['D-0001'], s.facts['D-0002']].map((f) => [f?.status, f?.decidedAt])).toEqual([
      ['draft', null],
      ['draft', null],
    ]);
    s = person(
      s,
      {
        op: 'edit_conclusion',
        issue: 'I-001',
        text: '**請求は月末締め。**',
        facts: [{ id: 'D-0001', text: '請求は月末締めとする' }],
      },
      LAST,
    );
    s = person(s, { op: 'undo_conclusion', issue: 'I-001' }, LAST);
    expect([s.facts['D-0001']?.status, s.facts['D-0002']?.status]).toEqual(['draft', 'draft']);
    expect(s.facts['D-0002']?.reason).toBeNull();
  });

  test('あとから確定を取り消す：その確定で有効になった行は無効（理由「確定を取り消した」。記録は残る）。あとで足した決まりはそのまま', () => {
    let s = person(proposed(), { op: 'approve_conclusion', issue: 'I-001' }, LATER);
    s = ai(s, [
      {
        op: 'propose_fact',
        issue: 'I-001',
        text: '請求書は郵送する',
        evidence: [{ path: 'spec.md', quote: '月末締め' }],
      },
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] }, LATER);
    s = person(s, { op: 'reject_conclusion', issue: 'I-001', reason: '前提が違った' }, LAST);
    expect([s.facts['D-0001'], s.facts['D-0002']].map((f) => [f?.status, f?.reason])).toEqual([
      ['retired', '確定を取り消した'],
      ['retired', '確定を取り消した'],
    ]);
    expect(s.facts['D-0003']?.status).toBe('active');
    expect(s.inbox.at(-1)?.change).toContain('（無効にした決まり：D-0001・D-0002）');
  });
});
