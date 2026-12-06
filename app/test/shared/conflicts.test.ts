// 決まりの食い違い：近い決まりを出す（apply の返り値・pull の digest）・raise_conflict の検査と、付ける論点（新しい情報の論点 →
// 古い決まりの論点 → 新しい論点）・どちらを採るか（人の resolve_conflict。新しい方を採ると、置き換える結論の案を確定 1 回で）・
// 見直し中の導き方。
import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildDigest,
  buildView,
  humanOpSchema,
  nearApplied,
  progressOf,
  type State,
  sendInbox,
  viewFacts,
} from '../../src/shared';
import {
  aiStep,
  answered,
  humanCtx,
  humanStep,
  memoryCtx,
  NOW,
  stateWithSources,
  testConfig,
  unwrap,
} from '../support/memory';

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
const tryHuman = (s: State, raw: unknown) => applyHumanOp(s, humanOpSchema.parse(raw), humanCtx({ config }));
const errorsOf = (r: { ok: boolean; errors?: readonly string[] }): string => (r.ok ? '' : (r.errors ?? []).join('\n'));
const reviewOf = (s: State, id: string) => viewFacts(s).find((f) => f.id === id)?.reviewIn;
/** その日の時刻（2026-04-0d）。NOW は 1 日 */
const at = (d: number) => `2026-04-0${d}T09:00:00.000Z`;
const aiAt = (s: State, raw: unknown[], d: number) => ai(s, raw, memoryCtx(docs, { config, now: at(d) }));
const progress = (s: State, id: string) => {
  const issue = s.issues[id];
  if (!issue) throw new Error(`${id} がありません`);
  return progressOf(s, issue, '社内');
};
const roomOf = (s: State, id: string) =>
  buildView(s, config, { mode: 'static', now: NOW }).issues.find((i) => i.id === id);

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

  test('人が書いた決まりに近い有効な決まりも並べる。ぶつかるなら両方を facts に入れて付けられ、両方が見直し中になる', () => {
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
    // 人が書いた決まりは論点なしなので、古い決まりの論点（I-001）に付く
    expect(s.issues['I-001']?.conflicts).toMatchObject([{ facts: ['D-0001', 'D-0003'], answer: null, fact: null }]);
    expect(s.issues['I-001']?.log.at(-1)?.text).toBe(
      'I-001「請求の締め日」に食い違いを付けた：D-0001「請求は月末締めとする」 ↔ D-0003「請求は 20 日締めとする」',
    );
    expect([reviewOf(s, 'D-0001'), reviewOf(s, 'D-0003')]).toEqual(['I-001', 'I-001']);
    // 有効な決まりどうしは、新しい決まりが新しい方
    expect(roomOf(s, 'I-001')?.conflict).toMatchObject({ stage: 'pending', facts: ['D-0001'], fact: 'D-0003' });
    // 無効にした決まりは並べない
    const retired = unwrap(sendInbox(person(written, { op: 'retire_fact', fact: 'D-0003' }), undefined, NOW));
    expect(buildDigest(retired.state, config, { now: NOW, rounds: [retired.round] })).not.toContain('食い違いの確認');
  });
});

