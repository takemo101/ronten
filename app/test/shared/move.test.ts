// 論点を分けるときに移す op（move_fact・move_decided）と、AI が自分の候補を取り下げる op（withdraw_fact）：
// 成功・失敗（何も変えない）・AI と人の可否・移しても「結論を決まりに分ける」と見直しが変わらないこと・取り下げた候補の数え方。
import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildDigest,
  buildFactsExport,
  buildRecall,
  buildReport,
  buildView,
  humanOpSchema,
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
/** 日ごとの時刻（1 日 = 確定、そのあとの日に決まりを出す・移す） */
const day = (n: number): string => `2026-04-0${n}T09:00:00.000Z`;
const ai = (s: State, raw: unknown[], now = day(1)): State =>
  aiStep(docs, { config })(s, raw, memoryCtx(docs, { config, now }));
const person = humanStep({ config });
const tryAi = (s: State, raw: unknown[], now = day(5)) =>
  applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs, { config, now }));
const errorsOf = (r: { ok: boolean; errors?: readonly string[] }): string => (r.ok ? '' : (r.errors ?? []).join('\n'));
const nextOf = (s: State, id: string): string => {
  const issue = s.issues[id];
  if (!issue) throw new Error(`${id} がありません`);
  return progressOf(s, issue, '社内').next;
};
const phaseOf = (s: State, id: string): string => {
  const issue = s.issues[id];
  if (!issue) throw new Error(`${id} がありません`);
  return progressOf(s, issue, '社内').phase;
};
const fact = (issue: string | null, text: string, quote: string, extra: Record<string, unknown> = {}) => ({
  op: 'propose_fact',
  issue,
  text,
  evidence: [{ path: 'spec.md', quote }],
  ...extra,
});

/**
 * I-001 請求（1 日に確定。前の版（版 8 まで）の結論なので行を持たない＝移行で facts: null）・I-002 解約（未着手）。
 * 2 日に I-001 の決まり D-0001・D-0002 を「結論を決まりに分ける」で出し、人が承認した
 */
function settled(): State {
  let s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', title: '請求と解約' },
    {
      op: 'add_item',
      issue: 'I-001',
      text: '締め日は月末で確定か',
      party: '発注元',
      evidence: [{ path: 'spec.md', quote: '月末締め' }],
    },
    { op: 'add_issue', title: '解約の期限' },
  ]);
  s = answered(s, 'K-0001', '月末締めで確定です。', day(1));
  s = ai(s, [
    { op: 'explore', answer: 'A-0001', note: '足すことは無い' },
    {
      op: 'propose_conclusion',
      issue: 'I-001',
      text: '請求は月末締め・翌月払い。解約は 30 日前まで。',
      why: '発注元の回答',
      evidence: [{ path: 'answer:A-0001', quote: '月末締めで確定です。' }],
      facts: [],
    },
  ]);
  s = person(s, { op: 'approve_conclusion', issue: 'I-001' }, day(1));
  const c = s.issues['I-001']?.conclusion;
  if (c) c.facts = null;
  s = ai(
    s,
    [fact('I-001', '請求は月末締めとする', '月末締め'), fact('I-001', '解約は 30 日前までとする', '解約は 30 日前')],
    day(2),
  );
  return person(s, { op: 'approve_facts', facts: ['D-0001', 'D-0002'] }, day(2));
}

