// 決まりの食い違い：近い決まりを出す（apply の返り値・pull の digest）・raise_conflict の検査と作るもの・見直し中の導き方・
// 決着してから結論を決まりに分けて、古い方を置き換えるまで。
import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyInputSchema,
  buildDigest,
  buildView,
  nearApplied,
  progressOf,
  type State,
  sendInbox,
  viewFacts,
} from '../../src/shared';
import { aiStep, answered, humanStep, memoryCtx, NOW, stateWithSources, testConfig, unwrap } from '../support/memory';

const config = testConfig({ parties: ['発注元'] });
const docs = {
  'spec.md': [
    '# 見本',
    '請求は月末締めで翌月払い。',
    '解約は 30 日前までに申し出る。',
    '振込手数料は発注元が負担する。',
  ],
};
const ai = aiStep(docs, { config });
const person = humanStep({ config });
const tryAi = (s: State, raw: unknown[]) =>
  applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs, { config }));
const errorsOf = (r: { ok: boolean; errors?: readonly string[] }): string => (r.ok ? '' : (r.errors ?? []).join('\n'));
const reviewOf = (s: State, id: string) => viewFacts(s).find((f) => f.id === id)?.reviewIn;

/**
 * I-001 請求の締め日（決まり D-0001「請求は月末締めとする」）・I-002 請求書の送り方（K-0001「締め日は今も月末か」を発注元に聞く）。
 * D-0002「解約は 30 日前までに申し出る」は論点なし（契約）
 */
function base(): State {
  const s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', title: '請求の締め日', tags: ['請求'] },
    { op: 'add_issue', title: '請求書の送り方', tags: ['請求'] },
    {
      op: 'add_item',
      issue: 'I-002',
      text: '請求書の締め日は今も月末か',
      party: '発注元',
      evidence: [{ path: 'spec.md', quote: '月末締め' }],
    },
    {
      op: 'propose_fact',
      issue: 'I-001',
      text: '請求は月末締めとする',
      tags: ['請求'],
      evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
    },
    {
      op: 'propose_fact',
      issue: null,
      text: '解約は 30 日前までに申し出る',
      tags: ['契約'],
      evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
    },
  ]);
  return person(s, { op: 'approve_facts', facts: ['D-0001', 'D-0002'] });
}

/** base に、締め日が変わったという相手の答え（A-0001）が入った */
const withAnswer = (): State => answered(base(), 'K-0001', '締め日は 20 日に変わりました。');

