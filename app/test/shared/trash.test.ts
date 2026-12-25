// 削除（ゴミ箱）と戻す・人と AI の CRUD：論点・スレッド・メッセージ・資料の削除と戻す、論点の削除でスレッドが未分類へ、
// 削除したものを指す op のエラー、一覧・検索・まとめ・digest から外れること、人のスレッド・発言・資料の足す／直す。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import {
  buildDigest,
  buildReport,
  buildView,
  checkState,
  FIND_LIMIT,
  findRecords,
  inboxIssues,
  type State,
} from '../../src/shared';
import {
  ai,
  errorsOf,
  human,
  LATER,
  memoryCtx,
  memoryMaterials,
  NOW,
  noMaterials,
  seeded,
  testConfig,
  tryAi,
  tryHuman,
  unwrap,
} from './support';

const config = testConfig();
const view = (s: State) => buildView(s, config, { mode: 'static', now: LATER, materials: noMaterials });
const found = (s: State, query: string, deleted = false) =>
  unwrap(
    findRecords(s, query, { materials: noMaterials, timezone: 'Asia/Tokyo', limit: FIND_LIMIT, deleted }),
  ).hits.map((h) => h.id);

/** 見本に：論点 I-001 のスレッド S-001（山田の発言 M-0001）、同じ論点の S-002（佐藤の発言 M-0002）、論点のメモ M-0003、確定した決定 D-0001 */
function project(): State {
  let s = ai(seeded(), [
    {
      op: 'ingest',
      thread: { key: 'mail:1', issue: 'I-001', channel: 'mail', label: '4/1 のメール', about: 'SMS の費用' },
      messages: [{ key: 'm1', by: '佐藤', text: 'SMS は 1 通 3 円かかります。' }],
    },
    {
      op: 'propose_decision',
      thread: 'S-001',
      message: 'M-0001',
      quote: '予約の連絡はメールで送ってください。',
      text: '予約の連絡はメールで送る',
      agreed: ['山田'],
    },
  ]);
  s = human(s, { op: 'memo', thread: null, issue: 'I-001', text: '費用は課長に聞く' });
  return human(s, { op: 'confirm_decision', decision: 'D-0001' });
}