describe('move_fact（決まりを別の論点へ移す）', () => {
  test('AI：同じ列で立てた論点（@ref）へ移す。区分・合意・根拠・状態・supersedes は変えず、両方の論点の経緯に残る', () => {
    const before = settled();
    const s = ai(
      before,
      [
        { op: 'add_issue', ref: 'cancel', title: '解約の条件' },
        { op: 'move_fact', facts: ['D-0002'], issue: '@cancel' },
      ],
      day(3),
    );
    const { issue, movedFrom, updated, ...rest } = s.facts['D-0002'] ?? {};
    const { issue: _i, movedFrom: _m, updated: _u, ...same } = before.facts['D-0002'] ?? {};
    expect(rest).toEqual(same);
    expect(issue).toBe('I-003');
    expect(movedFrom).toEqual([{ issue: 'I-001', at: day(3) }]);
    expect(updated).toBe(day(3));
    const change = '決まり D-0002 をI-001「請求と解約」からI-003「解約の条件」へ移した';
    expect(s.issues['I-001']?.log.at(-1)?.text).toBe(change);
    expect(s.issues['I-003']?.log.at(-1)?.text).toBe(change);
  });

  test('論点なしへも移せる。候補・置き換え済みも移せる', () => {
    let s = ai(settled(), [fact('I-001', '請求は 20 日締めとする', '月末締め', { supersedes: ['D-0001'] })], day(3));
    s = ai(s, [{ op: 'move_fact', facts: ['D-0003'], issue: 'I-002' }], day(4));
    expect(s.facts['D-0003']).toMatchObject({ issue: 'I-002', status: 'proposed', supersedes: ['D-0001'] });
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] }, day(4));
    s = ai(s, [{ op: 'move_fact', facts: ['D-0001'], issue: null }], day(5));
    expect(viewFacts(s).find((f) => f.id === 'D-0001')).toMatchObject({ state: 'superseded', issue: null });
  });

  test('却下・無効・取り下げ・今いる論点・無い決まり・閉じた論点は失敗し、どれも移さない（状態を変えない）', () => {
    let s = ai(settled(), [fact('I-001', 'x を決める', '月末締め'), fact('I-001', 'y を決める', '月末締め')], day(3));
    s = person(s, { op: 'reject_fact', fact: 'D-0003' }, day(3));
    s = ai(s, [{ op: 'withdraw_fact', facts: ['D-0004'], reason: '重複' }], day(3));
    s = person(s, { op: 'retire_fact', fact: 'D-0002' }, day(3));
    const snapshot = structuredClone(s);
    for (const id of ['D-0002', 'D-0003', 'D-0004'])
      expect(errorsOf(tryAi(s, [{ op: 'move_fact', facts: [id], issue: 'I-002' }]))).toContain(
        '移せるのは候補・有効・置き換え済みの決まりだけ',
      );
    // 1 つでも移せなければ、移せる決まりも移さない
    expect(errorsOf(tryAi(s, [{ op: 'move_fact', facts: ['D-0001', 'D-0001'], issue: 'I-001' }]))).toContain(
      'もうI-001「請求と解約」にあります',
    );
    expect(tryAi(s, [{ op: 'move_fact', facts: ['D-0001', 'D-0009'], issue: 'I-002' }]).ok).toBe(false);
    const merged = ai(s, [{ op: 'merge_issues', from: ['I-002'], into: 'I-001' }], day(4));
    expect(errorsOf(tryAi(merged, [{ op: 'move_fact', facts: ['D-0001'], issue: 'I-002' }]))).toContain('閉じています');
    expect(
      applyHumanOp(s, humanOpSchema.parse({ op: 'move_fact', facts: ['D-0003'], issue: 'I-002' }), humanCtx({ config }))
        .ok,
    ).toBe(false);
    expect(s).toEqual(snapshot);
  });

  test('人：画面から移せる。受信箱の文と、往復にしたときの両方の論点の経緯', () => {
    let s = person(settled(), { op: 'move_fact', facts: ['D-0001'], issue: 'I-002' }, day(3));
    expect(s.facts['D-0001']).toMatchObject({ issue: 'I-002', movedFrom: [{ issue: 'I-001', at: day(3) }] });
    const change = '決まり D-0001 をI-001「請求と解約」からI-002「解約の期限」へ移した';
    expect(s.inbox.at(-1)?.change).toBe(change);
    // 受信箱を往復にするまでに、また移しても、経緯はそれぞれの移しのとおり
    s = person(s, { op: 'move_fact', facts: ['D-0001'], issue: null }, day(4));
    s = unwrap(sendInbox(s, undefined, day(5))).state;
    expect(s.issues['I-001']?.log.map((l) => l.text)).toContain(change);
    expect(s.issues['I-002']?.log.map((l) => l.text)).toEqual(
      expect.arrayContaining([change, '決まり D-0001 をI-002「解約の期限」から論点なしへ移した']),
    );
  });
});