const raise = (extra: Record<string, unknown> = {}) => ({
  op: 'raise_conflict',
  title: '締め日は月末か 20 日か',
  note: 'D-0001 は月末締め、A-0001 は 20 日締め',
  facts: ['D-0001'],
  with: { answer: 'A-0001' },
  evidence: [
    { path: 'spec.md', quote: '請求は月末締め' },
    { path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' },
  ],
  ...extra,
});

describe('近い決まりを出す（apply の返り値）', () => {
  test('作った回答に近い、今効いている決まりだけを出す（遠い決まりは出ない）', () => {
    const before = base();
    const after = answered(before, 'K-0001', '締め日は 20 日に変わりました。');
    expect(nearApplied(before, after)).toEqual([
      { target: 'A-0001', facts: [{ id: 'D-0001', text: '請求は月末締めとする', issue: 'I-001' }] },
    ]);
  });

  test('近いものが無ければ空', () => {
    const before = base();
    const after = ai(before, [{ op: 'add_issue', title: '画面の色' }]);
    expect(nearApplied(before, after)).toEqual([]);
  });

  test('決まりの候補：同じ列で一緒に出した候補・自分が置き換える決まりは出ない', () => {
    const before = base();
    const after = ai(before, [
      {
        op: 'propose_fact',
        issue: 'I-002',
        text: '請求は月末締め・翌月払いとする',
        tags: ['請求'],
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
      {
        op: 'propose_fact',
        issue: 'I-002',
        text: '請求は翌月払いとする',
        tags: ['請求'],
        supersedes: ['D-0001'],
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
    ]);
    expect(nearApplied(before, after)).toEqual([
      { target: 'D-0003', facts: [{ id: 'D-0001', text: '請求は月末締めとする', issue: 'I-001' }] },
    ]);
  });

  test('置き換え済み・無効の決まりは出ない', () => {
    let s = ai(base(), [
      {
        op: 'propose_fact',
        issue: 'I-001',
        text: '請求は月末締め・翌月払いとする',
        tags: ['請求'],
        supersedes: ['D-0001'],
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] });
    const nearIds = (from: State) =>
      nearApplied(from, answered(from, 'K-0001', '締め日は 20 日に変わりました。')).flatMap((n) =>
        n.facts.map((f) => f.id),
      );
    // D-0001 は D-0003 に置き換えられた
    expect(nearIds(s)).toEqual(['D-0003']);
    // D-0003 を無効にすると D-0001 がまた有効。D-0001 も無効にすると、近い決まりは無い
    s = person(s, { op: 'retire_fact', fact: 'D-0003', reason: '間違い' });
    expect(nearIds(s)).toEqual(['D-0001']);
    s = person(s, { op: 'retire_fact', fact: 'D-0001' });
    expect(nearIds(s)).toEqual([]);
  });

  test('もう食い違いを立てた組は出さない', () => {
    const s = ai(withAnswer(), [raise()]);
    const after = ai(s, [{ op: 'log', issue: 'I-002', text: 'メモ' }]);
    expect(nearApplied(withAnswer(), s)).toEqual([]);
    expect(nearApplied(s, after)).toEqual([]);
  });
});

describe('食い違いの確認（pull の digest）', () => {
  test('人が画面で書いた返事の回答に近い決まりを、その往復を渡すときだけ並べる', () => {
    const written = person(base(), { op: 'write_reply', item: 'K-0001', text: '締め日は 20 日に変わりました。' });
    const sent = unwrap(sendInbox(written, undefined, NOW));
    const pulled = buildDigest(sent.state, config, { now: NOW, rounds: [sent.round] });
    expect(pulled).toContain('### 食い違いの確認（ぶつかるなら raise_conflict。ぶつからなければ何もしない）');
    expect(pulled).toContain(
      '- A-0001「締め日は 20 日に変わりました。」（K-0001 への回答） ↔ D-0001「請求は月末締めとする」',
    );
    // ふつうの digest（往復を渡さない）・ほかの往復では出さない
    expect(buildDigest(sent.state, config, { now: NOW })).not.toContain('食い違いの確認');
    const other = unwrap(sendInbox(person(sent.state, { op: 'memo', issue: 'I-002', text: 'あとで' }), undefined, NOW));
    expect(buildDigest(other.state, config, { now: NOW, rounds: [other.round] })).not.toContain('食い違いの確認');
  });

  test('取り消した返事の回答は出さない', () => {
    let s = person(base(), { op: 'write_reply', item: 'K-0001', text: '締め日は 20 日に変わりました。' });
    s = person(s, { op: 'withdraw_reply', intake: 'T-0001' });
    const sent = unwrap(sendInbox(s, undefined, NOW));
    expect(buildDigest(sent.state, config, { now: NOW, rounds: [sent.round] })).not.toContain('食い違いの確認');
  });

  test('人が書いた決まりに近い有効な決まりも並べる。ぶつかるなら両方を facts に入れて立てられ、両方が見直し中になる', () => {
    const written = person(base(), {
      op: 'add_fact',
      text: '請求は 20 日締めとする',
      source: '12/02 の会議で口頭',
      agreedWith: '発注元',
    });
    const sent = unwrap(sendInbox(written, undefined, NOW));
    const pulled = buildDigest(sent.state, config, { now: NOW, rounds: [sent.round] });
    expect(pulled).toContain(
      '- D-0003「請求は 20 日締めとする」（人が書いた有効な決まり。ぶつかるなら両方を facts に入れ、with は省く） ↔ D-0001「請求は月末締めとする」',
    );
    expect(sent.round.changes).toContain(
      '人が決まり D-0003 を書いた：「請求は 20 日締めとする」（出どころ：12/02 の会議で口頭）',
    );
    const s = ai(sent.state, [
      raise({
        note: 'D-0001 は月末締め、D-0003 は 20 日締め',
        facts: ['D-0001', 'D-0003'],
        with: undefined,
        evidence: [
          { path: 'spec.md', quote: '請求は月末締め' },
          { path: 'intake:T-0001', quote: '請求は 20 日締めとする' },
        ],
      }),
    ]);
    expect(s.issues['I-003']?.conflict).toEqual({ facts: ['D-0001', 'D-0003'], answer: null, fact: null });
    expect(s.issues['I-003']?.log.at(-1)?.text).toContain(
      '食い違いを立てた：D-0001「請求は月末締めとする」 ↔ D-0003「請求は 20 日締めとする」',
    );
    expect([reviewOf(s, 'D-0001'), reviewOf(s, 'D-0003')]).toEqual(['I-003', 'I-003']);
    // 無効にした決まりは並べない
    const retired = unwrap(sendInbox(person(written, { op: 'retire_fact', fact: 'D-0003' }), undefined, NOW));
    expect(buildDigest(retired.state, config, { now: NOW, rounds: [retired.round] })).not.toContain('食い違いの確認');
  });
});

describe('raise_conflict', () => {
  test('新しい論点に、ぶつかっているもの・両方の根拠・札・決まりの論点への関連を作る。決まりは書き換えない', () => {
    const before = withAnswer();
    const s = ai(before, [raise()]);
    const issue = s.issues['I-003'];
    expect(issue).toMatchObject({
      title: '締め日は月末か 20 日か',
      gist: 'D-0001 は月末締め、A-0001 は 20 日締め',
      tags: ['請求'],
      conflict: { facts: ['D-0001'], answer: 'A-0001', fact: null },
      flags: [{ type: 'conflict', note: 'D-0001 は月末締め、A-0001 は 20 日締め', items: [] }],
      links: [{ to: 'I-001', type: 'conflicts', note: 'D-0001 は月末締め、A-0001 は 20 日締め' }],
    });
    expect(issue?.decided[0]?.evidence.map((e) => e.path)).toEqual(['spec.md', 'answer:A-0001']);
    expect(s.issues['I-001']?.log.at(-1)?.text).toContain('食い違いを立てた');
    expect(s.facts['D-0001']).toEqual(before.facts['D-0001']);
    // 回答の深掘りはそのまま（立てただけでは深掘り済みにしない）
    expect(s.answers['A-0001']?.explored).toBe(false);
    if (!issue) throw new Error('I-003 がありません');
    expect(progressOf(s, issue, '社内')).toMatchObject({
      phase: 'digging',
      turn: 'ai',
      next: '食い違いを確かめる（聞くことか、どちらを採るかの結論の案）',
    });
    const view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.issues.find((i) => i.id === 'I-003')?.conflict).toEqual({
      facts: ['D-0001'],
      answer: {
        id: 'A-0001',
        item: 'K-0001',
        about: '請求書の締め日は今も月末か',
        issue: 'I-002',
        text: '締め日は 20 日に変わりました。',
        from: null,
        via: 'extract',
        withdrawn: false,
      },
      fact: null,
    });
  });

  test('決まりの候補とぶつけられる（候補はそのまま）。同じ列の @ref も引ける', () => {
    const s = ai(base(), [
      {
        op: 'propose_fact',
        ref: 'new',
        issue: 'I-002',
        text: '請求は 20 日締めとする',
        tags: ['請求'],
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      },
      raise({ with: { fact: '@new' }, evidence: [{ path: 'spec.md', quote: '請求は月末締め' }] }),
    ]);
    expect(s.issues['I-003']?.conflict).toEqual({ facts: ['D-0001'], answer: null, fact: 'D-0003' });
    expect(s.facts['D-0003']?.status).toBe('proposed');
    expect(s.issues['I-003']?.links.map((l) => l.to)).toEqual(['I-001', 'I-002']);
  });

  test('有効でない決まり・有効な決まりを候補として・知らない決まり・取り消した返事の引用は失敗し、何も変えない', () => {
    let s = ai(withAnswer(), [
      {
        op: 'propose_fact',
        issue: 'I-001',
        text: '請求は翌月払いとする',
        tags: ['請求'],
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
    ]);
    s = person(s, { op: 'retire_fact', fact: 'D-0002' });
    s = person(s, { op: 'write_reply', item: 'K-0001', text: '20 日締めです' });
    s = person(s, { op: 'withdraw_reply', intake: 'T-0002' });
    const snapshot = structuredClone(s);
    expect(errorsOf(tryAi(s, [raise({ facts: ['D-0003'] })]))).toContain('有効な決まりとだけ');
    expect(errorsOf(tryAi(s, [raise({ facts: ['D-0002'] })]))).toContain('無効');
    expect(errorsOf(tryAi(s, [raise({ facts: ['D-0009'] })]))).toContain('D-0009 がありません');
    expect(errorsOf(tryAi(s, [raise({ with: { fact: 'D-0001' } })]))).toContain('候補だけ');
    expect(errorsOf(tryAi(s, [raise({ with: { answer: 'A-0002' } })]))).toContain('取り消した返事');
    expect(errorsOf(tryAi(s, [raise({ evidence: [{ path: 'intake:T-0002', quote: '20 日締めです' }] })]))).toContain(
      '取り消した返事',
    );
    expect(s).toEqual(snapshot);
    // 根拠なし・決まりなしは、境界で通さない
    expect(applyInputSchema.safeParse({ ops: [raise({ evidence: [] })] }).success).toBe(false);
    expect(applyInputSchema.safeParse({ ops: [raise({ facts: [] })] }).success).toBe(false);
  });
});

describe('見直し中（導く）と、決着してから決まりに分ける', () => {
  test('未決の食い違いの論点の決まりは見直し中。保留・確定で消え、確定のあと置き換える決まりを承認すると置き換え済み', () => {
    let s = ai(withAnswer(), [raise()]);
    expect(reviewOf(s, 'D-0001')).toBe('I-003');
    expect(reviewOf(s, 'D-0002')).toBeNull();
    expect(s.facts['D-0001']?.status).toBe('active');
    // 保留にすると消え、戻すとまた見直し中
    s = person(s, { op: 'park', issue: 'I-003', parked: true });
    expect(reviewOf(s, 'D-0001')).toBeNull();
    s = person(s, { op: 'park', issue: 'I-003', parked: false });
    expect(reviewOf(s, 'D-0001')).toBe('I-003');
    // 結論の案（まだ見直し中）→ 人が確定すると消え、AI が「結論を決まりに分ける」
    s = ai(s, [
      {
        op: 'propose_conclusion',
        issue: 'I-003',
        text: '締め日は 20 日に変える。',
        why: '発注元の新しい答え',
        evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
      },
    ]);
    expect(reviewOf(s, 'D-0001')).toBe('I-003');
    s = person(s, { op: 'approve_conclusion', issue: 'I-003' });
    expect(reviewOf(s, 'D-0001')).toBeNull();
    const issue = s.issues['I-003'];
    if (!issue) throw new Error('I-003 がありません');
    expect(progressOf(s, issue, '社内')).toMatchObject({ phase: 'settled', turn: 'ai', next: '結論を決まりに分ける' });
    expect(buildDigest(s, config, { now: NOW })).toContain('（食い違い：D-0001。');
    s = ai(s, [
      {
        op: 'propose_fact',
        issue: 'I-003',
        text: '請求は 20 日締めとする',
        tags: ['請求'],
        supersedes: ['D-0001'],
        evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
      },
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] });
    expect(viewFacts(s).find((f) => f.id === 'D-0001')).toMatchObject({ state: 'superseded', supersededBy: 'D-0003' });
  });

  test('確定すると札「食い違い」は手当てが要るものから外れ（記録は残る）、確定を取り消すと戻る', () => {
    let s = ai(withAnswer(), [
      raise(),
      {
        op: 'propose_conclusion',
        issue: 'I-003',
        text: '締め日は 20 日に変える。',
        why: '発注元の新しい答え',
        evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
      },
    ]);
    const shown = (st: State) => {
      const issue = buildView(st, config, { mode: 'static', now: NOW }).issues.find((i) => i.id === 'I-003');
      const digest = buildDigest(st, config, { now: NOW });
      return {
        flags: issue?.flags.map((f) => f.type),
        needs: digest.includes('- I-003「締め日は月末か 20 日か」：食い違い（'),
        count: digest.includes('食い違い 1'),
      };
    };
    expect(shown(s)).toEqual({ flags: ['conflict'], needs: true, count: true });
    s = person(s, { op: 'approve_conclusion', issue: 'I-003' });
    expect(shown(s)).toEqual({ flags: [], needs: false, count: false });
    expect(s.issues['I-003']?.flags.map((f) => f.type)).toEqual(['conflict']);
    s = person(s, { op: 'undo_conclusion', issue: 'I-003' });
    expect(shown(s)).toEqual({ flags: ['conflict'], needs: true, count: true });
  });

  test('別の論点の決まりで置き換えると、元の論点の確定した結論は見直し。出し直して確定すれば外れ、分け直さない。同じ論点の中の置き換えは見直しにしない', () => {
    const at = (d: number) => `2026-04-0${d}T09:00:00.000Z`;
    const aiAt = (s: State, raw: unknown[], d: number) => ai(s, raw, memoryCtx(docs, { config, now: at(d) }));
    const conclude = (issue: string, text: string) => ({
      op: 'propose_conclusion',
      issue,
      text,
      why: '根拠のとおり',
      evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
    });
    const phaseOf = (s: State, id: string) => {
      const issue = s.issues[id];
      if (!issue) throw new Error(`${id} がありません`);
      return progressOf(s, issue, '社内');
    };
    // I-001 の結論（D-0001 のもと）を確定してから、食い違いの論点 I-003 で D-0001 を置き換える
    let s = aiAt(withAnswer(), [conclude('I-001', '請求は月末締めとする。'), raise()], 2);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, at(2));
    expect(phaseOf(s, 'I-001').phase).toBe('settled');
    s = aiAt(s, [conclude('I-003', '締め日は 20 日に変える。')], 3);
    s = person(s, { op: 'approve_conclusion', issue: 'I-003' }, at(3));
    s = aiAt(
      s,
      [
        {
          op: 'propose_fact',
          issue: 'I-003',
          text: '請求は 20 日締めとする',
          supersedes: ['D-0001'],
          evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
        },
      ],
      3,
    );
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] }, at(4));
    expect(phaseOf(s, 'I-001')).toMatchObject({
      phase: 'review',
      turn: 'ai',
      next: '結論を見直す',
      reviewReasons: ['D-0001 を D-0003（I-003）で置き換えた'],
    });
    // 結論を出し直して確定すると外れる。置き換えた先が決まりなので、分け直さない
    s = aiAt(s, [conclude('I-001', '請求は 20 日締めとする（I-003 で変えた）。')], 5);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, at(6));
    expect(phaseOf(s, 'I-001')).toMatchObject({ phase: 'settled', turn: 'none', next: '確定' });

    // 同じ論点の中の置き換えは見直しにしない
    let same = aiAt(base(), [conclude('I-001', '請求は月末締めとする。')], 2);
    same = person(same, { op: 'approve_conclusion', issue: 'I-001' }, at(2));
    same = aiAt(
      same,
      [
        {
          op: 'propose_fact',
          issue: 'I-001',
          text: '請求は月末締め・翌月払いとする',
          supersedes: ['D-0001'],
          evidence: [{ path: 'spec.md', quote: '翌月払い' }],
        },
      ],
      3,
    );
    same = person(same, { op: 'approve_facts', facts: ['D-0003'] }, at(4));
    expect(phaseOf(same, 'I-001').phase).toBe('settled');
  });

  test('まとめると、まとめた先が食い違いを引き継ぐ', () => {
    let s = ai(withAnswer(), [raise()]);
    s = ai(s, [{ op: 'merge_issues', from: ['I-003'], into: 'I-002' }]);
    expect(s.issues['I-002']?.conflict).toEqual({ facts: ['D-0001'], answer: 'A-0001', fact: null });
    expect(s.issues['I-003']?.conflict).toBeNull();
    expect(reviewOf(s, 'D-0001')).toBe('I-002');
  });
});