describe('raise_conflict（新しい情報が入った論点に付ける）', () => {
  test('回答の質問の論点に付ける（新しい論点を立てない）：両方の根拠・札（導く）・決まりの論点への関連・見直し中・人の番。決まりは書き換えず、回答は深掘り済みにしない', () => {
    const before = withAnswer();
    const s = ai(before, [raise()]);
    expect(s.issues['I-003']).toBeUndefined();
    const issue = s.issues['I-002'];
    expect(issue?.conflicts).toMatchObject([
      {
        facts: ['D-0001'],
        answer: 'A-0001',
        fact: null,
        note: 'D-0001 は月末締め、A-0001 は 20 日締め',
        at: NOW,
        resolved: null,
      },
    ]);
    expect(issue?.conflicts[0]?.evidence.map((e) => e.path)).toEqual(['spec.md', 'answer:A-0001']);
    expect(issue?.links).toEqual([{ to: 'I-001', type: 'conflicts', note: 'D-0001 は月末締め、A-0001 は 20 日締め' }]);
    // 札は保存しない（決着していない食い違いから導く）。わかっていることにも置かない
    expect(issue?.flags).toEqual([]);
    expect(issue?.decided).toEqual([]);
    const change =
      'I-002「請求書の送り方」に食い違いを付けた：D-0001「請求は月末締めとする」 ↔ A-0001「締め日は 20 日に変わりました。」';
    expect(issue?.log.at(-1)?.text).toBe(change);
    expect(s.issues['I-001']?.log.at(-1)?.text).toBe(change);
    expect(s.facts['D-0001']).toEqual(before.facts['D-0001']);
    expect(s.answers['A-0001']?.explored).toBe(false);
    expect(reviewOf(s, 'D-0001')).toBe('I-002');
    expect(progress(s, 'I-002')).toMatchObject({ turn: 'you', next: '食い違い：どちらを採るか決める' });
    const view = buildView(s, config, { mode: 'static', now: NOW });
    const room = view.issues.find((i) => i.id === 'I-002');
    expect(room?.flags).toEqual([{ type: 'conflict', note: 'D-0001 は月末締め、A-0001 は 20 日締め', items: [] }]);
    expect(room?.conflict).toMatchObject({
      stage: 'pending',
      note: 'D-0001 は月末締め、A-0001 は 20 日締め',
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
    expect(view.todo[0]).toMatchObject({ kind: 'conflict', issue: 'I-002' });
  });

  test('決まりの候補なら候補の論点に付ける。候補にも論点が無ければ古い決まりの論点に。@ref は付けた論点を指す', () => {
    const candidate = (issue: string | null) => ({
      op: 'propose_fact',
      ref: 'new',
      issue,
      text: '請求は 20 日締めとする',
      tags: ['請求'],
      evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
    });
    const withFact = { with: { fact: '@new' }, evidence: [{ path: 'spec.md', quote: '請求は月末締め' }] };
    const s = ai(base(), [
      candidate('I-002'),
      raise({ ref: 'c', ...withFact }),
      { op: 'log', issue: '@c', text: '付けた論点を @ref で引ける' },
    ]);
    expect(s.issues['I-002']?.conflicts).toMatchObject([{ facts: ['D-0001'], answer: null, fact: 'D-0003' }]);
    expect(s.facts['D-0003']?.status).toBe('proposed');
    expect(s.issues['I-002']?.log.at(-1)?.text).toBe('付けた論点を @ref で引ける');
    const loose = ai(base(), [candidate(null), raise(withFact)]);
    expect(loose.issues['I-001']?.conflicts).toMatchObject([{ facts: ['D-0001'], fact: 'D-0003' }]);
    // 自分の論点へは関連を付けない
    expect(loose.issues['I-001']?.links).toEqual([]);
  });

  test('回答・候補・決まりのどれにも論点が無ければ、新しい論点を立てる（この場合だけ。title が要る）', () => {
    const document = {
      title: undefined,
      note: 'D-0002 は 30 日前、資料にも 30 日前とあるが書面かどうかが違う',
      facts: ['D-0002'],
      with: undefined,
      evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
    };
    expect(errorsOf(tryAi(base(), [raise(document)]))).toContain('title を書いてください');
    const s = ai(base(), [raise({ ...document, title: '解約の申し出の形' })]);
    expect(s.issues['I-003']).toMatchObject({
      title: '解約の申し出の形',
      gist: document.note,
      tags: ['契約'],
      conflicts: [{ facts: ['D-0002'], answer: null, fact: null, resolved: null }],
    });
    expect(s.issues['I-003']?.log.at(-1)?.text).toContain(
      'に食い違いを立てた：D-0002「解約は 30 日前までに申し出る」 ↔ 資料',
    );
    expect(progress(s, 'I-003')).toMatchObject({ phase: 'digging', turn: 'you' });
    expect(roomOf(s, 'I-003')?.conflict).toMatchObject({ facts: ['D-0002'], answer: null, fact: null });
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

describe('どちらを採るか（人の resolve_conflict。AI は使えない）', () => {
  test('今の決まりのまま：食い違いを閉じ、見直し中・札・人の番が外れる。回答は記録に残る（AI が読む）。元に戻すで未決に戻る', () => {
    let s = ai(withAnswer(), [raise()]);
    s = person(s, { op: 'resolve_conflict', issue: 'I-002', take: 'keep' }, at(2));
    expect(s.issues['I-002']?.conflicts[0]?.resolved).toEqual({ at: at(2), take: 'keep' });
    expect(reviewOf(s, 'D-0001')).toBeNull();
    expect(roomOf(s, 'I-002')).toMatchObject({ conflict: null, flags: [] });
    expect(s.answers['A-0001']).toMatchObject({ text: '締め日は 20 日に変わりました。', explored: false });
    expect(progress(s, 'I-002')).toMatchObject({ turn: 'ai', next: '回答を深掘りする（1 件）' });
    expect(s.inbox.at(-1)?.change).toBe(
      'I-002「請求書の送り方」の食い違いで今の決まりのままにした：D-0001「請求は月末締めとする」（A-0001「締め日は 20 日に変わりました。」 は記録に残る）',
    );
    // 押し間違い：5 秒の「元に戻す」で未決に戻る
    s = person(s, { op: 'undo_conflict', issue: 'I-002' }, at(2));
    expect(s.issues['I-002']?.conflicts[0]?.resolved).toBeNull();
    expect(reviewOf(s, 'D-0001')).toBe('I-002');
    expect(progress(s, 'I-002').next).toBe('食い違い：どちらを採るか決める');
  });

  test('今の決まりのままなら、ぶつけた候補は却下・新しい決まり（有効な決まりどうし）は無効にする。元に戻すと両方戻る', () => {
    let s = ai(base(), [
      {
        op: 'propose_fact',
        ref: 'new',
        issue: 'I-002',
        text: '請求は 20 日締めとする',
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      },
      raise({ with: { fact: '@new' }, evidence: [{ path: 'spec.md', quote: '請求は月末締め' }] }),
    ]);
    s = person(s, { op: 'resolve_conflict', issue: 'I-002', take: 'keep' }, at(2));
    expect(s.facts['D-0003']).toMatchObject({ status: 'rejected', reason: '食い違いで今の決まりのままにした' });
    expect(s.inbox.at(-1)?.change).toContain('D-0003 は却下にした');
    s = person(s, { op: 'undo_conflict', issue: 'I-002' }, at(2));
    expect(s.facts['D-0003']).toMatchObject({ status: 'proposed', reason: null });

    let both = person(base(), { op: 'add_fact', text: '請求は 20 日締めとする', source: '会議で口頭' });
    const fresh = { path: 'intake:T-0001', quote: '請求は 20 日締めとする' };
    both = ai(both, [
      raise({
        facts: ['D-0001', 'D-0003'],
        with: undefined,
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }, fresh],
      }),
    ]);
    both = person(both, { op: 'resolve_conflict', issue: 'I-001', take: 'keep' }, at(2));
    expect(both.facts['D-0003']).toMatchObject({ status: 'retired', reason: '食い違いで今の決まりのままにした' });
    expect(both.facts['D-0001']?.status).toBe('active');
    expect([reviewOf(both, 'D-0001'), reviewOf(both, 'D-0003')]).toEqual([null, null]);
    both = person(both, { op: 'undo_conflict', issue: 'I-001' }, at(2));
    expect(both.facts['D-0003']).toMatchObject({ status: 'active', reason: null });
    expect(reviewOf(both, 'D-0001')).toBe('I-001');
  });

  test('新しい方を採る：AI が古い決まりを置き換える結論の案を出し（置き換えない案は失敗）、人が確定 1 回で古い決まりは置き換え済み・決着', () => {
    let s = ai(withAnswer(), [raise()]);
    s = person(s, { op: 'resolve_conflict', issue: 'I-002', take: 'new' }, at(2));
    expect(s.inbox.at(-1)?.change).toContain('の食い違いで新しい方を採った：A-0001');
    // 見直し中のまま、AI の番（古い決まりを置き換える結論の案）
    expect(reviewOf(s, 'D-0001')).toBe('I-002');
    expect(progress(s, 'I-002')).toMatchObject({ turn: 'ai', next: '結論の案を出す（D-0001 を置き換える）' });
    expect(roomOf(s, 'I-002')?.conflict).toMatchObject({ stage: 'taking', facts: ['D-0001'] });
    expect(buildDigest(s, config, { now: at(2) })).toContain(
      '- I-002「請求書の送り方」：食い違いで人が新しい方を採った。propose_conclusion の facts の行で D-0001「請求は月末締めとする」を置き換える（supersedes）。新しい方：A-0001「締め日は 20 日に変わりました。」',
    );
    const conclude = (supersedes: string[]) => ({
      op: 'propose_conclusion',
      issue: 'I-002',
      text: '**締め日は 20 日に変える。**',
      why: '発注元の新しい答え',
      evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
      facts: [
        {
          text: '請求は 20 日締めとする',
          supersedes,
          evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
        },
      ],
    });
    expect(errorsOf(tryAi(s, [conclude([])]))).toContain('supersedes で D-0001 を置き換えてください');
    s = aiAt(s, [conclude(['D-0001'])], 3);
    expect(progress(s, 'I-002')).toMatchObject({ turn: 'you', next: '結論の案を確かめる' });
    expect(viewFacts(s).find((f) => f.id === 'D-0003')).toMatchObject({ state: 'draft', supersedes: ['D-0001'] });
    expect(viewFacts(s).find((f) => f.id === 'D-0001')?.state).toBe('active');
    s = person(s, { op: 'approve_conclusion', issue: 'I-002' }, at(4));
    expect(viewFacts(s).find((f) => f.id === 'D-0001')).toMatchObject({ state: 'superseded', supersededBy: 'D-0003' });
    expect(s.facts['D-0003']).toMatchObject({ status: 'active', decidedAt: at(4) });
    expect(roomOf(s, 'I-002')?.conflict).toBeNull();
    expect(progress(s, 'I-002').next).not.toContain('食い違い');
  });

  test('確定済みの古い決まりの論点に付いた食い違いでも、新しい方を採れば結論の案を出し直せる（ほかは確定済みは置き換えない）', () => {
    let s = aiAt(
      base(),
      [
        {
          op: 'propose_conclusion',
          issue: 'I-001',
          text: '請求は月末締め',
          why: '資料のとおり',
          evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
          facts: [],
        },
      ],
      1,
    );
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, at(1));
    const fresh = { path: 'intake:T-0001', quote: '請求は 20 日締めとする' };
    const again = {
      op: 'propose_conclusion',
      issue: 'I-001',
      text: '請求は 20 日締め',
      why: '会議で決まった',
      evidence: [fresh],
      facts: [{ text: '請求は 20 日締めとする', supersedes: ['D-0001', 'D-0003'], evidence: [fresh] }],
    };
    s = person(s, { op: 'add_fact', text: '請求は 20 日締めとする', source: '会議で口頭' }, at(2));
    expect(errorsOf(tryAi(s, [again]))).toContain('確定済み');
    s = aiAt(s, [raise({ facts: ['D-0001', 'D-0003'], with: undefined, evidence: [fresh] })], 2);
    s = person(s, { op: 'resolve_conflict', issue: 'I-001', take: 'new' }, at(3));
    expect(progress(s, 'I-001').next).toBe('結論の案を出す（D-0001 を置き換える）');
    s = aiAt(s, [again], 4);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, at(5));
    expect(
      viewFacts(s)
        .filter((f) => f.state === 'active')
        .map((f) => [f.id, f.text]),
    ).toEqual([
      ['D-0002', '解約は 30 日前までに申し出る'],
      ['D-0004', '請求は 20 日締めとする'],
    ]);
    expect(progress(s, 'I-001')).toMatchObject({ phase: 'settled', turn: 'none' });
  });

  test('確定した論点に、確定のあとの回答で食い違いを付けても見直しにはしない（同じ回答で札を 2 度出さない）。決めたあとも数えない', () => {
    let s = aiAt(
      base(),
      [
        {
          op: 'propose_conclusion',
          issue: 'I-002',
          text: '請求書は月末に送る',
          why: '資料のとおり',
          evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
          facts: [],
        },
      ],
      1,
    );
    s = person(s, { op: 'approve_conclusion', issue: 'I-002' }, at(1));
    s = answered(s, 'K-0001', '締め日は 20 日に変わりました。', at(2));
    expect(progress(s, 'I-002').phase).toBe('review');
    s = aiAt(s, [raise()], 2);
    expect(progress(s, 'I-002')).toMatchObject({
      phase: 'settled',
      turn: 'you',
      next: '食い違い：どちらを採るか決める',
    });
    expect(roomOf(s, 'I-002')?.autoFlags.map((f) => f.type)).not.toContain('review');
    s = person(s, { op: 'resolve_conflict', issue: 'I-002', take: 'keep' }, at(3));
    expect(progress(s, 'I-002').phase).toBe('settled');
  });

  test('AI は resolve_conflict を使えない（境界で通さない）。決める食い違いが無ければ失敗する', () => {
    const s = ai(withAnswer(), [raise()]);
    expect(applyInputSchema.safeParse({ ops: [{ op: 'resolve_conflict', issue: 'I-002', take: 'new' }] }).success).toBe(
      false,
    );
    expect(applyInputSchema.safeParse({ ops: [{ op: 'undo_conflict', issue: 'I-002' }] }).success).toBe(false);
    expect(errorsOf(tryHuman(s, { op: 'resolve_conflict', issue: 'I-001', take: 'keep' }))).toContain(
      '決める食い違いがありません',
    );
    expect(errorsOf(tryHuman(s, { op: 'undo_conflict', issue: 'I-002' }))).toContain('決めた食い違いがありません');
  });
});

describe('見直し中（導く）', () => {
  test('決着していない食い違いの決まりは見直し中。保留で消え、戻すと出る。結論の確定で決着し、確定を元に戻すと戻る（行の置き換えも戻る）', () => {
    let s = ai(withAnswer(), [raise()]);
    expect(reviewOf(s, 'D-0001')).toBe('I-002');
    expect(reviewOf(s, 'D-0002')).toBeNull();
    s = person(s, { op: 'park', issue: 'I-002', parked: true });
    expect(reviewOf(s, 'D-0001')).toBeNull();
    s = person(s, { op: 'park', issue: 'I-002', parked: false });
    expect(reviewOf(s, 'D-0001')).toBe('I-002');
    // 人が結論を確定すれば（どちらを採るかを結論で決めた）決着する
    s = aiAt(
      s,
      [
        {
          op: 'propose_conclusion',
          issue: 'I-002',
          text: '締め日は 20 日に変える。',
          why: '発注元の新しい答え',
          evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
          facts: [
            {
              text: '請求は 20 日締めとする',
              supersedes: ['D-0001'],
              evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
            },
          ],
        },
      ],
      2,
    );
    s = person(s, { op: 'approve_conclusion', issue: 'I-002' }, at(3));
    expect(viewFacts(s).find((f) => f.id === 'D-0001')?.state).toBe('superseded');
    expect(roomOf(s, 'I-002')?.flags).toEqual([]);
    expect(buildDigest(s, config, { now: at(3) })).not.toContain('- I-002「請求書の送り方」：食い違い（');
    s = person(s, { op: 'undo_conclusion', issue: 'I-002' }, at(3));
    expect(viewFacts(s).find((f) => f.id === 'D-0001')).toMatchObject({ state: 'active', reviewIn: 'I-002' });
    expect(s.facts['D-0003']?.status).toBe('draft');
    expect(roomOf(s, 'I-002')?.flags.map((f) => f.type)).toEqual(['conflict']);
    expect(buildDigest(s, config, { now: at(3) })).toContain('- I-002「請求書の送り方」：食い違い（');
  });

  test('別の論点の結論の行で置き換えると、元の論点の確定した結論は見直し。出し直して確定すれば外れる。同じ論点の中の置き換えは見直しにしない', () => {
    const conclude = (issue: string, text: string, facts: unknown[] = []) => ({
      op: 'propose_conclusion',
      issue,
      text,
      why: '根拠のとおり',
      evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      facts,
    });
    const row = (supersedes: string[]) => ({
      text: '請求は 20 日締めとする',
      supersedes,
      evidence: [{ path: 'answer:A-0001', quote: '締め日は 20 日に変わりました。' }],
    });
    // I-001 の結論（D-0001 のもと）を確定してから、I-002 に付いた食い違いで新しい方を採り、D-0001 を置き換える
    let s = aiAt(withAnswer(), [conclude('I-001', '請求は月末締めとする。'), raise()], 2);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, at(2));
    s = person(s, { op: 'resolve_conflict', issue: 'I-002', take: 'new' }, at(3));
    s = aiAt(s, [conclude('I-002', '締め日は 20 日に変える。', [row(['D-0001'])])], 3);
    s = person(s, { op: 'approve_conclusion', issue: 'I-002' }, at(4));
    expect(progress(s, 'I-001')).toMatchObject({
      phase: 'review',
      turn: 'ai',
      next: '結論を見直す',
      reviewReasons: ['D-0001 を D-0003（I-002）で置き換えた'],
    });
    s = aiAt(s, [conclude('I-001', '請求は 20 日締めとする（I-002 で変えた）。')], 5);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, at(6));
    expect(progress(s, 'I-001')).toMatchObject({ phase: 'settled', turn: 'none', next: '確定' });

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
    expect(progress(same, 'I-001').phase).toBe('settled');
  });

  test('まとめると、まとめた先が食い違いを引き継ぐ', () => {
    let s = ai(withAnswer(), [raise(), { op: 'add_issue', title: '請求書' }]);
    s = ai(s, [{ op: 'merge_issues', from: ['I-002'], into: 'I-003' }]);
    expect(s.issues['I-003']?.conflicts).toMatchObject([{ facts: ['D-0001'], answer: 'A-0001', fact: null }]);
    expect(s.issues['I-002']?.conflicts).toEqual([]);
    expect(reviewOf(s, 'D-0001')).toBe('I-003');
  });
});