describe('論点の削除と戻す', () => {
  test('中のスレッドは未分類へ（印に記録）。論点・スレッドの外のメモ・決定は一覧・まとめ・digest から外れ、戻すと論点へ戻る', () => {
    const s = project();
    const r = unwrap(tryHuman(s, { op: 'delete_issue', issue: 'I-001', reason: '別の論点にした' }, LATER));
    const d = r.state;
    expect(r.changes).toEqual([
      'I-001「予約の連絡手段」を削除した（中のスレッド 2 件は未分類に戻した）（理由：別の論点にした）',
    ]);
    expect(d.issues['I-001']?.deleted).toEqual({
      at: LATER,
      by: 'human',
      reason: '別の論点にした',
      threads: ['S-001', 'S-002'],
    });
    expect([d.threads['S-001']?.issue, d.threads['S-002']?.issue]).toEqual([null, null]);
    // 削除した論点は、受信箱の触った論点にも出さない
    expect(inboxIssues(d)).toEqual([]);
    const v = view(d);
    expect(v.issues).toEqual([]);
    expect(v.threads.map((t) => [t.id, t.issue])).toEqual([
      ['S-001', null],
      ['S-002', null],
    ]);
    expect(v.asks).toEqual([]);
    expect(v.decisions).toEqual([]);
    expect(v.todo).toEqual([]);
    expect(v.trash).toEqual([
      {
        kind: 'issue',
        id: 'I-001',
        title: '予約の連絡手段',
        deleted: { at: LATER, by: 'human', reason: '別の論点にした' },
        issue: null,
        thread: null,
        threads: 2,
      },
    ]);
    expect(buildReport(d, config, { now: LATER, audience: 'team' })).not.toContain('予約の連絡はメールで送る');
    expect(buildDigest(d, config, { now: LATER, materials: noMaterials })).not.toContain('### I-001');
    expect(found(d, '課長')).toEqual([]);
    expect(found(d, '課長', true)).toEqual(['M-0003']);
    expect(checkState(d, { materials: noMaterials }).ok).toBe(true);

    // 戻す前に S-002 を人が別の論点へ動かした：戻すのは、まだ未分類の S-001 だけ
    const moved = human(
      human(d, { op: 'add_issue', title: '費用', chapter: null }, LATER),
      { op: 'move_thread', thread: 'S-002', issue: 'I-002' },
      LATER,
    );
    const back = unwrap(tryHuman(moved, { op: 'restore_issue', issue: 'I-001' }, '2026-04-03T09:00:00.000Z'));
    expect(back.changes).toEqual(['I-001「予約の連絡手段」を戻した（未分類のスレッド 1 件を論点へ戻した）']);
    expect(back.state.issues['I-001']?.deleted).toBeNull();
    expect([back.state.threads['S-001']?.issue, back.state.threads['S-002']?.issue]).toEqual(['I-001', 'I-002']);
    expect(view(back.state).issues.map((i) => i.id)).toEqual(['I-001', 'I-002']);
    expect(view(back.state).decisions.map((d) => d.id)).toEqual(['D-0001']);
  });

  test('AI も削除できる（理由は必須・by ai）。削除した論点を指す op はエラー', () => {
    const s = project();
    expect(() => tryAi(s, [{ op: 'delete_issue', issue: 'I-001' }])).toThrow();
    const d = ai(s, [{ op: 'delete_issue', issue: 'I-001', reason: '重複' }], memoryCtx({}, LATER));
    expect(d.issues['I-001']?.deleted).toMatchObject({ by: 'ai', reason: '重複' });
    const gone = '論点 I-001 は削除されています（戻すなら restore_issue）';
    expect(errorsOf(tryHuman(d, { op: 'move_thread', thread: 'S-001', issue: 'I-001' }))[0]).toBe(gone);
    expect(errorsOf(tryAi(d, [{ op: 'note', issue: 'I-001', text: 'x' }]))[0]).toContain(gone);
    expect(errorsOf(tryHuman(d, { op: 'delete_issue', issue: 'I-001' }))[0]).toBe(gone);
    expect(errorsOf(tryHuman(d, { op: 'confirm_conclusion', issue: 'I-001' }))[0]).toBe(gone);
    expect(errorsOf(tryHuman(d, { op: 'retire_decision', decision: 'D-0001', reason: null }))[0]).toContain(
      'D-0001 の論点 I-001 ごと',
    );
    // 論点の外のメモも、論点と一緒に隠れる（戻すのは論点）
    expect(errorsOf(tryHuman(d, { op: 'restore_message', message: 'M-0003' }))[0]).toContain('削除されていません');
    expect(ai(d, [{ op: 'restore_issue', issue: 'I-001' }]).issues['I-001']?.deleted).toBeNull();
  });
});

