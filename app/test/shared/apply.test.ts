import { describe, expect, test } from 'vitest';
import {
  type AiOp,
  applyAiOps,
  applyHumanOp,
  applyImportedRows,
  applyInputSchema,
  type Evidence,
  type HumanOp,
  humanOpSchema,
  type Issue,
  inboxChanges,
  phaseOf,
  type Result,
  type State,
  sendInbox,
} from '../../src/shared';
import { answered, humanCtx, memoryCtx, NOW, stateWithSources, testConfig } from '../support/memory';

const docs = { 'spec.md': ['# 見本', '請求は月末締めで翌月払い。', '解約は 30 日前までに申し出る。'] };
const ctx = memoryCtx(docs);
const human = humanCtx();
const LATER = '2026-04-05T09:00:00.000Z';

function value<T>(r: Result<T, string>): T {
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

function issueIn(s: State, id: string): Issue {
  const issue = s.issues[id];
  if (!issue) throw new Error(`${id} がありません`);
  return issue;
}

const ops = (raw: unknown[]): AiOp[] => applyInputSchema.parse({ ops: raw }).ops;
const hop = (raw: unknown): HumanOp => humanOpSchema.parse(raw);
const ai = (s: State, raw: unknown[], c = memoryCtx(docs)): State => value(applyAiOps(s, ops(raw), c)).state;
const person = (s: State, raw: unknown, now = NOW): State => value(applyHumanOp(s, hop(raw), humanCtx({ now }))).state;

function seeded(): State {
  return ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', ref: 'bill', title: '請求の締め日', gist: '請求をいつ締めるか', tags: ['請求'] },
    {
      op: 'add_item',
      issue: '@bill',
      ref: 'q',
      text: '締め日は月末で確定か',
      party: '発注元',
      evidence: [{ path: 'spec.md', quote: '月末締め' }],
    },
    { op: 'draft', item: '@q', text: '締め日は月末でよろしいでしょうか' },
  ]);
}

/** 相手の答えを、AI が会話で受けて取り込みに残した状態 */
function withIntake(): State {
  return ai(seeded(), [
    {
      op: 'add_intake',
      label: 'BL-12 のコメント',
      text: '発注元より：\n月末締めで問題ありません。\nただし祝日の扱いは別途相談したいです。',
    },
  ]);
}

