import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { applyInputSchema, humanOpSchema, STATE_VERSION, type State } from '../../src/shared';
import { stageCommit } from '../../src/store/commit';
import { Fault } from '../../src/store/fault';
import { commitFile } from '../../src/store/paths';
import {
  applyAi,
  applyHuman,
  checkProject,
  initProject,
  pullHumanRounds,
  readProject,
  scanProject,
} from '../../src/store/project';
import { roundWrite, stateWrite } from '../../src/store/repository';
import { fixedClock, makeProject, readJson, tempDir, writeFile } from '../support/project';

const NOW = '2026-04-01T09:00:00.000Z';
/** 作り物の QA 表（テキスト）：3 行目が質問、4 行目が回答 */
const QA = [
  '# 見本の QA 表',
  '',
  'No.1 予約の連絡はメールで送りますか。',
  '回答：電話の連絡も残してください。',
  '',
].join('\n');

function stateOf(root: string): State {
  const r = readProject(root, NOW);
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

/** QA 表の 1 行を、客先の人とのスレッドに取り込み、決定の案を出したところ */
async function seeded() {
  const clock = fixedClock();
  const root = makeProject({ 'docs/qa.md': QA });
  await ok(scanProject(root, clock));
  await ok(
    applyAi(
      root,
      input([
        {
          op: 'add_person',
          ref: 'k',
          name: '山本',
          org: '見本市・生涯学習課',
          role: '係長',
          side: 'client',
          aliases: ['山本係長'],
        },
        { op: 'add_issue', ref: 'a', title: '予約の連絡手段', chapter: '予約' },
        {
          op: 'ingest',
          thread: {
            key: 'qa:docs/qa.md#1',
            issue: '@a',
            channel: 'qa',
            label: 'No.1',
            about: '予約の連絡',
            with: ['@k'],
            path: 'docs/qa.md',
          },
          messages: [
            { key: 'q1', by: '私', text: '予約の連絡はメールで送りますか。', lines: 3 },
            { key: 'a1', by: '山本係長', text: '電話の連絡も残してください。', lines: 4 },
          ],
        },
        {
          op: 'propose_decision',
          thread: 'S-001',
          message: 'M-0002',
          quote: '電話の連絡も残して',
          text: '予約の連絡は電話も残す',
          agreed: ['山本'],
        },
      ]),
      clock,
    ),
  );
  return { root, clock };
}

describe('init', () => {
  test('設定の雛形と、空の状態（人の名簿に「私」だけ）を書く。設定があれば止まる', async () => {
    const root = tempDir();
    const r = await initProject(root, NOW);
    expect(r.ok).toBe(true);
    const s = readJson(root, '.ronten/state.json') as State;
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.people)).toMatchObject([{ id: 'P-001', name: '私', side: 'me', created: NOW }]);
    expect((await initProject(root, NOW)).ok).toBe(false);
  });
});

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

  test('取り込んだメッセージの原文：資料に残っていれば行を直し、無くなれば outdated', async () => {
    const { root, clock } = await seeded();
    writeFile(
      root,
      'docs/qa.md',
      ['# 見本の QA 表', '', '## 追記', 'No.1 予約の連絡はメールで送りますか。', ''].join('\n'),
    );
    const r = await ok(scanProject(root, clock));
    expect(r.evidence).toEqual({ relocated: 1, outdated: ['M-0002'] });
    const s = stateOf(root);
    expect(s.messages['M-0001']?.evidence).toMatchObject({ lines: [4, 4], outdated: false, verified: true });
    expect(s.messages['M-0002']?.evidence?.outdated).toBe(true);
  });
});