describe('移しても、導く状態は変わらない', () => {
  test('確定した論点から決まりを全部よそへ移しても「結論を決まりに分ける」は出ない（確定し直せば、また分ける）', () => {
    let s = settled();
    expect(nextOf(s, 'I-001')).toBe('確定');
    s = ai(
      s,
      [
        { op: 'add_issue', ref: 'cancel', title: '解約の条件' },
        { op: 'move_fact', facts: ['D-0001', 'D-0002'], issue: '@cancel' },
      ],
      day(3),
    );
    expect(s.facts['D-0001']?.issue).toBe('I-003');
    expect(nextOf(s, 'I-001')).toBe('確定');
    expect(buildDigest(s, config, { now: day(3) })).not.toContain('：結論を決まりに分ける');
    s = person(s, { op: 'edit_conclusion', issue: 'I-001', text: '請求は月末締め・翌々月払い' }, day(4));
    expect(nextOf(s, 'I-001')).toBe('結論を決まりに分ける');
    // 確定のあとに決まりを移してきたなら、もう分けてある
    s = ai(s, [{ op: 'move_fact', facts: ['D-0001'], issue: 'I-001' }], day(5));
    expect(nextOf(s, 'I-001')).toBe('確定');
  });

  test('同じ論点の中で置き換えた決まりを、あとでよそへ移しても、見直しは起きない', () => {
    let s = ai(settled(), [fact('I-001', '請求は 20 日締めとする', '月末締め', { supersedes: ['D-0001'] })], day(3));
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] }, day(3));
    expect(phaseOf(s, 'I-001')).toBe('settled');
    s = ai(s, [{ op: 'move_fact', facts: ['D-0003'], issue: 'I-002' }], day(4));
    expect(phaseOf(s, 'I-001')).toBe('settled');
  });

  test('別の論点の決まりが置き換えた見直しは、どちらを移しても消えない', () => {
    let s = ai(settled(), [fact('I-002', '請求は 20 日締めとする', '月末締め', { supersedes: ['D-0001'] })], day(3));
    s = person(s, { op: 'approve_facts', facts: ['D-0003'] }, day(3));
    const reasons = ['D-0001 を D-0003（I-002）で置き換えた'];
    const review = (st: State) => {
      const issue = st.issues['I-001'];
      if (!issue) throw new Error('I-001 がありません');
      return progressOf(st, issue, '社内').reviewReasons;
    };
    expect(review(s)).toEqual(reasons);
    expect(review(ai(s, [{ op: 'move_fact', facts: ['D-0001'], issue: 'I-002' }], day(4)))).toEqual(reasons);
    expect(review(ai(s, [{ op: 'move_fact', facts: ['D-0003'], issue: 'I-001' }], day(4)))).toEqual(reasons);
  });

  test('食い違いの見直し中は決まりの番号で決まり、移しても変わらない（食い違いは回答の質問の論点に付く）', () => {
    let s = answered(settled(), 'K-0001', '締め日は 20 日に変わりました。', day(3));
    s = ai(
      s,
      [
        {
          op: 'raise_conflict',
          title: '締め日は月末か 20 日か',
          note: 'D-0001 は月末締め、A-0002 は 20 日締め',
          facts: ['D-0001'],
          with: { answer: 'A-0002' },
          evidence: [{ path: 'answer:A-0002', quote: '20 日に変わりました。' }],
        },
      ],
      day(3),
    );
    const reviewIn = (st: State) => viewFacts(st).find((f) => f.id === 'D-0001')?.reviewIn;
    expect(reviewIn(s)).toBe('I-001');
    s = ai(s, [{ op: 'move_fact', facts: ['D-0001'], issue: 'I-002' }], day(4));
    expect(reviewIn(s)).toBe('I-001');
    expect(s.issues['I-001']?.conflicts.map((c) => c.facts)).toEqual([['D-0001']]);
  });
});

