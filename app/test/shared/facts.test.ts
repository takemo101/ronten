// 決まり（facts）：候補の検査・人の op の遷移・置き換えの導き方・論点の統合・view・digest・書き出し・ナレッジ・recall。
import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildDigest,
  buildFactsExport,
  buildKnowledge,
  buildRecall,
  buildView,
  humanOpSchema,
  progressOf,
  type State,
  viewFacts,
} from '../../src/shared';
import { aiStep, answered, humanCtx, humanStep, memoryCtx, NOW, stateWithSources, testConfig } from '../support/memory';

const config = testConfig({ parties: [{ name: '発注元', aliases: ['先方'] }] });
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
const tryHuman = (s: State, raw: unknown) => applyHumanOp(s, humanOpSchema.parse(raw), humanCtx({ config }));
const errorsOf = (r: { ok: boolean; errors?: readonly string[] }): string => (r.ok ? '' : (r.errors ?? []).join('\n'));

const fact = (text: string, quote: string, extra: Record<string, unknown> = {}) => ({
  op: 'propose_fact',
  issue: 'I-001',
  text,
  evidence: [{ path: 'spec.md', quote }],
  ...extra,
});

/**
 * I-001 請求の締め日：発注元に聞いて答えが来て、結論を確定した。前の版（版 8 まで）の結論なので行を持たない（移行で facts: null）＝
 * 確定のあと AI が「結論を決まりに分ける」で候補を出す。I-002 解約：未着手
 */
function settled(): State {
  let s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', title: '請求の締め日', tags: ['請求'] },
    {
      op: 'add_item',
      issue: 'I-001',
      text: '締め日は月末で確定か',
      party: '発注元',
      evidence: [{ path: 'spec.md', quote: '月末締め' }],
    },
    { op: 'add_issue', title: '解約の期限' },
  ]);
  s = answered(s, 'K-0001', '月末締めで確定です。');
  s = ai(s, [
    { op: 'explore', answer: 'A-0001', note: '足すことは無い' },
    {
      op: 'propose_conclusion',
      issue: 'I-001',
      text: '請求は**月末締め**・翌月払いとする。',
      why: '発注元の回答',
      evidence: [{ path: 'answer:A-0001', quote: '月末締めで確定です。' }],
      facts: [],
    },
  ]);
  s = person(s, { op: 'approve_conclusion', issue: 'I-001' });
  const c = s.issues['I-001']?.conclusion;
  if (c) c.facts = null;
  return s;
}

