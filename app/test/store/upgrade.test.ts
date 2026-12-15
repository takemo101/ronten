// 前の版の状態（0.1・0.2.0〜0.2.12 の実物の fixtures）を、今の版（STATE_VERSION。今は 17）で読む。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { STATE_VERSION, type State } from '../../src/shared';
import { upgradeState } from '../../src/store/migrate';
import { checkProject, readProject } from '../../src/store/project';
import { readRounds } from '../../src/store/repository';
import { makeProject, writeFile } from '../support/project';

const NOW = '2026-12-12T00:00:00.000Z';
const FIXTURES = path.join(__dirname, '..', 'fixtures');
const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8')) as Record<string, unknown>;

function upgraded(raw: unknown): State {
  const r = upgradeState(raw, NOW);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

describe('0.1（版 9）からの移行', () => {
  test('人・論点・スレッド・メッセージ・決定・結論・番号にする。受信箱は空', () => {
    const s = upgraded(fixture('state-v9.json'));
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.people).map((p) => [p.id, p.name, p.side])).toEqual([
      ['P-001', '私', 'me'],
      ['P-002', '発注元', 'client'],
      ['P-003', '図書館の窓口', 'client'],
    ]);
    expect(Object.values(s.issues).map((i) => [i.id, i.title, i.chapter, i.status])).toEqual([
      ['I-001', '予約の上限冊数', '予約', 'open'],
      ['I-002', '予約の連絡', '連絡', 'open'],
      ['I-003', '延滞中の予約', null, 'open'],
    ]);
    expect(s.issues['I-001']?.conclusion).toMatchObject({
      text: '予約は 1 人 10 冊まで。',
      state: 'approved',
      decidedAt: '2026-12-11T15:24:30.623Z',
      agreed: ['P-002'],
      decisions: ['D-0001'],
    });
    expect(s.decisions['D-0001']).toMatchObject({
      issue: 'I-001',
      text: '予約は 1 人 10 冊までとする。',
      kind: '今回対応',
      agreed: ['P-002'],
      status: 'active',
      number: 1,
      thread: null,
      message: null,
    });
    expect(Object.values(s.threads).map((t) => [t.id, t.key, t.issue, t.label, t.with, t.settled])).toEqual([
      ['S-001', 'ronten:K-0001', 'I-002', 'K-0001', ['P-002'], false],
      ['S-002', 'ronten:K-0002', 'I-003', 'K-0002', ['P-003'], false],
    ]);
    expect(s.threads['S-001']).toMatchObject({ channel: 'other', about: '電話の連絡を残しますか', reviewedAt: NOW });
    expect(Object.values(s.messages).map((m) => [m.id, m.thread, m.issue, m.kind, m.by, m.text, m.replyTo])).toEqual([
      ['M-0001', 'S-001', 'I-002', 'said', 'P-001', '予約の連絡に電話を残しますか。', null],
      ['M-0002', 'S-001', 'I-002', 'said', 'P-002', '電話での連絡は残してください。', null],
      ['M-0003', null, 'I-002', 'ask', 'P-001', '電話の件数の根拠は？', null],
      ['M-0004', null, 'I-002', 'note', null, '根拠は資料にありません。', 'M-0003'],
      ['M-0005', null, 'I-002', 'note', null, '発注元の返事を取り込みました。', null],
    ]);
    // 取り込み（intake:）の根拠は資料ではないので持ち込まない
    expect(s.messages['M-0002']).toMatchObject({ key: 'A-0001', evidence: null });
    expect(s.inbox).toEqual([]);
    expect(s.seq).toEqual({
      person: 3,
      issue: 3,
      thread: 2,
      message: 5,
      decision: 1,
      material: 0,
      requirement: 1,
      round: 4,
    });
    expect(s.cursor).toEqual({ aiSeenRound: 2 });
  });

  test('論点の無い決まりは「その他の決まり」の論点に。番号は確定した順。結論の案でない draft・隠した確認事項は捨てる', () => {
    const raw = fixture('state-v9.json');
    const facts = raw.facts as Record<string, Record<string, unknown>>;
    const base = facts['D-0001'];
    facts['D-0002'] = {
      ...base,
      id: 'D-0002',
      text: '利用者の登録は窓口で行う。',
      kind: '進める前提',
      agreedWith: '社内',
      issue: null,
      decidedAt: '2026-12-01T00:00:00.000Z',
    };
    facts['D-0003'] = { ...base, id: 'D-0003', text: '結論の行の案', status: 'draft', decidedAt: null };
    facts['D-0004'] = { ...base, id: 'D-0004', text: '置き換える決まり', supersedes: ['D-0001'], status: 'proposed' };
    const items = raw.items as Record<string, Record<string, unknown>>;
    const k2 = items['K-0002'];
    if (k2) k2.hidden = true;
    const s = upgraded(raw);
    expect(s.issues['I-004']).toMatchObject({ title: 'その他の決まり（0.1 から）', chapter: null, status: 'open' });
    expect(s.decisions['D-0002']).toMatchObject({ issue: 'I-004', kind: '前提', number: 1, agreed: ['P-004'] });
    expect(s.people['P-004']).toMatchObject({ name: '社内', side: 'us' });
    expect(s.decisions['D-0001']?.number).toBe(2);
    expect(s.decisions['D-0003']).toBeUndefined();
    expect(s.decisions['D-0004']).toMatchObject({ status: 'proposed', number: null, replaces: ['D-0001'] });
    expect(Object.keys(s.threads)).toEqual(['S-001']);
    expect(s.seq).toMatchObject({ issue: 4, decision: 4, requirement: 2 });
  });

  test('開いた論点の関連は引き継ぐ（食い違いは関連に。閉じた論点・無い論点・自分自身への関連は捨てる。空の理由は埋める）', () => {
    const raw = fixture('state-v9.json');
    const old = raw.issues as Record<string, Record<string, unknown>>;
    const i1 = old['I-001'];
    const i2 = old['I-002'];
    if (!i1 || !i2) throw new Error('fixture に論点がありません');
    // 閉じた論点から出る関連も持ち込まない
    old['I-004'] = {
      ...i1,
      id: 'I-004',
      title: 'まとめた論点',
      status: 'closed',
      mergedInto: 'I-001',
      links: [{ to: 'I-002', type: 'relates', note: '閉じた論点から' }],
    };
    i1.links = [
      { to: 'I-003', type: 'conflicts', note: '延滞の扱いと食い違う' },
      { to: 'I-003', type: 'relates', note: '重なる' },
      { to: 'I-002', type: 'supersedes', note: '' },
      { to: 'I-004', type: 'relates', note: '閉じた' },
      { to: 'I-009', type: 'relates', note: '無い' },
      { to: 'I-001', type: 'relates', note: '自分' },
    ];
    i2.links = [{ to: 'I-001', type: 'relates', note: '上限と連絡' }];
    const s = upgraded(raw);
    expect(s.issues['I-001']?.links).toEqual([
      { to: 'I-002', type: 'supersedes', note: '0.1 から引き継いだ関連', at: '2026-12-11T15:24:30.623Z' },
      { to: 'I-003', type: 'relates', note: '延滞の扱いと食い違う', at: '2026-12-11T15:24:30.623Z' },
    ]);
    expect(s.issues['I-002']?.links.map((l) => [l.to, l.type, l.note])).toEqual([['I-001', 'relates', '上限と連絡']]);
    expect(s.issues['I-003']?.links).toEqual([]);
    expect(s.issues['I-004']).toMatchObject({ status: 'closed', mergedInto: 'I-001', links: [] });
  });

  test('論点のメモは、移した先の論点のメモ（あなたの覚え書き・スレッドの外）に、書いた順で引き継ぐ', () => {
    const raw = fixture('state-v9.json');
    const old = raw.issues as Record<string, Record<string, unknown>>;
    const i1 = old['I-001'];
    const i2 = old['I-002'];
    if (!i1 || !i2) throw new Error('fixture に論点がありません');
    old['I-004'] = { ...i1, id: 'I-004', title: 'まとめた論点', status: 'closed', mergedInto: 'I-002', links: [] };
    i1.memos = [{ id: 'M-0002', at: '2026-12-03T00:00:00.000Z', text: '上限は条例を確かめる' }];
    i2.memos = [{ id: 'M-0001', at: '2026-12-02T00:00:00.000Z', text: '電話の件数は窓口に聞く' }];
    (old['I-004'] as Record<string, unknown>).memos = [
      { id: 'M-0003', at: '2026-12-04T00:00:00.000Z', text: 'まとめる前のメモ' },
      { id: 'M-0004', at: '2026-12-05T00:00:00.000Z', text: '   ' },
    ];
    const s = upgraded(raw);
    const memos = Object.values(s.messages).filter((m) => m.kind === 'memo');
    expect(memos.map((m) => [m.id, m.thread, m.issue, m.by, m.author, m.at, m.text])).toEqual([
      ['M-0006', null, 'I-002', 'P-001', 'human', '2026-12-02T00:00:00.000Z', '電話の件数は窓口に聞く'],
      ['M-0007', null, 'I-001', 'P-001', 'human', '2026-12-03T00:00:00.000Z', '上限は条例を確かめる'],
      ['M-0008', null, 'I-002', 'P-001', 'human', '2026-12-04T00:00:00.000Z', 'まとめる前のメモ'],
    ]);
    expect(s.seq.message).toBe(8);
  });

  test('0.1 の往復の記録（今は無い op）も読める', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/rounds/000002.json', JSON.stringify(fixture('round-v9.json')));
    const r = readRounds(root, 0);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value).toHaveLength(1);
    expect(r.value[0]?.ops.map((op) => op.op)).toEqual([
      'approve_draft',
      'mark_sent_item',
      'approve_conclusion',
      'ask_ai',
    ]);
    expect(r.value[0]?.changes).toHaveLength(4);
  });
});

