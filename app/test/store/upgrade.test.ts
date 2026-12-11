// 前の版の状態（0.1 の実物の fixtures）を、今の版（10）で読む。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { STATE_VERSION, type State } from '../../src/shared';
import { checkProject, readProject } from '../../src/store/project';
import { readRounds, upgradeState } from '../../src/store/repository';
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
    expect(s.seq).toEqual({ person: 3, issue: 3, thread: 2, message: 5, decision: 1, requirement: 1, round: 4 });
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