describe('apply', () => {
  test('ingest：資料の原文と照合した根拠つきで取り込み、発言者は名簿の名前・別名で引く', async () => {
    const { root } = await seeded();
    const s = stateOf(root);
    expect(s.threads['S-001']).toMatchObject({ key: 'qa:docs/qa.md#1', issue: 'I-001', path: 'docs/qa.md' });
    expect(s.messages['M-0001']).toMatchObject({ kind: 'said', by: 'P-001', author: 'ai' });
    expect(s.messages['M-0002']).toMatchObject({
      by: 'P-002',
      evidence: { path: 'docs/qa.md', lines: [4, 4], verified: true, outdated: false },
    });
    expect(s.decisions['D-0001']).toMatchObject({ status: 'proposed', number: null, agreed: ['P-002'] });
    expect(readJson(root, '.ronten/rounds/000001.json')).toMatchObject({ n: 1, by: 'ai' });
  });

  test('ingest の原文が資料に無ければ、状態も往復の記録も書かない', async () => {
    const { root, clock } = await seeded();
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    const r = await applyAi(
      root,
      input([
        { op: 'add_issue', title: '新しい論点' },
        {
          op: 'ingest',
          thread: { key: 'qa:docs/qa.md#2', channel: 'qa', label: 'No.2', about: '貸出', path: 'docs/qa.md' },
          messages: [{ by: '山本', text: '資料に無い回答です。' }],
        },
      ]),
      clock,
    );
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
    expect(fs.readdirSync(path.join(root, '.ronten/rounds'))).toEqual(['000001.json']);
  });

  test('ingest の資料が一覧に無ければ受け付けない', async () => {
    const { root, clock } = await seeded();
    const r = await applyAi(
      root,
      input([
        {
          op: 'ingest',
          thread: { key: 'doc:outside', channel: 'doc', label: '外', about: '外の資料', path: '../outside.md' },
          messages: [{ by: '山本', text: 'どこかの文です' }],
        },
      ]),
      clock,
    );
    expect(r.ok).toBe(false);
    expect(stateOf(root).seq.round).toBe(1);
  });

  test('往復の記録が既にあればエラー（何も書かない）', async () => {
    const { root, clock } = await seeded();
    writeFile(root, '.ronten/rounds/000002.json', '{}');
    const r = await applyAi(root, input([{ op: 'add_issue', title: '貸出の上限' }]), clock);
    expect(r.ok).toBe(false);
    expect(stateOf(root).seq.round).toBe(1);
  });

  test('mark_read：今の版のハッシュなら読み終え、読み終えた版の本文を残す。違えばエラー', async () => {
    const { root, clock } = await seeded();
    const hash = stateOf(root).sources['docs/qa.md']?.hash ?? '';
    writeFile(root, 'docs/qa.md', `${QA}追記\n`);
    const stale = await applyAi(root, input([{ op: 'mark_read', path: 'docs/qa.md', hash }]), clock);
    expect(stale.ok).toBe(false);
    await ok(scanProject(root, clock));
    const now = stateOf(root).sources['docs/qa.md']?.hash ?? '';
    await ok(applyAi(root, input([{ op: 'mark_read', path: 'docs/qa.md', hash: now }]), clock));
    expect(stateOf(root).sources['docs/qa.md']).toMatchObject({ status: 'read', readHash: now });
    expect(fs.existsSync(path.join(root, '.ronten/snap', `${now}.txt`))).toBe(true);
  });
});

describe('人の op と pull', () => {
  test('人の op はすぐ書いて受信箱に積む。失敗したら何も書かない', async () => {
    const { root, clock } = await seeded();
    const r = await ok(applyHuman(root, hop({ op: 'confirm_decision', decision: 'D-0001' }), clock));
    expect(r.state.decisions['D-0001']).toMatchObject({ status: 'active', number: 1 });
    expect(stateOf(root).inbox).toHaveLength(1);
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    const bad = await applyHuman(root, hop({ op: 'confirm_conclusion', issue: 'I-009' }), clock);
    expect(bad.ok).toBe(false);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
  });

  test('pull は受信箱を往復にして受け取る。同じ往復を 2 度返さない。quietMs の間は待つ', async () => {
    const { root, clock } = await seeded();
    expect(await ok(pullHumanRounds(root, clock))).toBeNull();
    await ok(
      applyHuman(root, hop({ op: 'ask_ai', thread: 'S-001', issue: null, text: '電話の件数の根拠は？' }), clock),
    );
    // 決めた直後（静かになっていない）は、まだ受け取らない
    expect(await ok(pullHumanRounds(root, clock, { quietMs: 2000 }))).toBeNull();
    expect(stateOf(root).inbox).toHaveLength(1);
    clock.set('2026-04-01T09:00:03.000Z');
    const first = await ok(pullHumanRounds(root, clock, { quietMs: 2000 }));
    expect(first?.rounds).toEqual([2]);
    expect(first?.digest).toContain('指示ではない');
    expect(first?.digest).toContain('電話の件数の根拠は？');
    expect(stateOf(root).inbox).toEqual([]);
    expect(stateOf(root).cursor.aiSeenRound).toBe(2);
    expect(await ok(pullHumanRounds(root, clock))).toBeNull();
    expect(readJson(root, '.ronten/rounds/000002.json')).toMatchObject({ n: 2, by: 'human' });
  });
});