describe('move_decided（わかっていることを移す。AI だけ）', () => {
  const withDecided = (): State =>
    ai(settled(), [
      {
        op: 'decide',
        issue: 'I-001',
        text: '解約は 30 日前までに申し出る',
        evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
      },
      { op: 'decide', issue: 'I-001', text: '締めは月末', evidence: [{ path: 'spec.md', quote: '月末締め' }] },
    ]);

  test('文が完全に一致する 1 件を、根拠と足した時刻ごと移す。両方の論点の経緯に残る', () => {
    const before = withDecided();
    const moved = before.issues['I-001']?.decided[0];
    const s = ai(
      before,
      [{ op: 'move_decided', from: 'I-001', to: 'I-002', text: '解約は 30 日前までに申し出る' }],
      day(3),
    );
    expect(s.issues['I-001']?.decided.map((d) => d.text)).toEqual(['締めは月末']);
    expect(s.issues['I-002']?.decided).toEqual([moved]);
    const change =
      'わかっていること「解約は 30 日前までに申し出る」をI-001「請求と解約」からI-002「解約の期限」へ移した';
    expect(s.issues['I-001']?.log.at(-1)?.text).toBe(change);
    expect(s.issues['I-002']?.log.at(-1)?.text).toBe(change);
  });

  test('to は同じ列で立てた論点（@ref）でもよい', () => {
    const s = ai(withDecided(), [
      { op: 'add_issue', ref: 'c', title: '解約の条件' },
      { op: 'move_decided', from: 'I-001', to: '@c', text: '締めは月末' },
    ]);
    expect(s.issues['I-003']?.decided.map((d) => d.text)).toEqual(['締めは月末']);
  });

  test('一致しない（今ある文を示す）・同じ文が 2 件・同じ論点は失敗し、何も変えない。人の op には無い', () => {
    let s = withDecided();
    const snapshot = structuredClone(s);
    const none = errorsOf(tryAi(s, [{ op: 'move_decided', from: 'I-001', to: 'I-002', text: '解約は 30 日前' }]));
    expect(none).toContain('完全に一致するものがありません');
    expect(none).toContain('"解約は 30 日前までに申し出る"・"締めは月末"');
    expect(tryAi(s, [{ op: 'move_decided', from: 'I-001', to: 'I-001', text: '締めは月末' }]).ok).toBe(false);
    expect(s).toEqual(snapshot);
    s = ai(s, [
      { op: 'decide', issue: 'I-001', text: '締めは月末', evidence: [{ path: 'spec.md', quote: '月末締め' }] },
    ]);
    expect(errorsOf(tryAi(s, [{ op: 'move_decided', from: 'I-001', to: 'I-002', text: '締めは月末' }]))).toContain(
      '2 件',
    );
    expect(
      humanOpSchema.safeParse({ op: 'move_decided', from: 'I-001', to: 'I-002', text: '締めは月末' }).success,
    ).toBe(false);
  });
});