describe('スレッドの削除と戻す', () => {
  test('中のメッセージも一緒に隠れ（個々の印は付けない）、足す・取り込む op はエラー。戻すと戻る', () => {
    const s = project();
    const d = human(s, { op: 'delete_thread', thread: 'S-002' }, LATER);
    expect(d.threads['S-002']?.deleted).toEqual({ at: LATER, by: 'human', reason: null });
    expect(d.messages['M-0002']?.deleted).toBeNull();
    expect(view(d).threads.map((t) => t.id)).toEqual(['S-001']);
    expect(view(d).trash.map((t) => [t.kind, t.id])).toEqual([['thread', 'S-002']]);
    expect(found(d, '3 円')).toEqual([]);
    expect(errorsOf(tryHuman(d, { op: 'say', thread: 'S-002', by: 'P-003', text: 'x' }))[0]).toBe(
      'スレッド S-002 は削除されています（戻すなら restore_thread）',
    );
    expect(errorsOf(tryHuman(d, { op: 'delete_message', message: 'M-0002' }))[0]).toContain(
      'M-0002 のスレッド S-002 ごと',
    );
    const ingest = {
      op: 'ingest',
      thread: { key: 'mail:1', channel: 'mail', label: '4/1 のメール', about: 'SMS の費用' },
      messages: [{ key: 'm2', by: '佐藤', text: '続きです。' }],
    };
    expect(errorsOf(tryAi(d, [ingest]))[0]).toContain('スレッド S-002 は削除されています');
    const back = human(d, { op: 'restore_thread', thread: 'S-002' }, LATER);
    expect(view(back).threads.map((t) => [t.id, t.messages.length])).toEqual([
      ['S-001', 1],
      ['S-002', 1],
    ]);
    expect(tryAi(back, [ingest]).ok).toBe(true);
  });

  test('メッセージを削除したあとスレッドを削除し、戻すと、メッセージは削除のまま（ゴミ箱に戻る）', () => {
    let s = human(project(), { op: 'delete_message', message: 'M-0002' }, LATER);
    s = human(s, { op: 'delete_thread', thread: 'S-002' }, LATER);
    // スレッドの中のメッセージは、ゴミ箱に出さない（戻せるのはスレッド）
    expect(view(s).trash.map((t) => t.id)).toEqual(['S-002']);
    expect(errorsOf(tryHuman(s, { op: 'restore_message', message: 'M-0002' }))[0]).toContain(
      '先に restore_thread S-002 で戻す',
    );
    s = human(s, { op: 'restore_thread', thread: 'S-002' }, LATER);
    expect(view(s).trash.map((t) => t.id)).toEqual(['M-0002']);
  });
});

describe('メッセージの削除', () => {
  test('AI は人の発言も理由つきで削除できる（ゴミ箱で人に見える）。削除した発言は根拠・添付・問いの対象にできない', () => {
    const s = project();
    const r = unwrap(tryAi(s, [{ op: 'delete_message', message: 'M-0002', reason: '誤って取り込んだ' }]));
    expect(r.changes).toEqual([
      'S-002「SMS の費用」の M-0002（佐藤「SMS は 1 通 3 円かかります。」）を削除した（理由：誤って取り込んだ）',
    ]);
    const d = r.state;
    expect(view(d).trash).toMatchObject([
      { kind: 'message', id: 'M-0002', title: 'SMS は 1 通 3 円かかります。', issue: 'I-001', thread: 'S-002' },
    ]);
    expect(view(d).trash[0]?.deleted.by).toBe('ai');
    expect(
      errorsOf(
        tryHuman(d, {
          op: 'add_decision',
          issue: 'I-001',
          thread: 'S-002',
          message: 'M-0002',
          text: 'x',
          kind: '今回対応',
          agreed: ['P-003'],
        }),
      )[0],
    ).toContain('メッセージ M-0002 は削除されています');
  });
});