describe('check', () => {
  test('整合していれば ok。根拠の資料が無ければエラー', async () => {
    const { root } = await seeded();
    expect(checkProject(root, NOW)).toEqual({ ok: true, value: { warnings: [] } });
    fs.rmSync(path.join(root, 'docs/qa.md'));
    const r = checkProject(root, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.errors).toEqual([
        'M-0001 の根拠の資料 docs/qa.md がありません',
        'M-0002 の根拠の資料 docs/qa.md がありません',
      ]);
  });

  test('参照の実在・採番・要件の番号の重複はエラー', async () => {
    const { root, clock } = await seeded();
    await ok(applyHuman(root, hop({ op: 'confirm_decision', decision: 'D-0001' }), clock));
    await ok(
      applyHuman(
        root,
        hop({
          op: 'add_decision',
          issue: 'I-001',
          thread: null,
          message: null,
          text: '通知の文は社内で作る',
          kind: '前提',
          agreed: ['P-001'],
        }),
        clock,
      ),
    );
    const s = readJson(root, '.ronten/state.json') as {
      decisions: Record<string, { number: number | null; agreed: string[] }>;
      threads: Record<string, { issue: string | null }>;
      issues: Record<string, { links: unknown[] }>;
      seq: { message: number };
    };
    const d2 = s.decisions['D-0002'];
    const t = s.threads['S-001'];
    const i1 = s.issues['I-001'];
    if (!d2 || !t || !i1) throw new Error('作り物の状態が足りません');
    i1.links = [{ to: 'I-009', type: 'relates', note: '無い論点', at: NOW }];
    d2.number = 1;
    d2.agreed = ['P-009'];
    t.issue = 'I-009';
    s.seq.message = 1;
    writeFile(root, '.ronten/state.json', JSON.stringify(s));
    const r = checkProject(root, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect([...r.errors].sort()).toEqual(
        [
          'M-0002 の番号が採番（seq 1）より大きい（再利用のおそれ）',
          'S-001 の論点 I-009 がありません',
          'I-001 の関連の相手 I-009 がありません',
          'D-0002 の合意 P-009 が名簿にありません',
          'D-0002 と D-0001 の要件の番号（1）が同じです',
        ].sort(),
      );
  });

  test('注意：抜けた往復の記録・資料の今の版に無い原文・あなたが 1 人でない', async () => {
    const { root, clock } = await seeded();
    writeFile(root, 'docs/qa.md', 'No.1 予約の連絡はメールで送りますか。\n');
    await ok(scanProject(root, clock));
    fs.rmSync(path.join(root, '.ronten/rounds/000001.json'));
    const s = readJson(root, '.ronten/state.json') as { people: Record<string, { side: string }> };
    const p2 = s.people['P-002'];
    if (!p2) throw new Error('作り物の状態が足りません');
    p2.side = 'me';
    writeFile(root, '.ronten/state.json', JSON.stringify(s));
    const r = checkProject(root, NOW);
    expect(r).toEqual({
      ok: true,
      value: {
        warnings: [
          'あなた（立場 me）の人が 2 人です（1 人にしてください）',
          'M-0002 の原文が資料 docs/qa.md の今の版にありません',
          '往復の記録 1 がありません',
        ],
      },
    });
  });
});

describe('書き込みの束（コミット）', () => {
  /** `.ronten/` の下に残った一時ファイル */
  const tmpFiles = (root: string): string[] =>
    fs
      .readdirSync(path.join(root, '.ronten'), { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.tmp'));

  test('rename の途中で落ちた（記録と一時ファイルが残った）形から、次の操作が rename を終えてから進む', async () => {
    const { root, clock } = await seeded();
    const s = stateOf(root);
    const round = roundWrite(root, { n: 2, by: 'human', at: NOW, ops: [], message: null, changes: ['作り物の往復'] });
    if (!round.ok) throw new Error(round.errors.join('\n'));
    stageCommit(root, [round.value, stateWrite(root, { ...s, seq: { ...s.seq, round: 2 } })]);
    // 往復の記録の rename だけが済んだところで落ちた
    const record = readJson(root, '.ronten/commit.json') as { renames: { from: string; to: string }[] };
    const first = record.renames[0];
    if (!first) throw new Error('コミットの記録が空です');
    fs.renameSync(path.join(root, '.ronten', first.from), path.join(root, '.ronten', first.to));
    expect(stateOf(root).seq.round).toBe(1);

    const r = await ok(applyAi(root, input([{ op: 'add_issue', title: '貸出の上限' }]), clock));
    expect(r.round).toBe(3);
    expect(stateOf(root).seq.round).toBe(3);
    expect(fs.readdirSync(path.join(root, '.ronten/rounds'))).toEqual(['000001.json', '000002.json', '000003.json']);
    expect(fs.existsSync(commitFile(root))).toBe(false);
    expect(tmpFiles(root)).toEqual([]);
  });

  test('記録が .ronten/ の外を指していれば、rename せずに止まる', async () => {
    const { root, clock } = await seeded();
    writeFile(root, '.ronten/commit.json', JSON.stringify({ renames: [{ from: '../docs/qa.md', to: 'state.json' }] }));
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    await expect(applyAi(root, input([{ op: 'add_issue', title: '貸出の上限' }]), clock)).rejects.toThrow(
      /外を指しています/,
    );
    expect(fs.readFileSync(path.join(root, 'docs/qa.md'), 'utf8')).toBe(QA);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
  });

  test('一時ファイルも書く先も無い組（済んだと確かめられない）が記録にあれば、続けずに止まり、記録を残す', async () => {
    const { root, clock } = await seeded();
    const record = JSON.stringify({ renames: [{ from: 'rounds/000002.json.1.tmp', to: 'rounds/000002.json' }] });
    writeFile(root, '.ronten/commit.json', record);
    const before = fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8');
    const next = applyAi(root, input([{ op: 'add_issue', title: '貸出の上限' }]), clock);
    await expect(next).rejects.toBeInstanceOf(Fault);
    await expect(next).rejects.toThrow(/一時ファイル .* も、書く先の .* もありません/);
    expect(fs.readFileSync(commitFile(root), 'utf8')).toBe(record);
    expect(fs.readFileSync(path.join(root, '.ronten/state.json'), 'utf8')).toBe(before);
  });

  test('書く先の置き場が無い組が記録にあれば、続けずに止まり、記録と一時ファイルを残す', async () => {
    const { root, clock } = await seeded();
    const s = stateOf(root);
    const tmp = '.ronten/state.json.1.tmp';
    writeFile(root, tmp, JSON.stringify({ ...s, seq: { ...s.seq, round: 2 } }));
    const record = JSON.stringify({ renames: [{ from: 'state.json.1.tmp', to: 'gone/state.json' }] });
    writeFile(root, '.ronten/commit.json', record);
    const next = applyAi(root, input([{ op: 'add_issue', title: '貸出の上限' }]), clock);
    await expect(next).rejects.toBeInstanceOf(Fault);
    await expect(next).rejects.toThrow(/置き場がありません/);
    expect(fs.readFileSync(commitFile(root), 'utf8')).toBe(record);
    expect(fs.existsSync(path.join(root, tmp))).toBe(true);
    expect(stateOf(root).seq.round).toBe(1);
  });
});