describe('AI の op', () => {
  test('@ref で同じ列の論点・確認事項を指せる。ID は採番される', () => {
    const s = seeded();
    expect(Object.keys(s.issues)).toEqual(['I-001']);
    expect(s.items['K-0001']).toMatchObject({ issue: 'I-001', draft: { state: 'proposed', by: 'ai' } });
    expect(s.items['K-0001']?.evidence[0]).toMatchObject({ lines: [2, 2], verified: true });
    expect(s.seq.round).toBe(1);
  });

  test('1 つでも失敗したら、状態を返さない（元の状態も変えない）', () => {
    const before = seeded();
    const snapshot = structuredClone(before);
    const r = applyAiOps(
      before,
      ops([
        { op: 'add_issue', title: '新しい論点' },
        { op: 'add_item', text: '根拠が無い', evidence: [{ path: 'spec.md', quote: '資料に無い文です' }] },
      ]),
      ctx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/^ops\[1\]/);
    expect(before).toEqual(snapshot);
  });

  test('ID は再利用しない（統合しても番号は残り、次は新しい番号）。閉じた論点へは足せない', () => {
    let s = ai(seeded(), [{ op: 'add_issue', title: '支払いの方法' }]);
    s = ai(s, [{ op: 'merge_issues', from: ['I-002'], into: 'I-001' }]);
    expect(s.issues['I-002']).toMatchObject({ status: 'closed', mergedInto: 'I-001' });
    s = ai(s, [{ op: 'add_issue', title: '解約の期限' }]);
    expect(Object.keys(s.issues).sort()).toEqual(['I-001', 'I-002', 'I-003']);
    const r = applyAiOps(
      s,
      ops([{ op: 'add_item', issue: 'I-002', text: 'x', evidence: [{ path: 'spec.md', quote: '解約は 30 日前' }] }]),
      ctx,
    );
    expect(r.ok).toBe(false);
  });

  test('merge_issues は確認事項・決まっていること・札・メモ・関連を移す（入ってくる関連も付け替える）', () => {
    let s = ai(seeded(), [
      { op: 'add_issue', ref: 'b', title: '締め日（重複）' },
      { op: 'add_issue', ref: 'c', title: '解約' },
      { op: 'add_item', issue: '@b', text: '締め日の確認', evidence: [{ path: 'spec.md', quote: '翌月払い' }] },
      { op: 'decide', issue: '@b', text: '翌月払い', evidence: [{ path: 'spec.md', quote: '翌月払い' }] },
      { op: 'flag', issue: '@b', type: 'duplicate', note: 'I-001 と同じ' },
      { op: 'link', issue: '@b', to: '@c', type: 'relates', note: '支払いと解約' },
      { op: 'link', issue: '@c', to: '@b', type: 'conflicts', note: '期限がぶつかる' },
    ]);
    s = person(s, { op: 'memo', issue: 'I-002', text: '先方の担当に確かめる' });
    s = ai(s, [{ op: 'merge_issues', from: ['I-002'], into: 'I-001' }]);
    const into = s.issues['I-001'];
    expect(s.items['K-0002']?.issue).toBe('I-001');
    expect(into?.decided).toHaveLength(1);
    expect(into?.flags.map((f) => f.type)).toEqual(['duplicate']);
    expect(into?.memos.map((m) => m.text)).toEqual(['先方の担当に確かめる']);
    expect(into?.links).toEqual([{ to: 'I-003', type: 'relates', note: '支払いと解約' }]);
    expect(s.issues['I-003']?.links).toEqual([{ to: 'I-001', type: 'conflicts', note: '期限がぶつかる' }]);
  });

  test('AI は決める op を持たない（ルールの承認・決着・結論の確定）。人は承認できる', () => {
    for (const op of [
      { op: 'approve_rule', rule: 'R-001' },
      { op: 'set_item_status', item: 'K-0001', status: 'resolved' },
      { op: 'approve_conclusion', issue: 'I-001' },
    ])
      expect(applyInputSchema.safeParse({ ops: [op] }).success).toBe(false);
    let s = ai(seeded(), [{ op: 'propose_rule', text: '敬語で書く' }]);
    expect(s.rules['R-001']?.status).toBe('proposed');
    s = person(s, { op: 'approve_rule', rule: 'R-001' });
    expect(s.rules['R-001']?.status).toBe('active');
  });

  test('mark_read：資料は hash が今の版と違えばエラー。取り込みは hash がパスと同じなら読み終える', () => {
    const s = withIntake();
    expect(applyAiOps(s, ops([{ op: 'mark_read', path: 'spec.md', hash: 'h:old' }]), ctx).ok).toBe(false);
    const read = ai(s, [
      { op: 'mark_read', path: 'spec.md', hash: 'h:spec.md' },
      { op: 'mark_read', path: 'intake:T-0001', hash: 'intake:T-0001' },
    ]);
    expect(read.sources['spec.md']).toMatchObject({ status: 'read', readHash: 'h:spec.md' });
    expect(read.intakes['T-0001']?.read).toBe(true);
    expect(applyAiOps(s, ops([{ op: 'mark_read', path: 'intake:T-0001', hash: 'h:x' }]), ctx).ok).toBe(false);
  });

  test('確認先は別名をそろえ、設定に無い名前はエラー', () => {
    const config = testConfig({ parties: [{ name: '発注元', aliases: ['お客さま'] }] });
    const c = memoryCtx(docs, { config });
    const add = (party: string) =>
      applyAiOps(
        stateWithSources(['spec.md']),
        ops([{ op: 'add_item', text: 't を確かめる', party, evidence: [{ path: 'spec.md', quote: '月末締め' }] }]),
        c,
      );
    expect(value(add('お客さま')).state.items['K-0001']?.party).toBe('発注元');
    expect(add('別の会社').ok).toBe(false);
  });

  test('merge_issues は、文・論点が対象のメッセージ・「結論を出して」の頼みも、まとめた先へ移す', () => {
    let s = ai(stateWithSources(['spec.md']), [
      { op: 'add_issue', title: '残る論点' },
      { op: 'add_issue', title: 'まとめられる論点' },
      {
        op: 'add_item',
        issue: 'I-002',
        text: '締め日',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      },
      { op: 'draft', item: 'K-0001', text: '締め日は月末ですか' },
    ]);
    s = person(s, { op: 'choose_drafts', issue: 'I-002', party: '発注元', chosen: ['K-0001'] });
    s = person(s, { op: 'request_conclusion', issue: 'I-002' });
    s = ai(s, [
      { op: 'message', issue: 'I-002', text: '送る前に確かめて' },
      { op: 'merge_issues', from: ['I-002'], into: 'I-001' },
    ]);
    expect(s.letters['L-0001']?.issue).toBe('I-001');
    expect(s.messages.map((m) => m.issue)).toEqual(['I-001']);
    expect(issueIn(s, 'I-001').wantConclusion).toBe(NOW);
    expect(issueIn(s, 'I-002').wantConclusion).toBe(null);
  });
});