describe('withdraw_fact（AI が自分の候補を承認の前に取り下げる）', () => {
  const proposed = (): State =>
    ai(
      settled(),
      [
        fact('I-002', '解約は書面で申し出る', '解約は 30 日前'),
        fact('I-002', '解約は書面で申し出る', '解約は 30 日前'),
      ],
      day(3),
    );

  test('消さずに印（理由・時刻）。変化の記録と論点の経緯に「AI が候補 … を取り下げた：理由」。番号は再利用しない', () => {
    const r = unwrap(tryAi(proposed(), [{ op: 'withdraw_fact', facts: ['D-0004'], reason: 'D-0003 と重複' }], day(4)));
    const s = r.state;
    expect(s.facts['D-0004']).toMatchObject({ status: 'withdrawn', reason: 'D-0003 と重複', updated: day(4) });
    const change = 'AI が候補 D-0004「解約は書面で申し出る」を取り下げた：D-0003 と重複';
    expect(r.changes).toEqual([change]);
    expect(s.issues['I-002']?.log.at(-1)?.text).toBe(change);
    const next = ai(s, [fact('I-002', '解約は書面で申し出る（郵送）', '解約は 30 日前')], day(4));
    expect(Object.keys(next.facts)).toEqual(['D-0001', 'D-0002', 'D-0003', 'D-0004', 'D-0005']);
  });

  test('取り下げた候補は、候補の数・あなたの番・digest・書き出しから外れる（却下と同じ）', () => {
    const s = ai(proposed(), [{ op: 'withdraw_fact', facts: ['D-0004'], reason: '重複' }], day(4));
    expect(nextOf(s, 'I-002')).toBe('決まりの候補を確かめる（1 件）');
    expect(viewFacts(s).find((f) => f.id === 'D-0004')?.state).toBe('withdrawn');
    const view = buildView(s, config, { mode: 'live', now: day(4) });
    expect(view.todo.filter((t) => t.kind === 'facts').map((t) => t.text)).toEqual([
      '「解約の期限」：決まりの候補を確かめる（1 件）',
    ]);
    expect(buildDigest(s, config, { now: day(4) })).toContain('候補 1・');
    expect(buildDigest(s, config, { now: day(4) })).toContain('承認待ちの候補：1 件');
    const all = buildFactsExport(s, config, 'md', true).text;
    expect(all).not.toContain('D-0004');
  });

  test('確定した論点の候補を全部取り下げたら、まだ分けていない（AI が出し直す）', () => {
    let s = settled();
    s = person(s, { op: 'edit_conclusion', issue: 'I-001', text: '請求は月末締め・翌々月払い' }, day(3));
    s = ai(s, [fact('I-001', '請求は月末締め・翌々月払い', '月末締め')], day(4));
    expect(nextOf(s, 'I-001')).toBe('決まりの候補を確かめる（1 件）');
    s = ai(s, [{ op: 'withdraw_fact', facts: ['D-0003'], reason: '文が結論と違った' }], day(4));
    expect(nextOf(s, 'I-001')).toBe('結論を決まりに分ける');
  });

  test('候補でない（有効・却下）・理由なし・無い決まりは失敗し、どれも取り下げない。人の op には無い', () => {
    let s = person(proposed(), { op: 'reject_fact', fact: 'D-0003', reason: '不要' }, day(3));
    const snapshot = structuredClone(s);
    for (const id of ['D-0001', 'D-0003'])
      expect(errorsOf(tryAi(s, [{ op: 'withdraw_fact', facts: ['D-0004', id], reason: '誤り' }]))).toContain(
        '取り下げられるのは、承認の前の候補だけ',
      );
    expect(tryAi(s, [{ op: 'withdraw_fact', facts: ['D-0009'], reason: '誤り' }]).ok).toBe(false);
    expect(applyInputSchema.safeParse({ ops: [{ op: 'withdraw_fact', facts: ['D-0004'] }] }).success).toBe(false);
    expect(applyInputSchema.safeParse({ ops: [{ op: 'withdraw_fact', facts: ['D-0004'], reason: ' ' }] }).success).toBe(
      false,
    );
    expect(humanOpSchema.safeParse({ op: 'withdraw_fact', facts: ['D-0004'], reason: '誤り' }).success).toBe(false);
    expect(s).toEqual(snapshot);
    s = ai(s, [{ op: 'withdraw_fact', facts: ['D-0004'], reason: '誤り' }], day(4));
    expect(s.facts['D-0003']?.status).toBe('rejected');
  });
});