describe('人の CRUD', () => {
  test('add_thread：key は manual:<ID>、未分類にも足せる。update_thread で題・相手・経路・URL を直す', () => {
    const s = project();
    const r = unwrap(
      tryHuman(s, {
        op: 'add_thread',
        issue: null,
        channel: 'meeting',
        label: '4/10 の定例',
        about: '予約の通知の文面',
        with: ['P-002', 'P-002'],
      }),
    );
    expect(r.state.threads['S-003']).toMatchObject({
      key: 'manual:S-003',
      issue: null,
      channel: 'meeting',
      with: ['P-002'],
      url: null,
      deleted: null,
    });
    expect(r.changes).toEqual(['スレッド S-003「予約の通知の文面」を足した（未分類）']);
    const u = unwrap(
      tryHuman(r.state, {
        op: 'update_thread',
        thread: 'S-003',
        about: '通知の文面',
        channel: 'mail',
        url: 'https://example.com/m/1',
      }),
    );
    expect(u.state.threads['S-003']).toMatchObject({
      about: '通知の文面',
      channel: 'mail',
      url: 'https://example.com/m/1',
    });
    expect(u.changes).toEqual(['S-003「通知の文面」を直した']);
    expect(errorsOf(tryHuman(r.state, { op: 'update_thread', thread: 'S-003' }))[0]).toContain('直すもの');
    expect(
      errorsOf(
        tryHuman(s, { op: 'add_thread', issue: 'I-001', channel: 'mail', label: 'x', about: 'y', with: ['P-009'] }),
      )[0],
    ).toContain('P-009');
  });

  test('edit_message：人が足した発言は文と日時を直せる。取り込んだ発言は直せない。決定の引用が消える直しはエラー', () => {
    let s = human(project(), { op: 'say', thread: 'S-001', by: 'P-003', text: '承知しました。メールで送ります。' });
    s = ai(s, [
      {
        op: 'propose_decision',
        thread: 'S-001',
        message: 'M-0004',
        quote: 'メールで送ります。',
        text: '連絡はメール',
        agreed: ['佐藤'],
      },
    ]);
    const r = unwrap(
      tryHuman(s, {
        op: 'edit_message',
        message: 'M-0004',
        text: '承知しました。予約の連絡はメールで送ります。',
        at: '2026-04-01',
      }),
    );
    expect(r.state.messages['M-0004']).toMatchObject({
      text: '承知しました。予約の連絡はメールで送ります。',
      at: '2026-04-01',
    });
    expect(r.changes).toEqual([
      'S-001「予約の連絡はメールか」の P-003「佐藤」の発言を直した「承知しました。予約の連絡はメールで送ります。」',
    ]);
    expect(errorsOf(tryHuman(s, { op: 'edit_message', message: 'M-0004', text: '電話にします。' }))[0]).toContain(
      'D-0002 の根拠です',
    );
    expect(errorsOf(tryHuman(s, { op: 'edit_message', message: 'M-0001', text: '書き換え' }))[0]).toContain(
      '人が入れた発言・メモではありません',
    );
    expect(errorsOf(tryHuman(s, { op: 'edit_message', message: 'M-0003', text: 'x', at: '2026-04-01' }))[0]).toContain(
      '日時を直せるのは発言だけ',
    );
  });
});

describe('資料の削除と点検・digest', () => {
  test('削除した資料は一覧・digest・find から外れ、ゴミ箱に出る（--deleted で探せる）', () => {
    const s = ai(project(), [
      { op: 'add_material', title: '見積の条件', issues: ['I-001'], from: { note: '山田さんから' }, text: '# 見積\n' },
    ]);
    const files = memoryMaterials(new Map([['A-001', '# 見積\n']]));
    const d = human(s, { op: 'delete_material', material: 'A-001' }, LATER);
    const md = buildDigest(d, config, { now: LATER, materials: files });
    expect(md).not.toContain('A-001「見積の条件」（');
    expect(md).toContain('- 削除した資料 1 件（find --deleted で探せる）');
    expect(
      unwrap(findRecords(d, '見積', { materials: files, timezone: 'Asia/Tokyo', limit: FIND_LIMIT, deleted: false }))
        .hits,
    ).toEqual([]);
    expect(
      unwrap(
        findRecords(d, '見積', { materials: files, timezone: 'Asia/Tokyo', limit: FIND_LIMIT, deleted: true }),
      ).hits.map((h) => [h.id, h.deleted]),
    ).toEqual([['A-001', true]]);
    expect(view(d).trash.map((t) => [t.kind, t.id, t.deleted.at])).toEqual([['material', 'A-001', LATER]]);
    expect(NOW < LATER).toBe(true);
  });
});