describe('深掘り', () => {
  test('取り込み → record_answer（引用が原文）→ 派生で深掘り済み・ext を引き継ぐ', () => {
    let s = ai(withIntake(), [
      {
        op: 'record_answer',
        ref: 'ans',
        item: 'K-0001',
        path: 'intake:T-0001',
        quote: '月末締めで問題ありません。',
        from: '発注元',
        ext: 'BL-12',
      },
    ]);
    const answer = s.answers['A-0001'];
    expect(answer).toMatchObject({
      item: 'K-0001',
      text: '月末締めで問題ありません。',
      via: 'extract',
      ext: 'BL-12',
      explored: false,
      evidence: { path: 'intake:T-0001', lines: [2, 2], hash: 'intake:T-0001' },
    });
    expect(s.items['K-0001']).toMatchObject({ status: 'answered', ext: 'BL-12' });
    expect(phaseOf(s, issueIn(s, 'I-001'))).toBe('digging');

    s = ai(s, [
      {
        op: 'add_item',
        issue: 'I-001',
        from: 'A-0001',
        text: '祝日が月末に当たるときの扱いは',
        evidence: [{ path: 'intake:T-0001', quote: '祝日の扱いは別途相談' }],
      },
      { op: 'add_issue', from: 'A-0001', title: '祝日の扱い' },
    ]);
    expect(s.answers['A-0001']?.explored).toBe(true);
    expect(s.items['K-0002']).toMatchObject({ from: 'A-0001', ext: 'BL-12' });
    expect(s.issues['I-002']?.from).toBe('A-0001');
  });

  test('回答の原文も answer:A-… として引用できる', () => {
    let s = answered(seeded(), 'K-0001', '月末で確定です。祝日は前営業日です。');
    expect(s.answers['A-0001']).toMatchObject({ via: 'extract', evidence: { path: 'intake:T-0001' } });
    expect(s.intakes['T-0001']).toMatchObject({ label: '相手の返事', read: true });
    s = ai(s, [
      {
        op: 'decide',
        issue: 'I-001',
        text: '祝日は前営業日に締める',
        evidence: [{ path: 'answer:A-0001', quote: '祝日は前営業日' }],
      },
    ]);
    expect(s.issues['I-001']?.decided[0]?.evidence[0]).toMatchObject({ path: 'answer:A-0001', lines: [1, 1] });
  });

  test('答えになっていない返事（settles: false）は残すが、確認事項は未決のまま', () => {
    const s = ai(withIntake(), [
      {
        op: 'record_answer',
        item: 'K-0001',
        path: 'intake:T-0001',
        quote: 'ただし祝日の扱いは別途相談したいです。',
        settles: false,
      },
    ]);
    expect(s.answers['A-0001']).toMatchObject({ item: 'K-0001', explored: false });
    expect(s.items['K-0001']?.status).toBe('open');
  });

  test('同じ op の列で記録した回答を answer:@ref で引用して派生できる（ctx の状態が古くても）', () => {
    const before = withIntake();
    const s = value(
      applyAiOps(
        before,
        ops([
          {
            op: 'record_answer',
            ref: 'a1',
            item: 'K-0001',
            path: 'intake:T-0001',
            quote: '月末締めで問題ありません。',
          },
          {
            op: 'add_item',
            issue: 'I-001',
            from: '@a1',
            text: '月末が休みのときは',
            evidence: [{ path: 'answer:@a1', quote: '月末締めで問題ありません' }],
          },
        ]),
        memoryCtx(docs),
      ),
    ).state;
    expect(s.items['K-0002']).toMatchObject({ from: 'A-0001' });
    expect(s.items['K-0002']?.evidence[0]).toMatchObject({ path: 'answer:A-0001', verified: true });
    expect(s.answers['A-0001']?.explored).toBe(true);
  });

  test('照合に通らない回答は何も書かない（言い換えで相手の答えを作らない）', () => {
    const before = withIntake();
    const r = applyAiOps(
      before,
      ops([
        { op: 'add_issue', title: '先に足す論点' },
        { op: 'record_answer', item: 'K-0001', path: 'intake:T-0001', quote: '月末締めで了承します' },
      ]),
      memoryCtx(docs),
    );
    expect(r.ok).toBe(false);
    expect(before.answers).toEqual({});
    expect(before.seq.answer).toBe(0);
  });
});