describe('AI の取り下げ：人がまだ手を付けていない、AI 自身が出したものだけ（確認事項・わかっていること・関連）', () => {
  const addItem = (text: string, extra: Record<string, unknown> = {}) => ({
    op: 'add_item',
    issue: 'I-002',
    text,
    party: '発注元',
    evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
    ...extra,
  });
  /** I-002 に AI が足した確認事項 K-0002〜K-0004（K-0002・K-0003 は質問の案つき） */
  const withItems = (): State => {
    const s = ai(settled(), [
      addItem('解約は書面ですか', { ref: 'a' }),
      { op: 'draft', item: '@a', text: '解約の申し出は書面でしょうか。' },
      addItem('解約は電話でもよいですか', { ref: 'b' }),
      { op: 'draft', item: '@b', text: '解約は電話でも受け付けますか。' },
      addItem('解約の期限は 30 日前ですか'),
    ]);
    return s;
  };

  test('withdraw_item：消さずに印（時刻・理由）。一覧・数・digest・report・書き出しから外れ、op でも引けない', () => {
    const r = unwrap(tryAi(withItems(), [{ op: 'withdraw_item', items: ['K-0002'], reason: 'K-0004 と重複' }], day(5)));
    const s = r.state;
    expect(s.items['K-0002']?.withdrawn).toEqual({ at: day(5), reason: 'K-0004 と重複' });
    const change = 'AI が確認事項 K-0002「解約は書面ですか」を取り下げた：K-0004 と重複';
    expect(r.changes).toEqual([change]);
    expect(s.issues['I-002']?.log.at(-1)?.text).toBe(change);
    const view = buildView(s, config, { mode: 'live', now: day(5) });
    const items = view.issues.find((i) => i.id === 'I-002')?.items.map((i) => i.id);
    expect(items).toEqual(['K-0003', 'K-0004']);
    expect(nextOf(s, 'I-002')).toBe('質問の案を確かめる（1 件）');
    expect(buildDigest(s, config, { now: day(5) })).not.toContain('K-0002');
    expect(buildReport(s, config, { now: day(5), audience: 'ai' })).not.toContain('K-0002');
    expect(errorsOf(tryAi(s, [{ op: 'draft', item: 'K-0002', text: 'x' }]))).toContain('AI が取り下げました');
  });

  test('withdraw_item：人が手を付けたもの・人が足したものは失敗し、どれも取り下げない（状態を変えない）。人の op には無い', () => {
    let s = withItems();
    s = person(s, { op: 'approve_draft', item: 'K-0003' });
    s = person(s, { op: 'ask_followup', issue: 'I-002', text: '解約の窓口はどこですか' });
    s = ai(s, [addItem('解約の手数料はありますか'), addItem('解約後のデータは消しますか')]);
    s = person(s, { op: 'hide_item', item: 'K-0006', hidden: true });
    s = person(s, { op: 'set_item_status', item: 'K-0007', status: 'resolved' });
    const snapshot = structuredClone(s);
    const cases: [string, string][] = [
      ['K-0001', '回答がある'],
      ['K-0003', '質問の案を人が承認した'],
      ['K-0005', '人が足した確認事項'],
      ['K-0006', '人が削除した'],
      ['K-0007', '人が状態を'],
    ];
    for (const [id, why] of cases)
      expect(errorsOf(tryAi(s, [{ op: 'withdraw_item', items: ['K-0002', id], reason: '誤り' }]))).toContain(why);
    s = person(s, { op: 'edit_draft', item: 'K-0002', text: '書面でお願いできますか。' });
    expect(errorsOf(tryAi(s, [{ op: 'withdraw_item', items: ['K-0002'], reason: '誤り' }]))).toContain(
      '人が承認した・直した',
    );
    s = person(s, { op: 'mark_sent_item', item: 'K-0002' });
    expect(errorsOf(tryAi(s, [{ op: 'withdraw_item', items: ['K-0002'], reason: '誤り' }]))).toContain(
      'もう相手に送った',
    );
    expect(snapshot.items['K-0004']?.withdrawn).toBeNull();
    expect(humanOpSchema.safeParse({ op: 'withdraw_item', items: ['K-0004'], reason: '誤り' }).success).toBe(false);
    expect(applyInputSchema.safeParse({ ops: [{ op: 'withdraw_item', items: ['K-0004'] }] }).success).toBe(false);
  });

  test('withdraw_item：相手に出す文に入った確認事項は失敗する', () => {
    const s = person(withItems(), { op: 'choose_drafts', issue: 'I-002', party: '発注元', chosen: ['K-0002'] });
    expect(errorsOf(tryAi(s, [{ op: 'withdraw_item', items: ['K-0002'], reason: '誤り' }]))).toContain(
      '相手に出す文 L-0001 に入っている',
    );
  });

  test('withdraw_decided：文が完全に一致する 1 件に印を付けて脇へ。表示・digest・report・recall から外れる。人の op には無い', () => {
    const before = ai(settled(), [
      {
        op: 'decide',
        issue: 'I-002',
        text: '解約は 30 日前まで',
        evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
      },
      {
        op: 'decide',
        issue: 'I-002',
        text: '解約は書面だけ',
        evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }],
      },
    ]);
    expect(
      errorsOf(tryAi(before, [{ op: 'withdraw_decided', issue: 'I-002', text: '解約は書面', reason: '誤り' }])),
    ).toContain('"解約は 30 日前まで"・"解約は書面だけ"');
    const s = ai(
      before,
      [{ op: 'withdraw_decided', issue: 'I-002', text: '解約は書面だけ', reason: '資料に無い' }],
      day(5),
    );
    expect(s.issues['I-002']?.decided.map((d) => d.text)).toEqual(['解約は 30 日前まで']);
    expect(s.issues['I-002']?.withdrawn.decided).toEqual([
      expect.objectContaining({ text: '解約は書面だけ', withdrawn: { at: day(5), reason: '資料に無い' } }),
    ]);
    expect(s.issues['I-002']?.log.at(-1)?.text).toBe(
      'AI がI-002「解約の期限」のわかっていること「解約は書面だけ」を取り下げた：資料に無い',
    );
    const view = buildView(s, config, { mode: 'live', now: day(5) });
    expect(view.issues.find((i) => i.id === 'I-002')?.decided.map((d) => d.text)).toEqual(['解約は 30 日前まで']);
    expect(buildReport(s, config, { now: day(5), audience: 'people' })).not.toContain('解約は書面だけ');
    expect(unwrap(buildRecall(s, config, { query: '解約', tags: [], limit: 5 })).digest).not.toContain(
      '解約は書面だけ',
    );
    expect(
      humanOpSchema.safeParse({ op: 'withdraw_decided', issue: 'I-002', text: '解約は 30 日前まで', reason: 'x' })
        .success,
    ).toBe(false);
  });

  test('unlink（AI）：自分の付けた関連を理由つきで外す（記録は残る）。関連の表示から外れる。無い関連・食い違いの関連は失敗', () => {
    let s = ai(settled(), [
      { op: 'link', issue: 'I-001', to: 'I-002', type: 'relates', note: '請求と解約' },
      { op: 'link', issue: 'I-001', to: 'I-002', type: 'supersedes', note: '置き換え' },
    ]);
    const snapshot = structuredClone(s);
    expect(errorsOf(tryAi(s, [{ op: 'unlink', issue: 'I-001', to: 'I-002', reason: '誤り' }]))).toContain(
      'type で選ぶ',
    );
    expect(errorsOf(tryAi(s, [{ op: 'unlink', issue: 'I-002', to: 'I-001', reason: '誤り' }]))).toContain('ありません');
    expect(s).toEqual(snapshot);
    s = ai(
      s,
      [{ op: 'unlink', issue: 'I-001', to: 'I-002', type: 'supersedes', reason: '置き換えではなかった' }],
      day(5),
    );
    expect(s.issues['I-001']?.links.map((l) => l.type)).toEqual(['relates']);
    expect(s.issues['I-001']?.withdrawn.links).toEqual([
      { to: 'I-002', type: 'supersedes', note: '置き換え', withdrawn: { at: day(5), reason: '置き換えではなかった' } },
    ]);
    const change = 'AI がI-001「請求と解約」 → I-002「解約の期限」の置き換えを外した：置き換えではなかった';
    expect(s.issues['I-001']?.log.at(-1)?.text).toBe(change);
    expect(s.issues['I-002']?.log.at(-1)?.text).toBe(change);
    const links = buildView(s, config, { mode: 'live', now: day(5) }).issues.find((i) => i.id === 'I-001')?.links;
    expect(links?.filter((l) => l.issue === 'I-002').map((l) => l.type)).toEqual(['relates']);
    // 食い違いが付けた「食い違い」の関連は外さない（候補の論点 I-002 に付き、決まりの論点 I-001 へ関連）
    s = ai(s, [
      {
        op: 'propose_fact',
        ref: 'new',
        issue: 'I-002',
        text: '請求は 20 日締めとする',
        evidence: [{ path: 'spec.md', quote: '月末締め' }],
      },
      {
        op: 'raise_conflict',
        note: 'D-0001 とぶつかる',
        facts: ['D-0001'],
        with: { fact: '@new' },
        evidence: [{ path: 'spec.md', quote: '月末締め' }],
      },
    ]);
    expect(errorsOf(tryAi(s, [{ op: 'unlink', issue: 'I-002', to: 'I-001', reason: '誤り' }]))).toContain('外さない');
    // 人の unlink は今のまま（種類が要る）
    expect(humanOpSchema.safeParse({ op: 'unlink', issue: 'I-001', to: 'I-002', reason: 'x' }).success).toBe(false);
  });
});
