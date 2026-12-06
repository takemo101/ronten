import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  applyInputSchema,
  emptyState,
  humanOpSchema,
  progressOf,
  STATE_VERSION,
  type State,
  viewFacts,
} from '../../src/shared';
import { sourceReader } from '../../src/store/evidence';
import { withLock } from '../../src/store/lock';
import { nextSources } from '../../src/store/next';
import { lockFile } from '../../src/store/paths';
import {
  applyAi,
  applyHuman,
  checkProject,
  pullHumanRounds,
  readProject,
  scanProject,
  writeKnowledge,
} from '../../src/store/project';
import { readRounds } from '../../src/store/repository';
import { factIdOf, intakeIdOf, issueIdOf, itemIdOf, letterIdOf } from '../support/ids';
import { fixedClock, makeProject, readJson, tempDir, writeFile } from '../support/project';

const SPEC = ['# 見本の仕様', '', '請求は月末締めで翌月払い。', '解約は 30 日前までに申し出る。', ''].join('\n');

function stateOf(root: string): State {
  const r = readProject(root);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value.state;
}

async function ok<T>(p: Promise<{ ok: true; value: T } | { ok: false; errors: readonly string[] }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

const input = (ops: unknown[]) => applyInputSchema.parse({ ops });
const hop = (raw: unknown) => humanOpSchema.parse(raw);

async function seeded() {
  const clock = fixedClock();
  const root = makeProject({ 'docs/spec.md': SPEC, 'docs/memo.txt': '補足のメモ' });
  await ok(scanProject(root, clock));
  await ok(
    applyAi(
      root,
      input([
        { op: 'add_issue', ref: 'a', title: '請求の締め日' },
        {
          op: 'add_item',
          issue: '@a',
          text: '締め日は月末で確定か',
          evidence: [{ path: 'docs/spec.md', lines: [3, 3], quote: '請求は月末締め' }],
        },
        {
          op: 'add_item',
          issue: '@a',
          text: '解約の期限',
          evidence: [{ path: 'docs/spec.md', quote: '解約は 30 日前' }],
        },
      ]),
      clock,
    ),
  );
  return { root, clock };
}

describe('scan', () => {
  test('新しい・変わった・消えた・戻った資料を見つける。隠しファイル・~$・.ronten は除く', async () => {
    const clock = fixedClock();
    const root = makeProject({ 'a.md': 'A', 'b.md': 'B', '.hidden.md': 'H', '~$見積.xlsx': 'x', 'sub/c.md': 'C' });
    const first = await ok(scanProject(root, clock));
    expect(first.added.sort()).toEqual(['a.md', 'b.md', 'sub/c.md']);
    writeFile(root, 'a.md', 'A2');
    fs.rmSync(path.join(root, 'b.md'));
    const second = await ok(scanProject(root, clock));
    expect(second).toMatchObject({ added: [], changed: ['a.md'], missing: ['b.md'], restored: [] });
    writeFile(root, 'b.md', 'B');
    const third = await ok(scanProject(root, clock));
    expect(third.restored).toEqual(['b.md']);
    expect(Object.keys(stateOf(root).sources).some((p) => p.startsWith('.ronten'))).toBe(false);
  });

  test('変わった資料の根拠：引用が残っていれば行を直し、無くなれば outdated', async () => {
    const { root, clock } = await seeded();
    writeFile(root, 'docs/spec.md', ['# 見本の仕様', '', '## 追記', '請求は 月末締め で翌月払い。', ''].join('\n'));
    const r = await ok(scanProject(root, clock));
    expect(r.evidence.relocated).toBe(1);
    expect(r.evidence.outdated).toEqual(['K-0002']);
    const s = stateOf(root);
    expect(s.items['K-0001']?.evidence[0]).toMatchObject({ lines: [4, 4], outdated: false, verified: true });
    expect(s.items['K-0002']?.evidence[0]?.outdated).toBe(true);
  });
});

describe('apply', () => {
  test('1 つでも失敗したら、状態も往復の記録も書かない', async () => {
    const { root, clock } = await seeded();
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    const r = await applyAi(
      root,
      input([
        { op: 'add_issue', title: '新しい論点' },
        { op: 'add_item', text: '引用が無い', evidence: [{ path: 'docs/spec.md', quote: '資料に無い文です' }] },
      ]),
      clock,
    );
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
    expect(fs.readdirSync(path.join(root, '.ronten/rounds'))).toEqual(['000001.json']);
  });

  test('往復の記録が既にあればエラー（何も書かない）', async () => {
    const { root, clock } = await seeded();
    writeFile(root, '.ronten/rounds/000002.json', '{}');
    const r = await applyAi(root, input([{ op: 'add_issue', title: 'x の確認' }]), clock);
    expect(r.ok).toBe(false);
    expect(stateOf(root).seq.round).toBe(1);
  });

  test('mark_read：今の版のハッシュなら読み終え、読み終えた版の本文を残す。違えばエラー', async () => {
    const { root, clock } = await seeded();
    const hash = stateOf(root).sources['docs/spec.md']?.hash ?? '';
    writeFile(root, 'docs/spec.md', `${SPEC}追記\n`);
    const stale = await applyAi(root, input([{ op: 'mark_read', path: 'docs/spec.md', hash }]), clock);
    expect(stale.ok).toBe(false);
    await ok(scanProject(root, clock));
    const now = stateOf(root).sources['docs/spec.md']?.hash ?? '';
    await ok(applyAi(root, input([{ op: 'mark_read', path: 'docs/spec.md', hash: now }]), clock));
    expect(stateOf(root).sources['docs/spec.md']).toMatchObject({ status: 'read', readHash: now });
    expect(fs.existsSync(path.join(root, '.ronten/snap', `${now}.txt`))).toBe(true);
  });

  test('一覧に無いパスの根拠は受け付けない', async () => {
    const { root, clock } = await seeded();
    const r = await applyAi(
      root,
      input([{ op: 'add_item', text: 'x を確かめる', evidence: [{ path: '../outside.md', quote: 'どこかの文' }] }]),
      clock,
    );
    expect(r.ok).toBe(false);
  });

  test('check は整合していれば ok', async () => {
    const { root } = await seeded();
    expect(checkProject(root).ok).toBe(true);
    fs.rmSync(path.join(root, 'docs/spec.md'));
    const r = checkProject(root);
    expect(r.ok).toBe(false);
  });
});

describe('人の往復と pull', () => {
  test('pull は画面の受信箱を往復にして受け取る。同じ往復を 2 度返さない。--wait は操作が静かになるまで待つ', async () => {
    const { root, clock } = await seeded();
    expect(await ok(pullHumanRounds(root, clock))).toBeNull();
    await ok(applyHuman(root, hop({ op: 'memo', issue: 'I-001', text: '先方は月末で合意' }), clock));
    // 決めた直後（静かになっていない）は、まだ受け取らない
    expect(await ok(pullHumanRounds(root, clock, { quietMs: 2000 }))).toBeNull();
    expect(stateOf(root).inbox).toHaveLength(1);
    const first = await ok(pullHumanRounds(root, clock));
    expect(first?.rounds).toEqual([2]);
    expect(first?.digest).toContain('先方は月末で合意');
    expect(stateOf(root).inbox).toEqual([]);
    expect(await ok(pullHumanRounds(root, clock))).toBeNull();
    expect(readJson(root, '.ronten/rounds/000002.json')).toMatchObject({ n: 2, by: 'human' });
  });
});

describe('取り込みから回答へ', () => {
  test('会話で受けた相手の文は、取り込みに残して同じ列で回答にでき、資料が変わっても古くならない', async () => {
    const { root, clock } = await seeded();
    await ok(
      applyAi(
        root,
        input([
          { op: 'add_intake', ref: 't', label: '先方の返事', text: '1 について：締め日は月末で確定です。' },
          { op: 'record_answer', item: 'K-0001', path: 'intake:@t', quote: '締め日は月末で確定です' },
        ]),
        clock,
      ),
    );
    const data = readProject(root);
    if (!data.ok) throw new Error();
    // AI が中身を持って足した取り込みは、読み終えたもの（next に出さない）
    const n = nextSources(root, data.value.config, data.value.state, sourceReader(root), {});
    if (!n.ok) throw new Error(n.errors.join('\n'));
    expect(n.value.sources.map((s) => s.path)).not.toContain('intake:T-0001');
    const bad = await applyAi(
      root,
      input([{ op: 'record_answer', item: 'K-0002', path: 'intake:T-0001', quote: '貼った文に無い答えです' }]),
      clock,
    );
    expect(bad.ok).toBe(false);
    writeFile(root, 'docs/spec.md', '全部書き直した。\n');
    await ok(scanProject(root, clock));
    const s = stateOf(root);
    expect(s.answers['A-0001']).toMatchObject({ item: 'K-0001', text: '締め日は月末で確定です', via: 'extract' });
    expect(s.answers['A-0001']?.evidence).toMatchObject({ path: 'intake:T-0001', outdated: false });
    expect(s.intakes['T-0001']?.read).toBe(true);
    expect(s.items['K-0001']?.status).toBe('answered');
    expect(Object.keys(s.answers)).toEqual(['A-0001']);
  });
});

describe('check', () => {
  test('相手に出す文（L-）も、採番・論点と質問の実在・質問との向き・返事の文の実在を見る', () => {
    const root = makeProject({ 'a.md': 'A' });
    const at = '2026-04-01T09:00:00.000Z';
    const s = emptyState();
    s.seq.intake = 1;
    s.letters['L-0001'] = {
      id: letterIdOf('L-0001'),
      issue: issueIdOf('I-009'),
      party: '発注元',
      items: [itemIdOf('K-0001')],
      text: '',
      state: 'requested',
      by: 'ai',
      reason: null,
      askedAt: null,
      created: at,
      updated: at,
    };
    s.intakes['T-0001'] = {
      id: intakeIdOf('T-0001'),
      label: '',
      text: '返事',
      at,
      read: false,
      letter: letterIdOf('L-0005'),
      withdrawn: null,
    };
    writeFile(root, '.ronten/state.json', JSON.stringify(s));
    const r = checkProject(root);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.errors).toEqual(
        expect.arrayContaining([
          expect.stringContaining('L-0001 の番号が採番（seq 0）より大きい'),
          expect.stringContaining('L-0001 の論点 I-009 がありません'),
          expect.stringContaining('L-0001 の質問 K-0001 がありません'),
          expect.stringContaining('T-0001 が返事をした文 L-0005 がありません'),
        ]),
      );
  });
});