describe('結論', () => {
  function concluded(): State {
    let s = answered(seeded(), 'K-0001', '月末で確定です');
    s = ai(s, [
      { op: 'explore', answer: 'A-0001', note: '足すことは無い' },
      {
        op: 'propose_conclusion',
        issue: 'I-001',
        text: '請求は月末締めにする',
        why: '発注元が月末で確定と答えた',
        evidence: [{ path: 'answer:A-0001', quote: '月末で確定です' }],
      },
    ]);
    return person(s, { op: 'approve_conclusion', issue: 'I-001' });
  }

  test('案 → 確定 → 確定のあとの回答で見直し。確定済みは見直しのときだけ置き換えられる', () => {
    const settled = concluded();
    expect(issueIn(settled, 'I-001').conclusion).toMatchObject({ state: 'approved', decidedAt: NOW });
    expect(phaseOf(settled, issueIn(settled, 'I-001'))).toBe('settled');
    const replace = (s: State) =>
      applyAiOps(
        s,
        ops([
          {
            op: 'propose_conclusion',
            issue: 'I-001',
            text: '請求は 20 日締めにする',
            why: '回答が変わった',
            evidence: [{ path: 'spec.md', quote: '月末締め' }],
          },
        ]),
        ctx,
      );
    expect(replace(settled).ok).toBe(false);

    const late = answered(settled, 'K-0001', 'やはり 20 日締めで', LATER);
    expect(phaseOf(late, issueIn(late, 'I-001'))).toBe('review');
    const replaced = value(replace(late)).state;
    expect(issueIn(replaced, 'I-001').conclusion).toMatchObject({ state: 'proposed', text: '請求は 20 日締めにする' });
  });

  test('Markdown の結論は、そのまま残し、変更の文では記号を外して引く', () => {
    const s = answered(seeded(), 'K-0001', '月末で確定です');
    const text = '**請求は月末締めにする。**\n\n- **締め日**：月末\n- **例外**：なし';
    const r = value(
      applyAiOps(
        s,
        ops([
          { op: 'explore', answer: 'A-0001', note: '足すことは無い' },
          {
            op: 'propose_conclusion',
            issue: 'I-001',
            text,
            why: '- 発注元が月末で確定と答えた',
            evidence: [{ path: 'answer:A-0001', quote: '月末で確定です' }],
          },
        ]),
        ctx,
      ),
    );
    expect(issueIn(r.state, 'I-001').conclusion?.text).toBe(text);
    const change = r.changes.find((c) => c.includes('結論の案を出した'));
    expect(change).toContain('「請求は月末締めにする。 締め日：月末 例外：なし」');
  });

  test('確定した結論も取り消せる（間違っていた）。取り消すと決まったことから外れる', () => {
    const s = person(concluded(), { op: 'reject_conclusion', issue: 'I-001', reason: '前提が違っていた' }, LATER);
    expect(issueIn(s, 'I-001').conclusion).toMatchObject({ state: 'rejected', reason: '前提が違っていた' });
    expect(phaseOf(s, issueIn(s, 'I-001'))).not.toBe('settled');
    expect(applyHumanOp(s, hop({ op: 'reject_conclusion', issue: 'I-001' }), human).ok).toBe(false);
  });

  test('確定の押し間違いは、理由なしで案に戻せる（確定していないときはエラー）', () => {
    const s = person(concluded(), { op: 'undo_conclusion', issue: 'I-001' }, LATER);
    expect(issueIn(s, 'I-001').conclusion).toMatchObject({ state: 'proposed', decidedAt: null, reason: null });
    expect(phaseOf(s, issueIn(s, 'I-001'))).not.toBe('settled');
    expect(applyHumanOp(s, hop({ op: 'undo_conclusion', issue: 'I-001' }), human).ok).toBe(false);
  });

  test('前提は確定の結論だけ。前提の結論が後で直されると見直し', () => {
    let s = ai(concluded(), [{ op: 'add_issue', title: '請求書の発行日' }]);
    const premised = (state: State) =>
      applyAiOps(
        state,
        ops([
          {
            op: 'propose_conclusion',
            issue: 'I-002',
            text: '発行は締めの翌営業日',
            why: '締めが月末と決まったため',
            evidence: [{ path: 'spec.md', quote: '翌月払い' }],
            premises: ['I-001'],
          },
        ]),
        ctx,
      );
    const fresh = ai(s, [{ op: 'add_issue', title: '前提にできない論点' }]);
    expect(
      applyAiOps(
        fresh,
        ops([
          {
            op: 'propose_conclusion',
            issue: 'I-002',
            text: 'x にする',
            why: 'y',
            evidence: [{ path: 'spec.md', quote: '翌月払い' }],
            premises: ['I-003'],
          },
        ]),
        ctx,
      ).ok,
    ).toBe(false);
    s = value(premised(s)).state;
    s = person(s, { op: 'approve_conclusion', issue: 'I-002' });
    expect(phaseOf(s, issueIn(s, 'I-002'))).toBe('settled');
    s = person(s, { op: 'edit_conclusion', issue: 'I-001', text: '請求は 20 日締めにする' }, LATER);
    expect(phaseOf(s, issueIn(s, 'I-002'))).toBe('review');
  });
});