describe('0.2.0（版 10）からの移行', () => {
  test('論点に関連（空）を足す。ほかは変えない', () => {
    const raw = fixture('state-v10.json');
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    const oldIssues = raw.issues as Record<string, Record<string, unknown>>;
    expect(Object.keys(s.issues)).toEqual(Object.keys(oldIssues));
    expect(Object.values(s.issues).every((i) => i.links.length === 0)).toBe(true);
    expect(s.issues['I-001']).toEqual({ ...oldIssues['I-001'], links: [], deleted: null });
    expect(asV16(s).threads).toEqual(raw.threads);
    expect(s.decisions).toEqual(raw.decisions);
  });

  test('state.json の版 10 を読み、参照がそろう', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v10.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

/** 版 18 で足した欄（AI との会話のクリアの区切り）を外す */
function asV17(s: State) {
  const { aiCleared: _c, ...rest } = s;
  return rest;
}

/**
 * 版 17 の削除の印を、版 16 の形（論点・スレッドは印なし、メッセージ・資料は hidden と reason）に戻す（版 18 の欄も外す）。
 * 前の版の fixtures と、版 17・18 で変えた欄のほかが同じかを確かめるため
 */
function asV16(s: State) {
  const back = <T extends { deleted: { reason: string | null } | null }>(r: T) => {
    const { deleted, ...rest } = r;
    return { ...rest, hidden: deleted !== null, reason: deleted?.reason ?? null };
  };
  const strip = <T extends { deleted: unknown }>(r: T) => {
    const { deleted: _d, ...rest } = r;
    return rest;
  };
  const map = <T, U>(table: Record<string, T>, f: (v: T) => U) =>
    Object.fromEntries(Object.entries(table).map(([id, v]) => [id, f(v)] as const));
  return {
    ...asV17(s),
    issues: map(s.issues, strip),
    threads: map(s.threads, strip),
    messages: map(s.messages, back),
    materials: map(s.materials, back),
  };
}

/** 版 16 で足した欄（メッセージの問いの対象・もとの下書き）と、版 17 の削除の印を外す */
function withoutAboutDraft(s: State) {
  const v16 = asV16(s);
  return {
    ...v16,
    messages: Object.fromEntries(
      Object.entries(v16.messages).map(([id, { about: _a, draft: _d, ...m }]) => [id, m] as const),
    ),
  };
}

/** 版 13 で足した欄（資料の採番・一覧・メッセージの資料）と、版 16・17 で足した欄を外す */
function withoutMaterials(s: State): Record<string, unknown> {
  const { materials: _materials, seq, messages, ...rest } = asV16(s);
  const { material: _seq, ...oldSeq } = seq;
  return {
    ...rest,
    seq: oldSeq,
    messages: Object.fromEntries(
      Object.entries(messages).map(([id, { material: _m, about: _a, draft: _d, ...m }]) => [id, m] as const),
    ),
  };
}

describe('0.2.1（版 11）からの移行', () => {
  test('形は変えずに版だけを上げ（版 13 の資料のほか）、参照がそろう', () => {
    const raw = fixture('state-v11.json');
    expect(raw.version).toBe(11);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    expect({ ...withoutMaterials(s), version: raw.version }).toEqual(raw);
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(raw));
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('0.2.2（版 12）からの移行', () => {
  test('資料の採番 0・一覧は空・メッセージの資料は null を足す。ほかは変えない', () => {
    const raw = fixture('state-v12.json');
    expect(raw.version).toBe(12);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    expect(s.seq.material).toBe(0);
    expect(s.materials).toEqual({});
    expect(Object.values(s.messages).every((m) => m.material === null)).toBe(true);
    expect({ ...withoutMaterials(s), version: raw.version }).toEqual(raw);
  });

  test('state.json の版 12 を読み、参照がそろう', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v12.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('0.2.4（版 13）からの移行', () => {
  test('資料は写し・もとにしたものは空・添付は無い。ほかは変えない', () => {
    const raw = fixture('state-v13.json');
    expect(raw.version).toBe(13);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    const list = Object.values(s.materials);
    expect(list.length).toBeGreaterThan(0);
    for (const m of list) {
      expect(m.kind).toBe('copy');
      expect(m.basis).toEqual({ messages: [], decisions: [], materials: [] });
      expect(m.attached).toEqual([]);
    }
    const strip = Object.fromEntries(
      Object.entries(asV16(s).materials).map(([id, { kind: _k, basis: _b, attached: _a, ...m }]) => [id, m] as const),
    );
    expect({ ...withoutAboutDraft(s), materials: strip, version: raw.version }).toEqual(raw);
  });

  test('state.json の版 13 を読み、参照がそろう（資料のファイルは無い）', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v13.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('版 14 からの移行', () => {
  test('受信箱はそのまま（手元の op なので by は無い）。ほかも変えない', () => {
    const raw = fixture('state-v14.json');
    expect(raw.version).toBe(14);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    expect(s.inbox.length).toBeGreaterThan(0);
    expect(s.inbox.every((e) => e.by === undefined)).toBe(true);
    expect({ ...withoutAboutDraft(s), version: raw.version }).toEqual(raw);
  });

  test('state.json の版 14 を読み、参照がそろう', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v14.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('版 15 からの移行', () => {
  test('メッセージの問いの対象・もとの下書きは null。受信箱の op は既定で埋まり、ホストのだれも残る。ほかは変えない', () => {
    const raw = fixture('state-v15.json');
    expect(raw.version).toBe(15);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    expect(Object.values(s.messages).every((m) => m.about === null && m.draft === null)).toBe(true);
    const hosted = s.inbox.find((e) => e.by !== undefined);
    expect(hosted).toMatchObject({ by: 'suzuki@example.jp', op: { op: 'say', thread: 'S-011', draft: null } });
    const { inbox: _inbox, ...rest } = withoutAboutDraft(s);
    const { inbox: _rawInbox, ...rawRest } = raw;
    expect({ ...rest, version: raw.version }).toEqual(rawRest);
  });

  test('state.json の版 15 を読み、参照がそろう', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v15.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('版 16 からの移行（0.2.12。隠す → 削除）', () => {
  test('隠したメッセージ・資料は削除の印に（AI の取り下げは by ai と理由、人の隠すは受信箱の時刻）。論点・スレッドは印なし。受信箱の古い op の名前は今の名前に', () => {
    const raw = fixture('state-v16.json');
    expect(raw.version).toBe(16);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    const rawMessages = raw.messages as Record<string, Record<string, unknown>>;
    const rawInbox = raw.inbox as { at: string; op: Record<string, unknown>; change: string }[];
    const hideAt = (id: string) => rawInbox.find((e) => e.op.op === 'hide_message' && e.op.message === id)?.at;
    // AI が取り下げた注記：by ai・理由・時刻は入った時刻
    expect(s.messages['M-0057']?.deleted).toEqual({
      at: rawMessages['M-0057']?.created,
      by: 'ai',
      reason: '答えが古くなった',
    });
    // 人が隠したメモと、AI が取り込んだ発言を人が隠したもの：by human・時刻は受信箱の隠す op
    expect(s.messages['M-0065']?.deleted).toEqual({ at: hideAt('M-0065'), by: 'human', reason: null });
    expect(s.messages['M-0036']?.deleted).toEqual({ at: hideAt('M-0036'), by: 'human', reason: null });
    // 隠して戻したものは印なし
    expect(s.messages['M-0035']?.deleted).toBeNull();
    expect(s.materials['A-001']?.deleted).toMatchObject({ by: 'ai', reason: '新しい議事録で置き換えた' });
    const hideMaterial = rawInbox.find((e) => e.op.op === 'hide_material')?.at;
    expect(s.materials['A-002']?.deleted).toEqual({ at: hideMaterial, by: 'human', reason: null });
    expect(Object.values(s.issues).every((i) => i.deleted === null)).toBe(true);
    expect(Object.values(s.threads).every((t) => t.deleted === null)).toBe(true);
    expect(s.inbox.map((e) => e.op.op)).toEqual([
      'memo',
      'say',
      'delete_message',
      'delete_material',
      'delete_message',
      'delete_message',
      'restore_message',
    ]);
    // 受信箱の文は、そのときの文のまま
    expect(s.inbox.map((e) => e.change)).toEqual(rawInbox.map((e) => e.change));
    // 版 17 で変えた欄のほかは変えない
    const { inbox: _inbox, ...rest } = asV16(s);
    const { inbox: _rawInbox, ...rawRest } = raw;
    expect({ ...rest, version: raw.version }).toEqual(rawRest);
  });

  test('state.json の版 16 を読み、参照がそろう', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v16.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('版 17 からの移行（0.2.18。AI との会話のクリア）', () => {
  test('クリアの区切りは空（どの会話もクリアしていない）。ほかは変えない', () => {
    const raw = fixture('state-v17.json');
    expect(raw.version).toBe(17);
    const s = upgraded(structuredClone(raw));
    expect(s.version).toBe(STATE_VERSION);
    expect(s.aiCleared).toEqual({});
    expect({ ...asV17(s), version: raw.version }).toEqual(raw);
    // 前の問いと答えは、どれも今の会話のまま
    expect(Object.values(s.messages).filter((m) => m.kind === 'ask').length).toBeGreaterThan(0);
  });

  test('state.json の版 17 を読み、参照がそろう', () => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture('state-v17.json')));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    expect(data.value.state.version).toBe(STATE_VERSION);
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });
});

describe('それより前の版（2〜8）', () => {
  test.each([2, 3, 4, 5, 6, 7, 8])('版 %i の state.json は今の版で読め、参照がそろう', (v) => {
    const root = makeProject({});
    writeFile(root, '.ronten/state.json', JSON.stringify(fixture(`state-v${v}.json`)));
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    const s = data.value.state;
    expect(s.version).toBe(STATE_VERSION);
    expect(s.inbox).toEqual([]);
    expect(s.people['P-001']).toMatchObject({ name: '私', side: 'me' });
    expect(Object.values(s.threads).every((t) => t.key.startsWith('ronten:K-'))).toBe(true);
    // 資料の置き場は作り物のプロジェクトに無いので、根拠の資料の実在のほかはエラーが無いこと
    const check = checkProject(root, NOW);
    if (!check.ok) expect(check.errors.filter((e) => !e.includes('の根拠の資料'))).toEqual([]);
  });

  test('版 1 の state.json は読まず、作り直しを促す', () => {
    const r = upgradeState({ version: 1 }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain('作り直して');
  });
});

describe('今より新しい版', () => {
  test('読まず、ronten を新しくするよう促す（状態を消せとは言わない）', () => {
    const r = upgradeState({ version: STATE_VERSION + 1 }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0]).toContain('この ronten を新しくしてください');
      expect(r.errors[0]).not.toContain('消して');
    }
  });
});