describe('状態の版とナレッジの書き出し', () => {
  test('版 3 の state.json は今の版に上げる：メモの問いは依頼（答えつき）に、覚え書きはメモに、質問は隠していない', () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    writeFile(
      root,
      '.ronten/state.json',
      fs.readFileSync(new URL('../fixtures/state-v3.json', import.meta.url), 'utf8'),
    );
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(s.issues['I-001']?.memos).toEqual([{ id: 'M-0001', at: '2026-03-02T09:00:00.000Z', text: '先方に確認中' }]);
    expect(s.requests).toEqual({
      'Q-0001': {
        id: 'Q-0001',
        issue: 'I-001',
        item: null,
        text: '祝日の扱いは資料にある？',
        at: '2026-03-02T10:00:00.000Z',
        answer: { text: '資料には無いので、確認事項 K-0002 にしました', at: '2026-03-02T11:00:00.000Z', changed: [] },
      },
    });
    expect(s.seq.request).toBe(1);
    expect(Object.values(s.items).map((i) => i.hidden)).toEqual([false, false]);
    expect(checkProject(root).ok).toBe(true);
  });

  test('版 4 の state.json は今の版に上げる：決まりは空・採番は 0。確定済みの論点は「結論を決まりに分ける」（AI の番）', async () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    writeFile(
      root,
      '.ronten/state.json',
      fs.readFileSync(new URL('../fixtures/state-v4.json', import.meta.url), 'utf8'),
    );
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(s.facts).toEqual({});
    expect(s.seq.fact).toBe(0);
    expect(s.inbox.map((e) => e.change)).toEqual([
      'I-001「請求の締め日」の結論を確定した：「請求は月末締め・翌月払いとする。」',
      'I-002「解約の期限」にメモを書いた（M-0001）：「先方の担当に確かめる」',
    ]);
    const issue = s.issues['I-001'];
    if (!issue) throw new Error('I-001 がありません');
    expect(progressOf(s, issue, '社内')).toMatchObject({ phase: 'settled', turn: 'ai', next: '結論を決まりに分ける' });
    expect(checkProject(root).ok).toBe(true);
    await ok(applyHuman(root, hop({ op: 'memo', issue: 'I-002', text: '期限は来週' }), fixedClock()));
    expect(readJson(root, '.ronten/state.json')).toMatchObject({ version: STATE_VERSION, seq: { fact: 0 }, facts: {} });
  });

  test('版 5 の state.json は今の版に上げる：取り込みは取り消していない。画面で書いた返事を取り消せ、戻せる', async () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    writeFile(
      root,
      '.ronten/state.json',
      fs.readFileSync(new URL('../fixtures/state-v5.json', import.meta.url), 'utf8'),
    );
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.intakes).map((t) => t.withdrawn)).toEqual([null, null]);
    expect(s.facts['D-0001']?.status).toBe('active');
    expect(checkProject(root).ok).toBe(true);
    // AI が会話から残した取り込み（T-0001）は取り消せない。画面で書いた返事（T-0002）は取り消せる
    const bad = await applyHuman(root, hop({ op: 'withdraw_reply', intake: 'T-0001' }), fixedClock());
    expect(bad.ok).toBe(false);
    await ok(applyHuman(root, hop({ op: 'withdraw_reply', intake: 'T-0002', reason: '押し間違い' }), fixedClock()));
    expect(stateOf(root).items['K-0002']?.status).toBe('asking');
    await ok(applyHuman(root, hop({ op: 'restore_reply', intake: 'T-0002' }), fixedClock()));
    expect(stateOf(root).items['K-0002']?.status).toBe('answered');
    expect(readJson(root, '.ronten/state.json')).toMatchObject({
      version: STATE_VERSION,
      intakes: { 'T-0002': { withdrawn: null } },
    });
  });

  test('版 6 の state.json は今の版に上げる：論点に食い違いは無い。apply の返り値に近い決まり、食い違いを付けると見直し中', async () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    writeFile(
      root,
      '.ronten/state.json',
      fs.readFileSync(new URL('../fixtures/state-v6.json', import.meta.url), 'utf8'),
    );
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.issues).map((i) => i.conflicts)).toEqual([[], []]);
    expect(checkProject(root).ok).toBe(true);
    const clock = fixedClock('2026-03-06T09:00:00.000Z');
    const recorded = await ok(
      applyAi(
        root,
        input([
          { op: 'add_intake', ref: 'r', label: '相手の返事', text: '月末締めではなく 20 日締めです。' },
          { op: 'record_answer', item: 'K-0001', path: 'intake:@r', quote: '月末締めではなく 20 日締めです。' },
        ]),
        clock,
      ),
    );
    expect(recorded.near).toEqual([
      { target: 'A-0003', facts: [{ id: 'D-0001', text: '請求は月末締めとする', issue: 'I-001' }] },
    ]);
    // 知らない決まりとの食い違いは失敗し、何も書かない
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    const conflict = {
      op: 'raise_conflict',
      title: '締め日は月末か 20 日か',
      note: 'D-0001 は月末締め、A-0003 は 20 日締め',
      facts: ['D-0001'],
      with: { answer: 'A-0003' },
      evidence: [{ path: 'answer:A-0003', quote: '20 日締めです。' }],
    };
    expect((await applyAi(root, input([{ ...conflict, facts: ['D-0002'] }]), clock)).ok).toBe(false);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(root, '.ronten/rounds/000005.json'))).toBe(false);
    const raised = await ok(applyAi(root, input([conflict]), clock));
    expect(raised.near).toBeUndefined();
    // 回答の質問の論点（I-001）に付く。新しい論点は立てない
    expect(stateOf(root).issues['I-001']?.conflicts).toMatchObject([
      { facts: ['D-0001'], answer: 'A-0003', fact: null, resolved: null },
    ]);
    expect(stateOf(root).issues['I-003']).toBeUndefined();
    expect(viewFacts(stateOf(root)).find((f) => f.id === 'D-0001')?.reviewIn).toBe('I-001');
    expect(checkProject(root).ok).toBe(true);
  });

  test('版 7 の state.json は今の版に上げる：決まりは移していない。移す・取り下げる・わかっていることを移すができ、書くときは今の版', async () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    writeFile(
      root,
      '.ronten/state.json',
      fs.readFileSync(new URL('../fixtures/state-v7.json', import.meta.url), 'utf8'),
    );
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.facts).map((f) => [f.id, f.status, f.movedFrom])).toEqual([
      ['D-0001', 'active', []],
      ['D-0002', 'proposed', []],
    ]);
    expect(checkProject(root).ok).toBe(true);
    const clock = fixedClock('2026-12-06T09:00:00.000Z');
    await ok(
      applyAi(
        root,
        input([
          { op: 'add_issue', ref: 'pay', title: '支払いの時期', gist: '翌月払いかどうか' },
          { op: 'move_fact', facts: ['D-0001'], issue: '@pay' },
          { op: 'move_decided', from: 'I-001', to: '@pay', text: '支払いは翌月' },
          { op: 'withdraw_fact', facts: ['D-0002'], reason: '出し直す' },
        ]),
        clock,
      ),
    );
    const after = stateOf(root);
    expect(after.facts['D-0001']).toMatchObject({ issue: 'I-003', movedFrom: [{ issue: 'I-001' }] });
    expect(after.facts['D-0002']).toMatchObject({ status: 'withdrawn', reason: '出し直す' });
    expect(after.issues['I-003']?.decided.map((d) => d.text)).toEqual(['支払いは翌月']);
    expect(readJson(root, '.ronten/state.json')).toMatchObject({ version: STATE_VERSION });
    expect(checkProject(root).ok).toBe(true);
  });

  test('版 8 の state.json は今の版に上げる：結論は行を持たない（前の版の規則のまま）。食い違いの論点は、その論点に付いた未決の食い違いになり、2 つの道で決められる', async () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    writeFile(
      root,
      '.ronten/state.json',
      fs.readFileSync(new URL('../fixtures/state-v8.json', import.meta.url), 'utf8'),
    );
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.issues).map((i) => [i.id, i.conclusion?.state ?? null, i.conclusion?.facts])).toEqual([
      ['I-001', 'approved', null],
      ['I-002', 'proposed', null],
      ['I-003', null, undefined],
    ]);
    const conflictIssue = s.issues['I-003'];
    expect(conflictIssue?.conflicts).toEqual([
      {
        facts: ['D-0001'],
        answer: 'A-0002',
        fact: null,
        note: 'D-0001 は月末締め、A-0002 は 20 日締め',
        evidence: [],
        at: conflictIssue?.created,
        resolved: null,
      },
    ]);
    expect(viewFacts(s).find((f) => f.id === 'D-0001')?.reviewIn).toBe('I-003');
    if (!conflictIssue) throw new Error('I-003 がありません');
    expect(progressOf(s, conflictIssue, '社内')).toMatchObject({ turn: 'you', next: '食い違い：どちらを採るか決める' });
    expect(checkProject(root).ok).toBe(true);
    // 前の版の結論の案（行なし）を確定すると、前の版の規則のまま「結論を決まりに分ける」
    const clock = fixedClock('2026-12-07T09:00:00.000Z');
    await ok(applyHuman(root, hop({ op: 'approve_conclusion', issue: 'I-002' }), clock));
    const approved = stateOf(root).issues['I-002'];
    if (!approved) throw new Error('I-002 がありません');
    expect(progressOf(stateOf(root), approved, '社内').next).toBe('結論を決まりに分ける');
    // 前の版の食い違いも、今の決まりのままにできる（見直し中が外れる）。書くときは今の版
    await ok(applyHuman(root, hop({ op: 'resolve_conflict', issue: 'I-003', take: 'keep' }), clock));
    expect(viewFacts(stateOf(root)).find((f) => f.id === 'D-0001')?.reviewIn).toBeNull();
    expect(readJson(root, '.ronten/state.json')).toMatchObject({ version: STATE_VERSION });
    expect(checkProject(root).ok).toBe(true);
  });

  test('前の版の往復の記録にある、もう使わない op（reply_memo・ask_redraft・redraft_letter）と、行の無い結論の案も読める', () => {
    const root = makeProject({ 'a.md': 'A' });
    const at = '2026-03-01T09:00:00.000Z';
    const round = (n: number, ops: unknown[]) =>
      writeFile(
        root,
        `.ronten/rounds/${String(n).padStart(6, '0')}.json`,
        JSON.stringify({ n, by: 'human', at, ops, message: null, changes: [] }),
      );
    round(1, [{ op: 'reply_memo', memo: 'M-0001', text: '答え' }]);
    round(2, [
      { op: 'ask_redraft', issue: 'I-001', items: ['K-0001'], note: '短く' },
      { op: 'redraft_letter', letter: 'L-0001', note: '短く' },
    ]);
    round(3, [
      {
        op: 'propose_conclusion',
        issue: 'I-001',
        text: '月末締め',
        why: '回答のとおり',
        evidence: [{ path: 'answer:A-0001', quote: '月末締めで確定です。' }],
      },
    ]);
    const r = readRounds(root, 0);
    expect(r.ok && r.value.map((x) => x.ops.map((o) => o.op))).toEqual([
      ['reply_memo'],
      ['ask_redraft', 'redraft_letter'],
      ['propose_conclusion'],
    ]);
  });

  test('版 1 の state.json は読まず、作り直しを促す', () => {
    const root = makeProject({ 'a.md': 'A' });
    writeFile(root, '.ronten/state.json', JSON.stringify({ version: 1 }));
    const r = readProject(root);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain('作り直して');
  });

  test('版 2 の state.json は今の版に上げて読み、書くときは今の版で書く', async () => {
    const root = makeProject({ 'docs/spec.md': SPEC }, { parties: ['発注元'] });
    const v2 = fs.readFileSync(new URL('../fixtures/state-v2.json', import.meta.url), 'utf8');
    writeFile(root, '.ronten/state.json', v2);
    const s = stateOf(root);
    expect(s.version).toBe(STATE_VERSION);
    expect(s.seq.letter).toBe(0);
    expect(s.letters).toEqual({});
    expect(s.items['K-0001']).toMatchObject({ background: '', letter: null });
    expect(s.items['K-0001']?.evidence[0]?.outdated).toBe(false);
    expect(s.answers['A-0001']?.evidence?.outdated).toBe(false);
    expect(s.intakes['T-0001']?.letter).toBe(null);
    // 時刻の無い決まったことは、論点を作った時刻に置く
    expect(s.issues['I-001']?.decided[0]?.at).toBe('2026-03-01T09:00:00.000Z');
    expect(s.issues['I-001']?.wantConclusion).toBe(null);
    expect(s.rules['R-001']?.why).toBe('');
    expect(s.messages[0]).toMatchObject({ issue: null, item: null });
    // 版 2 の受信箱には変更の文が無い：移行で作る
    expect(s.inbox[0]?.change).toBe('K-0002 の確認先を「発注元」にした');
    await ok(applyHuman(root, hop({ op: 'set_item_status', item: 'K-0002', status: 'dropped' }), fixedClock()));
    expect(readJson(root, '.ronten/state.json')).toMatchObject({
      version: STATE_VERSION,
      seq: { letter: 0, request: 0, fact: 0 },
      facts: {},
    });
  });

  test('knowledge は指定の場所に目次と論点のファイルを書き、メモを入れない', async () => {
    const { root, clock } = await seeded();
    await ok(
      applyAi(
        root,
        input([
          {
            op: 'propose_conclusion',
            issue: 'I-001',
            text: '請求は月末締めとする',
            why: '仕様に書かれている',
            evidence: [{ path: 'docs/spec.md', quote: '請求は月末締め' }],
            facts: [],
          },
        ]),
        clock,
      ),
    );
    await ok(applyHuman(root, hop({ op: 'approve_conclusion', issue: 'I-001' }), clock));
    await ok(applyHuman(root, hop({ op: 'memo', issue: 'I-001', text: '社内だけの覚え書き' }), clock));
    const out = path.join(tempDir(), 'kb');
    const r = writeKnowledge(root, out);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.files).toContain('index.md');
    expect(r.value.files).toContain('I-001.md');
    const text = fs.readFileSync(path.join(out, 'I-001.md'), 'utf8');
    expect(text).toContain('請求は月末締めとする');
    expect(text).not.toContain('社内だけの覚え書き');
  });
});