describe('タグ', () => {
  test('タグは鍵でそろえ、案件にある表示形を使う', () => {
    const s = ai(seeded(), [{ op: 'add_issue', title: '支払い', tags: [' 請求 ', 'API', 'api'] }]);
    const again = ai(s, [{ op: 'update_issue', id: 'I-001', tags: ['Api', '請求'] }]);
    expect(s.issues['I-002']?.tags).toEqual(['請求', 'API']);
    expect(again.issues['I-001']?.tags).toEqual(['API', '請求']);
  });

  test('rename_tag：行き先の名前が既にあれば 1 つにまとめる（論点・確認事項のすべて）', () => {
    let s = ai(seeded(), [{ op: 'update_issue', id: 'I-001', tags: ['請求', '締め日'] }]);
    s = person(s, { op: 'set_item_tags', item: 'K-0001', tags: ['締め日'] });
    s = person(s, { op: 'rename_tag', from: '締め日', to: '請求' });
    expect(s.issues['I-001']?.tags).toEqual(['請求']);
    expect(s.items['K-0001']?.tags).toEqual(['請求']);
    expect(applyHumanOp(s, hop({ op: 'rename_tag', from: '無いタグ', to: 'x' }), human).ok).toBe(false);
  });
});

describe('人の op', () => {
  test('質問を削除すると隠して取り下げ（記録は残る）、戻せる。質問への依頼はその論点の依頼になり、違う論点はエラー', () => {
    let s = person(seeded(), { op: 'hide_item', item: 'K-0001', hidden: true });
    expect(s.items['K-0001']).toMatchObject({ hidden: true, status: 'dropped' });
    expect(inboxChanges(s).at(-1)).toBe('K-0001 を削除した（一覧から隠した）');
    expect(applyHumanOp(s, hop({ op: 'hide_item', item: 'K-0001', hidden: true }), human).ok).toBe(false);
    s = person(s, { op: 'hide_item', item: 'K-0001', hidden: false });
    expect(s.items['K-0001']).toMatchObject({ hidden: false, status: 'open' });
    // 送った質問は、戻すと返事待ちに戻る
    const sent = person(
      person(person(s, { op: 'approve_draft', item: 'K-0001' }), { op: 'mark_sent_item', item: 'K-0001' }),
      {
        op: 'hide_item',
        item: 'K-0001',
        hidden: true,
      },
    );
    expect(person(sent, { op: 'hide_item', item: 'K-0001', hidden: false }).items['K-0001']?.status).toBe('asking');
    s = person(s, { op: 'ask_ai', item: 'K-0001', text: '質問を短くして' });
    expect(s.requests['Q-0001']).toMatchObject({ issue: 'I-001', item: 'K-0001', answer: null });
    s = ai(s, [{ op: 'add_issue', title: '別の論点' }]);
    expect(applyHumanOp(s, hop({ op: 'ask_ai', issue: 'I-002', item: 'K-0001', text: 'x' }), human).ok).toBe(false);
  });

  test('受信箱の変更の文は適用したときの文：同じ文のメモを 2 度書いても、それぞれのメモの ID になる', () => {
    let s = person(seeded(), { op: 'memo', issue: 'I-001', text: '同じ覚え書き' });
    s = person(s, { op: 'memo', issue: 'I-001', text: '同じ覚え書き' }, LATER);
    expect(inboxChanges(s).map((c) => c.match(/M-\d{4}/u)?.[0])).toEqual(['M-0001', 'M-0002']);
    const sent = value(sendInbox(s, undefined, LATER));
    expect(sent.round.changes).toEqual(inboxChanges(s));
  });

  /** 変更の文に出る ID（文言は固定しない。確かめたいのは、どの論点・質問・回答・文を指したか） */
  const idsIn = (changes: readonly string[]): string[] => changes.join('\n').match(/[A-Z]-\d{3,}/gu) ?? [];

  test('すぐ状態に反映し、受信箱に積み、変更の文を返す', () => {
    const r = value(applyHumanOp(seeded(), hop({ op: 'approve_draft', item: 'K-0001' }), human));
    expect(r.state.items['K-0001']?.draft?.state).toBe('approved');
    expect(r.state.inbox).toHaveLength(1);
    expect(idsIn(r.changes)).toEqual(['K-0001']);
  });

  test('承認は送ったことではない。「相手に送った」で、その相手の承認済みの質問だけが返事待ちになる', () => {
    let s = ai(seeded(), [
      {
        op: 'add_item',
        issue: 'I-001',
        text: '支払い日は',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
      { op: 'draft', item: 'K-0002', text: '支払い日をご教示ください' },
    ]);
    s = person(s, { op: 'approve_draft', item: 'K-0001' });
    expect(s.items['K-0001']).toMatchObject({ status: 'open', askedAt: null });
    const r = value(applyHumanOp(s, hop({ op: 'mark_sent', party: '発注元' }), humanCtx({ now: LATER })));
    expect(r.state.items['K-0001']).toMatchObject({ status: 'asking', askedAt: LATER });
    expect(r.state.items['K-0002']).toMatchObject({ status: 'open', askedAt: null });
    expect(idsIn(r.changes)).toEqual(['K-0001']);
    expect(r.changes[0]).toContain('発注元');
    expect(applyHumanOp(r.state, hop({ op: 'mark_sent', party: '発注元' }), human).ok).toBe(false);
  });

  test('質問の案から選ぶ：選んだ点で「相手に出す文」を AI に頼み、選ばなかった点は案のまま残る。社内・別の確認先はエラー', () => {
    const s = ai(seeded(), [
      {
        op: 'add_item',
        issue: 'I-001',
        ref: 'b',
        text: '支払い日は',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
      { op: 'draft', item: '@b', text: '支払い日をご教示ください' },
      {
        op: 'add_item',
        issue: 'I-001',
        ref: 'c',
        text: '解約は',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '30 日前' }],
      },
      { op: 'draft', item: '@c', text: '解約の期限をご教示ください' },
    ]);
    const r = value(
      applyHumanOp(
        s,
        hop({ op: 'choose_drafts', issue: 'I-001', party: '発注元', chosen: ['K-0001', 'K-0003'] }),
        human,
      ),
    );
    expect(r.state.letters['L-0001']).toMatchObject({
      issue: 'I-001',
      party: '発注元',
      items: ['K-0001', 'K-0003'],
      state: 'requested',
      text: '',
    });
    expect(r.state.items['K-0001']).toMatchObject({ letter: 'L-0001', draft: { state: 'approved' } });
    expect(r.state.items['K-0002']).toMatchObject({ status: 'open', letter: null, draft: { state: 'proposed' } });
    expect(idsIn(r.changes)).toEqual(['I-001', 'K-0001', 'K-0003', 'L-0001']);
    expect(
      applyHumanOp(s, hop({ op: 'choose_drafts', issue: 'I-001', party: '社内', chosen: ['K-0001'] }), human).ok,
    ).toBe(false);
  });

  test('別案は依頼（ask_ai）で頼む：案は案のまま残り、AI が書き直すか答えるだけでも依頼が閉じる。ask_redraft・redraft_letter はもう無い', () => {
    for (const raw of [
      { op: 'ask_redraft', issue: 'I-001', items: ['K-0001'], note: 'x' },
      { op: 'redraft_letter', letter: 'L-0001', note: 'x' },
    ])
      expect(humanOpSchema.safeParse(raw).success).toBe(false);
    let s = person(seeded(), { op: 'ask_ai', item: 'K-0001', text: 'これって月末以外もできるの？' });
    expect(s.items['K-0001']?.draft?.state).toBe('proposed');
    s = ai(s, [{ op: 'answer_request', request: 'Q-0001', text: '月末以外も選べます。案はこのままでよいです' }]);
    expect(s.requests['Q-0001']?.answer).not.toBeNull();
    expect(s.items['K-0001']?.draft?.state).toBe('proposed');
  });

  test('前の版で別案を頼んだ（rejected）案・文は、人がこの案のまま OK で戻せる', () => {
    const s = seeded();
    const item = s.items['K-0001'];
    if (item?.draft) item.draft = { ...item.draft, state: 'rejected', reason: '選択肢をつけて' };
    expect(person(s, { op: 'approve_draft', item: 'K-0001' }).items['K-0001']?.draft).toEqual({
      text: '締め日は月末でよろしいでしょうか',
      state: 'approved',
      by: 'ai',
    });
  });

  test('ルームで 1 つだけ送る：その質問だけが返事待ちになる。未承認・社内・確認先が空の質問はエラー', () => {
    let s = ai(seeded(), [
      {
        op: 'add_item',
        issue: 'I-001',
        text: '支払い日は',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
      { op: 'draft', item: 'K-0002', text: '支払い日をご教示ください' },
      {
        op: 'add_item',
        issue: 'I-001',
        text: '社内の担当は',
        party: '社内',
        evidence: [{ path: 'spec.md', quote: '翌月払い' }],
      },
    ]);
    s = person(s, { op: 'approve_draft', item: 'K-0001' });
    s = person(s, { op: 'approve_draft', item: 'K-0002' });
    const r = value(applyHumanOp(s, hop({ op: 'mark_sent_item', item: 'K-0002' }), humanCtx({ now: LATER })));
    expect(r.state.items['K-0002']).toMatchObject({ status: 'asking', askedAt: LATER });
    expect(r.state.items['K-0001']).toMatchObject({ status: 'open', askedAt: null });
    expect(idsIn(r.changes)).toEqual(['K-0002']);
    expect(r.changes[0]).toContain('発注元');
    for (const item of ['K-0002', 'K-0003'])
      expect(applyHumanOp(r.state, hop({ op: 'mark_sent_item', item }), human).ok).toBe(false);
    // 押し間違いは戻せる（返事が来る前だけ）
    const back = person(r.state, { op: 'unmark_sent_item', item: 'K-0002' });
    expect(back.items['K-0002']).toMatchObject({ status: 'open', askedAt: null });
    expect(applyHumanOp(back, hop({ op: 'unmark_sent_item', item: 'K-0002' }), human).ok).toBe(false);
    const replied = person(r.state, { op: 'write_reply', item: 'K-0002', text: '25 日です' });
    expect(applyHumanOp(replied, hop({ op: 'unmark_sent_item', item: 'K-0002' }), human).ok).toBe(false);
  });

  test('返事を書く：原文のまま取り込みに残して回答にし、AI が answer: で引用できる。未決でなければエラー', () => {
    const r = value(
      applyHumanOp(
        seeded(),
        hop({ op: 'write_reply', item: 'K-0001', text: '月末で確定です。\n祝日は前営業日です。' }),
        human,
      ),
    );
    expect(r.state.answers['A-0001']).toMatchObject({ item: 'K-0001', via: 'reply', from: '発注元', explored: false });
    expect(r.state.intakes['T-0001']).toMatchObject({ text: '月末で確定です。\n祝日は前営業日です。', read: true });
    expect(r.state.items['K-0001']?.status).toBe('answered');
    expect(idsIn(r.changes)).toEqual(['K-0001', 'A-0001']);
    const s = ai(r.state, [
      {
        op: 'decide',
        issue: 'I-001',
        text: '祝日は前営業日に締める',
        evidence: [{ path: 'answer:A-0001', quote: '祝日は前営業日' }],
      },
    ]);
    expect(s.issues['I-001']?.decided[0]?.evidence[0]).toMatchObject({ path: 'answer:A-0001', lines: [2, 2] });
    // 回答ありの質問にも、追加の返事を書ける（上書きせず積む）
    const more = person(s, { op: 'write_reply', item: 'K-0001', text: 'ただし 12 月は 25 日締めです。' });
    expect(Object.values(more.answers).map((a) => a.text)).toEqual([
      '月末で確定です。\n祝日は前営業日です。',
      'ただし 12 月は 25 日締めです。',
    ]);
    const closed = person(more, { op: 'set_item_status', item: 'K-0001', status: 'resolved' });
    expect(applyHumanOp(closed, hop({ op: 'write_reply', item: 'K-0001', text: 'x' }), human).ok).toBe(false);
  });

  test('追加で聞く：返す先の質問の確認先と最新の返事を引き継ぎ、承認済みの質問として「相手に出す」にたまる', () => {
    const s = person(seeded(), { op: 'write_reply', item: 'K-0001', text: '月末です。ただし例外があります。' });
    const r = value(
      applyHumanOp(s, hop({ op: 'ask_followup', issue: 'I-001', item: 'K-0001', text: '例外とは何ですか' }), human),
    );
    expect(r.state.items['K-0002']).toMatchObject({
      issue: 'I-001',
      party: '発注元',
      from: 'A-0001',
      status: 'open',
      askedAt: null,
      origin: { type: 'written' },
      draft: { text: '例外とは何ですか', state: 'approved', by: 'human' },
    });
    expect(r.state.items['K-0002']?.evidence[0]).toMatchObject({ path: 'answer:A-0001', verified: true });
    expect(idsIn(r.changes)).toEqual(['I-001', 'K-0002']);
    // 別の論点の質問を返す先にはできない
    const other = ai(r.state, [{ op: 'add_issue', title: '別の論点' }]);
    expect(applyHumanOp(other, hop({ op: 'ask_followup', issue: 'I-002', item: 'K-0001', text: 'x' }), human).ok).toBe(
      false,
    );
  });

  test('結論を出して：AI の番になり、AI が案を出すと消える', () => {
    let s = person(seeded(), { op: 'request_conclusion', issue: 'I-001' }, LATER);
    expect(s.issues['I-001']?.wantConclusion).toBe(LATER);
    s = ai(s, [
      {
        op: 'propose_conclusion',
        issue: 'I-001',
        text: '月末締めにする',
        why: '資料のとおり',
        evidence: [{ path: 'spec.md', quote: '月末締め' }],
      },
    ]);
    expect(s.issues['I-001']?.wantConclusion).toBeNull();
    expect(applyHumanOp(s, hop({ op: 'request_conclusion', issue: 'I-001' }), human).ok).toBe(false);
  });

  test('AI のメッセージは対象の論点・質問を持てる（ベルから飛び、論点のやり取りにも出る）', () => {
    const s = ai(seeded(), [
      { op: 'message', issue: 'I-001', text: '案を出しました' },
      { op: 'message', text: '全体' },
      { op: 'message', item: 'K-0001', text: '送る前に確かめて' },
    ]);
    expect(s.messages.map((m) => [m.issue, m.item])).toEqual([
      ['I-001', null],
      [null, null],
      ['I-001', 'K-0001'],
    ]);
    expect(
      applyAiOps(
        s,
        ops([
          { op: 'add_issue', ref: 'x', title: '別' },
          { op: 'message', issue: '@x', item: 'K-0001', text: 'x' },
        ]),
        ctx,
      ).ok,
    ).toBe(false);
  });

  test('質問の案を直すと承認済みになる', () => {
    const s = person(seeded(), { op: 'edit_draft', item: 'K-0001', text: '締め日をご教示ください' });
    expect(s.items['K-0001']?.draft).toEqual({ text: '締め日をご教示ください', state: 'approved', by: 'human' });
  });

  test('「AI に送る」で受信箱が 1 つの往復になり、論点の経緯に書き、空になる。空で一言も無ければエラー', () => {
    let s = person(seeded(), { op: 'ask_ai', issue: 'I-001', text: '先方は月末で合意済み？' });
    const sent = value(sendInbox(s, '確認お願いします', NOW));
    expect(sent.round).toMatchObject({ n: 2, by: 'human', message: '確認お願いします' });
    expect(sent.round.changes[0]).toContain('先方は月末で合意済み？');
    s = sent.state;
    expect(s.inbox).toEqual([]);
    expect(s.issues['I-001']?.log.at(-1)).toMatchObject({ by: 'human', round: 2 });
    expect(sendInbox(s, undefined, NOW).ok).toBe(false);
  });
});

describe('表の取り込み', () => {
  const evidence: Evidence = {
    path: 'qa.csv',
    lines: [2, 2],
    quote: 'Q-7',
    hash: 'h:qa.csv',
    verified: true,
    outdated: false,
  };
  const row = (answer: string | null) => ({
    ref: 'qa.csv#Q-7',
    ext: 'Q-7',
    text: '締め日は',
    evidence,
    answer: answer === null ? null : { text: answer, from: '発注元', at: '2026-03-30' },
  });

  test('回答は上書きせずに積む：表の最新の回答と違うときだけ足す', () => {
    let s = value(applyImportedRows(seeded(), [row('月末です')], NOW)).state;
    expect(s.items['K-0002']).toMatchObject({ ext: 'Q-7', status: 'answered', origin: { type: 'imported' } });
    expect(s.answers['A-0001']).toMatchObject({ via: 'table', text: '月末です', ext: 'Q-7' });
    const same = value(applyImportedRows(s, [row('月末です')], NOW));
    expect(same.changes).toEqual([]);
    s = value(applyImportedRows(s, [row('20 日に変わりました')], NOW)).state;
    expect(Object.values(s.answers).map((a) => a.text)).toEqual(['月末です', '20 日に変わりました']);
  });

  test('相手の台帳に貼ったこちらの質問は、ronten の ID の列で同じ確認事項に戻る（重複を作らない・届いた扱い）', () => {
    const s = value(applyImportedRows(seeded(), [{ ...row(null), ronten: 'K-0001' }], LATER)).state;
    expect(Object.keys(s.items)).toEqual(['K-0001']);
    expect(s.items['K-0001']).toMatchObject({
      text: '締め日は月末で確定か',
      ext: 'Q-7',
      status: 'asking',
      askedAt: LATER,
    });
  });
});