describe('propose_fact（AI は候補を出すだけ）', () => {
  test('区分は省くと先頭、合意は根拠の回答の確認先。候補（proposed）で、論点の経緯に残る', () => {
    const s = ai(settled(), [
      {
        op: 'propose_fact',
        issue: 'I-001',
        text: '請求は月末締めとする',
        evidence: [{ path: 'answer:A-0001', quote: '月末締めで確定です。' }],
      },
    ]);
    expect(s.facts['D-0001']).toMatchObject({
      kind: '確定',
      agreedWith: '発注元',
      issue: 'I-001',
      status: 'proposed',
      by: 'ai',
      supersedes: [],
      decidedAt: null,
    });
    expect(s.facts['D-0001']?.evidence[0]).toMatchObject({ verified: true });
    expect(s.seq.fact).toBe(1);
    expect(s.issues['I-001']?.log.at(-1)?.text).toContain('決まりの候補 D-0001');
  });

  test('合意の別名は名前に、社内・null は社内だけ（null）。資料の根拠だけなら社内だけ。論点なしも出せる', () => {
    const s = ai(settled(), [
      fact('振込手数料は発注元が負担する', '振込手数料は発注元が負担', { agreedWith: '先方', agreedAt: '2026-03-10' }),
      fact('解約は 30 日前までとする', '解約は 30 日前', { agreedWith: '社内', issue: null, ext: 'REQ-0006' }),
      fact('翌月払いとする', '翌月払い', { kind: '進める前提' }),
    ]);
    expect(s.facts['D-0001']).toMatchObject({ agreedWith: '発注元', agreedAt: '2026-03-10' });
    expect(s.facts['D-0002']).toMatchObject({ agreedWith: null, issue: null, ext: 'REQ-0006' });
    expect(s.facts['D-0003']).toMatchObject({ agreedWith: null, kind: '進める前提' });
  });

  test('issue を省くと論点なし：会話で言われた決まりを、同じ列の取り込みを根拠に候補にする', () => {
    const s = ai(settled(), [
      {
        op: 'add_intake',
        ref: 't',
        label: '利用者の話（12/02 の定例で口頭）',
        text: '解約は 30 日前までに書面で、に決まった',
      },
      {
        op: 'propose_fact',
        text: '解約は 30 日前までに書面で申し出る',
        agreedWith: '発注元',
        agreedAt: '2026-12-02',
        evidence: [{ path: 'intake:@t', quote: '解約は 30 日前までに書面で' }],
      },
    ]);
    expect(s.facts['D-0001']).toMatchObject({ issue: null, status: 'proposed', agreedWith: '発注元' });
    expect(s.facts['D-0001']?.evidence[0]).toMatchObject({ path: 'intake:T-0002', verified: true });
  });

  test('知らない区分・知らない相手・照合できない引用・閉じた論点は失敗し、状態を変えない', () => {
    const before = settled();
    const snapshot = structuredClone(before);
    expect(errorsOf(tryAi(before, [fact('x を決める', '月末締め', { kind: '未定' })]))).toContain('factKinds');
    expect(errorsOf(tryAi(before, [fact('x を決める', '月末締め', { agreedWith: '知らない会社' })]))).toContain(
      '知らない確認先',
    );
    expect(tryAi(before, [fact('x を決める', '資料に無い引用です')]).ok).toBe(false);
    expect(applyInputSchema.safeParse({ ops: [fact('x を決める', '月末締め', { agreedAt: '3月10日' })] }).success).toBe(
      false,
    );
    const merged = ai(before, [{ op: 'merge_issues', from: ['I-002'], into: 'I-001' }]);
    expect(tryAi(merged, [fact('x を決める', '月末締め', { issue: 'I-002' })]).ok).toBe(false);
    expect(before).toEqual(snapshot);
  });

  test('置き換えられるのは有効な決まりだけ（候補・置き換え済み・無い決まりは失敗）', () => {
    let s = ai(settled(), [fact('請求は月末締めとする', '月末締め')]);
    expect(errorsOf(tryAi(s, [fact('請求は 20 日締めとする', '月末締め', { supersedes: ['D-0001'] })]))).toContain(
      '有効な決まりだけ',
    );
    expect(tryAi(s, [fact('x を決める', '月末締め', { supersedes: ['D-0009'] })]).ok).toBe(false);
    s = person(s, { op: 'approve_facts', facts: ['D-0001'] });
    s = ai(s, [fact('請求は 20 日締めとする', '月末締め', { supersedes: ['D-0001'] })]);
    // 候補のうちは、まだ置き換えていない
    expect(viewFacts(s).map((f) => [f.id, f.state, f.supersededBy])).toEqual([
      ['D-0001', 'active', null],
      ['D-0002', 'proposed', null],
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0002'] });
    expect(viewFacts(s).map((f) => [f.id, f.state, f.supersededBy])).toEqual([
      ['D-0001', 'superseded', 'D-0002'],
      ['D-0002', 'active', null],
    ]);
    expect(s.facts['D-0001']?.status).toBe('active');
    expect(tryAi(s, [fact('x を決める', '月末締め', { supersedes: ['D-0001'] })]).ok).toBe(false);
    // 置き換えた決まりを取り消すと、古い決まりがまた効く
    s = person(s, { op: 'retire_fact', fact: 'D-0002', reason: '20 日締めは誤り' });
    expect(viewFacts(s).map((f) => [f.id, f.state])).toEqual([
      ['D-0001', 'active'],
      ['D-0002', 'retired'],
    ]);
  });
});

describe('add_fact（人が決まりを書く）', () => {
  const written = {
    op: 'add_fact',
    text: '解約は 30 日前までに書面で申し出る',
    source: '12/02 の会議で口頭',
    agreedWith: '先方',
    agreedAt: '2026-12-02',
  };

  test('そのまま有効な決まりになり、出どころと文を書いたとおりに残した取り込みを根拠にする。論点なし', () => {
    const s = person(settled(), written);
    expect(s.facts['D-0001']).toMatchObject({
      text: '解約は 30 日前までに書面で申し出る',
      kind: '確定',
      agreedWith: '発注元',
      agreedAt: '2026-12-02',
      issue: null,
      status: 'active',
      by: 'human',
      decidedAt: NOW,
      supersedes: [],
    });
    const intake = s.intakes['T-0002'];
    expect(intake?.text).toBe('出どころ：12/02 の会議で口頭\n解約は 30 日前までに書面で申し出る');
    expect(intake?.read).toBe(true);
    expect(s.facts['D-0001']?.evidence).toEqual([
      expect.objectContaining({ path: 'intake:T-0002', quote: intake?.text, verified: true }),
    ]);
    expect(viewFacts(s).find((f) => f.id === 'D-0001')?.state).toBe('active');
    // 受信箱（往復の記録）の文
    expect(s.inbox.at(-1)?.change).toBe(
      '人が決まり D-0001 を書いた：「解約は 30 日前までに書面で申し出る」（出どころ：12/02 の会議で口頭）',
    );
    // 取り消しは今の「無効にする」
    expect(person(s, { op: 'retire_fact', fact: 'D-0001' }).facts['D-0001']?.status).toBe('retired');
  });

  test('合意の相手を省くと社内だけ、区分を省くと先頭。知らない区分・相手は失敗し、何も書かない', () => {
    const s = person(settled(), { op: 'add_fact', text: '振込手数料は当社が持つ', source: 'メールで合意' });
    expect(s.facts['D-0001']).toMatchObject({ agreedWith: null, kind: '確定', agreedAt: null });
    const before = settled();
    const snapshot = structuredClone(before);
    expect(errorsOf(tryHuman(before, { ...written, kind: '未定' }))).toContain('factKinds');
    expect(tryHuman(before, { ...written, agreedWith: '知らない会社' }).ok).toBe(false);
    expect(before).toEqual(snapshot);
  });

  test('出どころ・文が空なら受け取らない。AI の op としては使えない（人だけ）', () => {
    expect(humanOpSchema.safeParse({ ...written, source: '  ' }).success).toBe(false);
    expect(humanOpSchema.safeParse({ ...written, text: '' }).success).toBe(false);
    expect(humanOpSchema.safeParse({ op: 'add_fact', text: '決まり' }).success).toBe(false);
    expect(applyInputSchema.safeParse({ ops: [written] }).success).toBe(false);
  });
});

describe('人の op（承認・元に戻す・直す・却下・取り消し）', () => {
  const proposed = () => ai(settled(), [fact('請求は月末締めとする', '月末締め'), fact('翌月払いとする', '翌月払い')]);

  test('承認で有効（承認した時刻）、元に戻すで候補（時刻を消す）。受信箱に文が積まれる', () => {
    let s = person(proposed(), { op: 'approve_facts', facts: ['D-0001', 'D-0002'] });
    expect(s.facts['D-0001']).toMatchObject({ status: 'active', decidedAt: NOW });
    expect(s.inbox.at(-1)?.change).toBe('決まりの候補 2 件を承認した（D-0001・D-0002）');
    s = person(s, { op: 'undo_facts', facts: ['D-0002'] });
    expect(s.facts['D-0002']).toMatchObject({ status: 'proposed', decidedAt: null });
    s = person(s, { op: 'approve_facts', facts: ['D-0002'] });
    expect(s.inbox.at(-1)?.change).toBe('D-0002 を決まりにした：「翌月払いとする」');
  });

  test('1 つでも状態が違えば、どれも承認しない（状態を返さない）', () => {
    const s = person(proposed(), { op: 'approve_facts', facts: ['D-0001'] });
    const r = tryHuman(s, { op: 'approve_facts', facts: ['D-0002', 'D-0001'] });
    expect(errorsOf(r)).toContain('D-0001 は有効です');
    expect(s.facts['D-0002']?.status).toBe('proposed');
    expect(tryHuman(s, { op: 'approve_facts', facts: ['D-0009'] }).ok).toBe(false);
    expect(tryHuman(s, { op: 'undo_facts', facts: ['D-0002'] }).ok).toBe(false);
  });

  test('却下は候補だけ（理由を残す）、取り消しは有効だけ。却下・取り消したものは直せない', () => {
    let s = person(proposed(), { op: 'reject_fact', fact: 'D-0002', reason: '結論に無い' });
    expect(s.facts['D-0002']).toMatchObject({ status: 'rejected', reason: '結論に無い' });
    expect(tryHuman(s, { op: 'approve_facts', facts: ['D-0002'] }).ok).toBe(false);
    expect(tryHuman(s, { op: 'retire_fact', fact: 'D-0001' }).ok).toBe(false);
    expect(tryHuman(s, { op: 'edit_fact', fact: 'D-0002', text: '直す' }).ok).toBe(false);
    s = person(s, { op: 'approve_facts', facts: ['D-0001'] });
    expect(tryHuman(s, { op: 'reject_fact', fact: 'D-0001' }).ok).toBe(false);
    s = person(s, { op: 'retire_fact', fact: 'D-0001' });
    expect(s.facts['D-0001']).toMatchObject({ status: 'retired', reason: null });
  });

  test('直すのは候補・有効：状態は変えず、区分は設定のもの、合意は別名を名前に・null は社内だけ', () => {
    let s = person(proposed(), {
      op: 'edit_fact',
      fact: 'D-0001',
      text: '請求は月末締めで確定',
      kind: '今回対応',
      agreedWith: '先方',
    });
    expect(s.facts['D-0001']).toMatchObject({
      text: '請求は月末締めで確定',
      kind: '今回対応',
      agreedWith: '発注元',
      status: 'proposed',
      by: 'human',
    });
    s = person(s, { op: 'edit_fact', fact: 'D-0001', text: '請求は月末締め', agreedWith: null });
    expect(s.facts['D-0001']).toMatchObject({ kind: '今回対応', agreedWith: null });
    expect(tryHuman(s, { op: 'edit_fact', fact: 'D-0001', text: 'x', kind: '未定' }).ok).toBe(false);
  });
});

describe('段階・論点の統合', () => {
  test('前の版の結論：確定し直すと、また分ける（AI の番）。候補を全部却下したら、もう分けない（AI の番に戻さない）', () => {
    let s = ai(settled(), [fact('請求は月末締めとする', '月末締め')]);
    s = person(s, { op: 'reject_fact', fact: 'D-0001', reason: '決まりにするほどでない' });
    const issue = () => {
      const found = s.issues['I-001'];
      if (!found) throw new Error('I-001 がありません');
      return found;
    };
    expect(progressOf(s, issue(), '社内')).toMatchObject({ turn: 'none', next: '確定' });
    expect(buildDigest(s, config, { now: NOW })).not.toContain('：結論を決まりに分ける');
    s = ai(s, [fact('請求は月末締め・翌月払い', '月末締め')]);
    s = person(s, { op: 'approve_facts', facts: ['D-0002'] });
    expect(progressOf(s, issue(), '社内')).toMatchObject({ turn: 'none' });
    s = person(
      s,
      { op: 'edit_conclusion', issue: 'I-001', text: '請求は月末締め・翌々月払い' },
      '2026-04-02T09:00:00.000Z',
    );
    expect(progressOf(s, issue(), '社内').next).toBe('結論を決まりに分ける');
  });

  test('merge_issues は、まとめた論点の決まりを、まとめた先へ付け替える', () => {
    let s = ai(settled(), [fact('解約は 30 日前までとする', '解約は 30 日前', { issue: 'I-002' })]);
    s = ai(s, [{ op: 'merge_issues', from: ['I-002'], into: 'I-001' }]);
    expect(s.facts['D-0001']?.issue).toBe('I-001');
  });
});

describe('view・digest', () => {
  function withFacts(): State {
    let s = ai(settled(), [
      {
        op: 'add_item',
        issue: 'I-002',
        text: '振込手数料の負担先はどちらか',
        evidence: [{ path: 'spec.md', quote: '振込手数料' }],
      },
      {
        op: 'add_item',
        issue: 'I-002',
        text: '解約の期限はいつか',
        evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
      },
      fact('請求は月末締めとする', '月末締め'),
      fact('振込手数料は発注元が負担する', '振込手数料は発注元が負担', { issue: null }),
      fact('翌月払いとする', '翌月払い'),
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0001', 'D-0002'] });
    return s;
  }

  test('決まりの全件と区分、論点の有効な数、候補の todo（論点なしも）、未決の質問に関係する決まり', () => {
    let s = withFacts();
    s = ai(s, [fact('解約は書面で申し出る', '解約は 30 日前', { issue: null })]);
    const view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.facts.map((f) => [f.id, f.state])).toEqual([
      ['D-0001', 'active'],
      ['D-0002', 'active'],
      ['D-0003', 'proposed'],
      ['D-0004', 'proposed'],
    ]);
    expect(view.factKinds).toEqual(config.factKinds);
    expect(view.issues.find((i) => i.id === 'I-001')?.counts.facts).toBe(1);
    expect(view.todo.filter((t) => t.kind === 'facts').map((t) => [t.issue, t.text])).toEqual([
      ['I-001', '「請求の締め日」：決まりの候補を確かめる（1 件）'],
      [null, '論点なし：決まりの候補を確かめる（1 件）'],
    ]);
    const items = view.issues.find((i) => i.id === 'I-002')?.items ?? [];
    expect(items.map((i) => [i.id, i.relatedFacts])).toEqual([
      ['K-0002', ['D-0002']],
      ['K-0003', []],
    ]);
    // 答えの出た質問には添えない
    expect(view.issues.find((i) => i.id === 'I-001')?.items[0]?.relatedFacts).toEqual([]);
  });

  test('digest：前の版の結論を決まりに分ける論点（結論の文）・承認待ちの数・却下された候補（理由）', () => {
    let s = settled();
    let digest = buildDigest(s, config, { now: NOW });
    expect(digest).toContain('### 決まり');
    expect(digest).toContain(
      'I-001「請求の締め日」：結論を決まりに分ける（前の版の結論）。結論「請求は**月末締め**・翌月払いとする。」',
    );
    expect(digest).toContain('- I-001「請求の締め日」：結論を決まりに分ける\n');
    s = ai(s, [fact('請求は月末締めとする', '月末締め'), fact('翌月払いとする', '翌月払い')]);
    s = person(s, { op: 'reject_fact', fact: 'D-0002', reason: '結論と重なる' });
    digest = buildDigest(s, config, { now: NOW });
    expect(digest).toContain('承認待ちの候補：1 件');
    expect(digest).toContain('却下された候補 D-0002（I-001）：「翌月払いとする」（理由：結論と重なる）');
    expect(digest).not.toContain('：結論を決まりに分ける。');
  });
});

describe('書き出し・ナレッジ・recall', () => {
  function exported(): State {
    let s = ai(settled(), [
      fact('請求は月末締めとする', '月末締め', { agreedAt: '2026-03-10' }),
      fact('振込手数料は | 発注元が負担する', '振込手数料は発注元が負担', {
        issue: null,
        ext: 'REQ-0006',
        kind: '次期',
      }),
    ]);
    s = person(s, { op: 'approve_facts', facts: ['D-0001', 'D-0002'] });
    s = ai(s, [
      fact('請求は 20 日締めとする', '月末締め', { supersedes: ['D-0001'], agreedWith: '先方' }),
      fact('候補のまま', '翌月払い'),
    ]);
    return person(s, { op: 'approve_facts', facts: ['D-0003'] });
  }

  test('md：要件の一覧の表（有効だけ。--all で置き換え済みも）。合意 null は社内だけ。合意した日は分かったときだけ', () => {
    const s = exported();
    const md = buildFactsExport(s, config, 'md', false);
    expect(md.count).toBe(2);
    expect(md.text).toContain('| 番号 | 外部の番号 | 決まり | 区分 | 合意 | 合意した日 | 論点 |');
    // 合意した日が分からない決まりは空（承認した日を出さない）
    expect(md.text).toContain('| D-0002 | REQ-0006 | 振込手数料は \\| 発注元が負担する | 次期 | 社内だけ |  |  |');
    expect(md.text).toContain('| D-0003 |  | 請求は 20 日締めとする | 確定 | 発注元 |  | I-001 請求の締め日 |');
    expect(md.text).not.toContain('D-0001');
    expect(md.text).not.toContain('候補のまま');
    const all = buildFactsExport(s, config, 'md', true);
    expect(all.count).toBe(3);
    expect(all.text).toContain(
      '| D-0001 |  | 請求は月末締めとする（置き換え済み → D-0003） | 確定 | 社内だけ | 2026-03-10 | I-001 請求の締め日 |',
    );
  });

  test('csv は BOM つきで同じ列、brief は区分ごとの短い要約', () => {
    const s = exported();
    const csv = buildFactsExport(s, config, 'csv', false).text;
    expect(csv.startsWith('\uFEFF番号,外部の番号,決まり,区分,合意,合意した日,論点\r\n')).toBe(true);
    expect(csv).toContain('D-0003,,請求は 20 日締めとする,確定,発注元,,I-001 請求の締め日\r\n');
    const brief = buildFactsExport(s, config, 'brief', false).text;
    expect(brief).toContain('## 確定\n\n- D-0003 請求は 20 日締めとする（確定・発注元）');
    expect(brief).toContain('## 次期\n\n- D-0002 振込手数料は | 発注元が負担する（次期・社内だけ。REQ-0006）');
    expect(brief.indexOf('## 確定')).toBeLessThan(brief.indexOf('## 次期'));
  });

  test('ナレッジの論点のファイルに今効いている決まり、recall に近い決まり', () => {
    const s = exported();
    const file = buildKnowledge(s, config).find((f) => f.path === 'I-001.md')?.text ?? '';
    expect(file).toContain('## 決まり\n\n- D-0003 請求は 20 日締めとする（確定・発注元）');
    expect(file).not.toContain('D-0001');
    const r = buildRecall(s, config, { query: '振込手数料はだれが負担するか' });
    expect(r.ok && r.value.facts.map((f) => f.id)).toEqual(['D-0002']);
    expect(r.ok && r.value.digest).toContain('## 近い決まり');
  });
});