describe('決まり（store）', () => {
  async function withFact() {
    const { root, clock } = await seeded();
    await ok(
      applyAi(
        root,
        input([
          {
            op: 'propose_fact',
            issue: 'I-001',
            text: '請求は月末締めとする',
            evidence: [{ path: 'docs/spec.md', quote: '請求は月末締め' }],
          },
        ]),
        clock,
      ),
    );
    return { root, clock };
  }
  const stateText = (root: string): string => fs.readFileSync(path.join(root, '.ronten', 'state.json'), 'utf8');

  test('承認はすぐ書いて受信箱に積む。状態の違う承認・照合できない候補は、状態も往復の記録も書かない', async () => {
    const { root, clock } = await withFact();
    await ok(applyHuman(root, hop({ op: 'approve_facts', facts: ['D-0001'] }), clock));
    expect(stateOf(root).facts['D-0001']).toMatchObject({ status: 'active', decidedAt: clock.now() });
    expect(stateOf(root).inbox.at(-1)?.change).toBe('D-0001 を決まりにした：「請求は月末締めとする」');
    const before = stateText(root);
    const round = stateOf(root).seq.round;
    expect((await applyHuman(root, hop({ op: 'approve_facts', facts: ['D-0001'] }), clock)).ok).toBe(false);
    const bad = input([
      {
        op: 'propose_fact',
        issue: null,
        text: '根拠が無い',
        evidence: [{ path: 'docs/spec.md', quote: '資料に無い文です' }],
      },
    ]);
    expect((await applyAi(root, bad, clock)).ok).toBe(false);
    expect(stateText(root)).toBe(before);
    expect(readRounds(root, round)).toEqual({ ok: true, value: [] });
  });

  test('scan で資料が変わり引用が無くなったら、決まりの根拠は outdated になる', async () => {
    const { root, clock } = await withFact();
    writeFile(root, 'docs/spec.md', SPEC.replace('請求は月末締めで翌月払い。', '請求は 20 日締め。'));
    const summary = await ok(scanProject(root, clock));
    expect(summary.evidence.outdated).toContain('D-0001');
    expect(stateOf(root).facts['D-0001']?.evidence[0]?.outdated).toBe(true);
  });

  test('check は決まりの論点・置き換える決まり・根拠の資料を確かめる', async () => {
    const { root } = await withFact();
    const s = stateOf(root);
    const f = s.facts['D-0001'];
    if (!f) throw new Error('D-0001 がありません');
    s.facts['D-0001'] = {
      ...f,
      issue: issueIdOf('I-009'),
      supersedes: [factIdOf('D-0007')],
      evidence: f.evidence.map((e) => ({ ...e, path: 'docs/none.md' })),
    };
    writeFile(root, '.ronten/state.json', JSON.stringify(s));
    const r = checkProject(root);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.errors).toEqual(
        expect.arrayContaining([
          'D-0001 の論点 I-009 がありません',
          'D-0001 が置き換える決まり D-0007 がありません',
          'D-0001 の根拠の資料 docs/none.md がありません',
        ]),
      );
  });
});

describe('排他', () => {
  test('死んだ pid のロックは取り直す。生きている pid のロックは待ちの上限でエラー', async () => {
    const { root } = await seeded();
    fs.writeFileSync(lockFile(root), '999999999');
    await expect(withLock(root, () => 'done')).resolves.toBe('done');
    expect(fs.existsSync(lockFile(root))).toBe(false);
    fs.writeFileSync(lockFile(root), String(process.pid));
    await expect(withLock(root, () => 'never', 200)).rejects.toThrow(/取れません/);
    fs.rmSync(lockFile(root));
  });
});
