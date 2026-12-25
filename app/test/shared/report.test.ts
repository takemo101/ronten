import { describe, expect, test } from 'vitest';
import {
  buildDigest,
  buildReport,
  buildView,
  DATA_NOTICE,
  type RoundRecord,
  renderReport,
  requirementsDoc,
  type State,
  showRecord,
} from '../../src/shared';
import { ai, errorsOf, human, LATER, memoryCtx, NOW, noMaterials, seeded, testConfig, unwrap } from './support';

const config = testConfig();

/**
 * 見本の案件：
 * - I-001「予約の連絡手段」（章 予約）：S-001 Slack（山田）。D-0001 メール（R-001）→ D-0004 に置き換え、D-0003 SMS は次期。結論は確定
 * - I-002「貸出の上限」（章 貸出）：S-003 Backlog（山田）。私が聞いて返事待ち
 * - I-003「社内の作業分担」（章なし）：S-002 Slack（佐藤）。D-0002 は社内だけの合意、D-0005 は山田の合意（社内のスレッドで）
 */
function project(): State {
  let s = ai(seeded(), [
    { op: 'add_issue', ref: 'lend', title: '貸出の上限', chapter: '貸出' },
    { op: 'add_issue', ref: 'team', title: '社内の作業分担' },
    {
      op: 'ingest',
      thread: {
        key: 'slack:T/9',
        issue: '@team',
        channel: 'slack',
        label: '#team',
        about: '分担の相談',
        with: ['佐藤'],
      },
      messages: [
        { key: 'a', by: '佐藤', text: '通知の実装は佐藤が担当します。' },
        { key: 'b', by: '佐藤', text: '山田さんから電話で、文面は課で用意すると聞きました。' },
      ],
    },
    {
      op: 'ingest',
      thread: {
        key: 'backlog:LIB-12',
        issue: '@lend',
        channel: 'backlog',
        label: 'LIB-12',
        about: '貸出の上限',
        with: ['山田'],
      },
      messages: [],
    },
    { op: 'propose_decision', thread: 'S-001', message: 'M-0001', text: '予約の連絡はメールで送る', agreed: ['山田'] },
    {
      op: 'propose_decision',
      thread: 'S-002',
      message: 'M-0002',
      text: '通知の実装は佐藤が担当する',
      agreed: ['佐藤'],
    },
    {
      op: 'propose_decision',
      thread: 'S-001',
      message: 'M-0001',
      quote: 'SMS は不要です',
      text: 'SMS の通知は次期に回す',
      kind: '次期',
      agreed: ['山田'],
    },
  ]);
  s = human(s, { op: 'confirm_decision', decision: 'D-0001' }, NOW);
  s = human(s, { op: 'confirm_decision', decision: 'D-0002' }, NOW);
  s = human(s, { op: 'confirm_decision', decision: 'D-0003' }, NOW);
  s = ai(s, [
    {
      op: 'propose_decision',
      thread: 'S-001',
      message: 'M-0001',
      text: '予約の連絡はメールだけで送る',
      agreed: ['山田', '佐藤'],
      replaces: ['D-0001'],
    },
    {
      op: 'propose_decision',
      thread: 'S-002',
      message: 'M-0003',
      quote: '文面は課で用意する',
      text: '連絡の文面は課が用意する',
      kind: '前提',
      agreed: ['山田'],
    },
  ]);
  s = human(s, { op: 'confirm_decision', decision: 'D-0004' }, NOW);
  s = human(s, { op: 'confirm_decision', decision: 'D-0005' }, NOW);
  s = ai(s, [
    {
      op: 'propose_conclusion',
      issue: 'I-001',
      text: '予約の連絡は**メールだけ**で送る。',
      agreed: ['山田'],
      decisions: ['D-0004'],
    },
    { op: 'overview', text: '見本図書館の予約システムを作り直す。' },
  ]);
  s = human(s, { op: 'confirm_conclusion', issue: 'I-001' }, NOW);
  s = human(
    s,
    { op: 'say', thread: 'S-003', by: 'P-001', text: '貸出の上限は何冊にしますか。', at: '2026-04-01' },
    NOW,
  );
  return human(s, { op: 'say', thread: 'S-002', by: 'P-001', text: '担当の件、了解です。週内に着手しますか。' }, NOW);
}

const doc = (audience: 'team' | 'client' | 'ai') =>
  requirementsDoc(buildView(project(), config, { mode: 'static', now: LATER }), audience);

describe('要件定義書（requirementsDoc）', () => {
  test('社内向け：章は名前の順で「その他」が最後。要件は有効で置き換えられていない今回対応・前提だけ', () => {
    const d = doc('team');
    expect(d.title).toBe('見本図書館の予約システム');
    expect(d.overview).toBe('見本図書館の予約システムを作り直す。');
    expect(d.chapters.map((c) => [c.name, c.issues.map((i) => i.issue)])).toEqual([
      ['予約', ['I-001']],
      ['その他', ['I-003']],
    ]);
    const [reserve, other] = d.chapters;
    expect(reserve?.issues[0]).toMatchObject({ conclusion: '予約の連絡は**メールだけ**で送る。' });
    expect(reserve?.issues[0]?.requirements).toEqual([
      {
        decision: 'D-0004',
        label: 'R-004',
        text: '予約の連絡はメールだけで送る',
        kind: '今回対応',
        agreed: ['山田さん（発注元・生涯学習課・課長・決裁者）', '佐藤さん（社内・開発リーダー）'],
        at: '2026-04-01',
        source: 'Slack #lib-dev',
      },
    ]);
    expect(other?.issues[0]?.requirements.map((r) => [r.decision, r.source])).toEqual([
      ['D-0002', 'Slack #team'],
      ['D-0005', 'Slack #team'],
    ]);
    expect(d.later.map((r) => r.decision)).toEqual(['D-0003']);
    expect(d.changes.map((c) => [c.from.decision, c.to.decision])).toEqual([['D-0001', 'D-0004']]);
    expect(d.people.map((p) => p.name)).toEqual(['私', '山田', '佐藤']);
  });

  test('未決事項：確定していない論点と、その返事待ちのスレッド', () => {
    expect(doc('team').open).toEqual([
      {
        issue: 'I-002',
        title: '貸出の上限',
        state: 'none',
        waiting: [
          {
            thread: 'S-003',
            source: 'Backlog LIB-12',
            with: ['山田さん（発注元・生涯学習課・課長・決裁者）'],
            asked: '貸出の上限は何冊にしますか。',
            since: '2026-04-01',
          },
        ],
      },
      {
        issue: 'I-003',
        title: '社内の作業分担',
        state: 'none',
        waiting: [expect.objectContaining({ thread: 'S-002', with: ['佐藤さん（社内・開発リーダー）'] })],
      },
    ]);
  });

  test('客先に出す版：客先の合意の無い決定・社内のスレッドの出どころ・社内の人・社内の返事待ちを出さない', () => {
    const d = doc('client');
    expect(d.people.map((p) => p.name)).toEqual(['私', '山田']);
    const other = d.chapters.find((c) => c.name === 'その他');
    expect(other?.issues[0]?.requirements.map((r) => [r.decision, r.source])).toEqual([['D-0005', null]]);
    expect(d.chapters[0]?.issues[0]?.requirements[0]?.source).toBe('Slack #lib-dev');
    expect(d.open.find((o) => o.issue === 'I-003')?.waiting).toEqual([]);
    expect(d.open.find((o) => o.issue === 'I-002')?.waiting).toHaveLength(1);
  });

  test('客先に出す版：要件の合意に社内の人を出さない（構造と Markdown）', () => {
    const d = doc('client');
    expect(d.chapters[0]?.issues[0]?.requirements[0]?.agreed).toEqual(['山田さん（発注元・生涯学習課・課長・決裁者）']);
    expect(renderReport(d)).not.toContain('佐藤');
    expect(doc('team').chapters[0]?.issues[0]?.requirements[0]?.agreed).toHaveLength(2);
  });

  test('客先に出す版：社内だけの決定を含む論点の結論は出さない（社内向けには出す）', () => {
    let s = ai(project(), [
      { op: 'propose_decision', thread: 'S-001', message: 'M-0001', text: '送信は夜間にまとめる', agreed: ['佐藤'] },
    ]);
    s = human(s, { op: 'confirm_decision', decision: 'D-0006' }, LATER);
    const view = buildView(s, config, { mode: 'static', now: LATER });
    const team = requirementsDoc(view, 'team');
    expect(team.chapters[0]?.issues[0]?.conclusion).toBe('予約の連絡は**メールだけ**で送る。');
    const client = requirementsDoc(view, 'client');
    expect(client.chapters[0]?.issues[0]).toMatchObject({ issue: 'I-001', conclusion: null });
    const md = renderReport(client);
    expect(md).not.toContain('メールだけ**で送る');
    expect(md).not.toContain('送信は夜間にまとめる');
  });

  test('客先に出す版：資料・関連の note・設定の notes を出さない', () => {
    const s = ai(
      project(),
      [
        {
          op: 'add_material',
          title: '社内の見積メモ',
          issues: ['I-001'],
          from: { path: 'docs/見積.md' },
          text: '# 社内の見積メモ\n\n- 原価は秘密\n',
        },
        { op: 'link', issue: 'I-001', to: 'I-002', type: 'relates', note: '社内の事情でつながる' },
      ],
      memoryCtx({ 'docs/見積.md': ['# 社内の見積メモ'] }),
    );
    const md = buildReport(s, { ...config, notes: '社内だけの注意' }, { now: LATER, audience: 'client' });
    for (const secret of ['社内の見積メモ', '原価は秘密', '社内の事情でつながる', '社内だけの注意'])
      expect(md).not.toContain(secret);
  });

  test('見直しの論点は未決事項に review で出る', () => {
    const s = human(project(), { op: 'retire_decision', decision: 'D-0004', reason: null }, LATER);
    const d = requirementsDoc(buildView(s, config, { mode: 'static', now: LATER }), 'team');
    expect(d.open[0]).toMatchObject({ issue: 'I-001', state: 'review' });
  });
});

describe('renderReport・buildReport', () => {
  test('社内向けは ID を出さず、節の順に描く', () => {
    const md = renderReport(doc('team'));
    expect(md.startsWith('# 見本図書館の予約システム 要件定義書（社内向け）\n')).toBe(true);
    const headings = md.split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toEqual([
      '## 1. 概要',
      '## 2. 関係者',
      '## 3. 要件',
      '## 4. 次期・対象外',
      '## 5. 未決事項',
      '## 6. 変更の記録',
    ]);
    expect(md).toContain('### 3.1 予約');
    expect(md).toContain('| R-004 | 予約の連絡はメールだけで送る | 今回対応 |');
    expect(md).toContain('- R-001「予約の連絡はメールで送る」→ R-004「予約の連絡はメールだけで送る」');
    expect(md).not.toMatch(/D-\d{4}|I-\d{3}/u);
  });

  test('AI の版は先頭にデータの注意を置き、ID を添える。客先の版は題が違う', () => {
    const md = buildReport(project(), config, { now: LATER, audience: 'ai' });
    expect(md.startsWith(`> ${DATA_NOTICE}\n`)).toBe(true);
    expect(md).toContain('#### 予約の連絡手段（I-001）');
    expect(md).toContain('| R-004（D-0004） |');
    expect(renderReport(doc('client'))).toContain('要件定義書（客先提出版）');
  });
});

describe('showRecord', () => {
  test('スレッドは全メッセージを M-ID・発言者・日時・本文で、決定も', () => {
    const md = unwrap(showRecord(project(), config, 'S-001', LATER, noMaterials));
    expect(md.startsWith(`> ${DATA_NOTICE}`)).toBe(true);
    expect(md).toContain('# スレッド S-001「予約の連絡はメールか」');
    expect(md).toContain('- M-0001 発言・山田さん（発注元・生涯学習課・課長・決裁者）・2026-03-30T10:00');
    expect(md).toContain('- D-0001 R-001（置き換え済み・今回対応）：予約の連絡はメールで送る');
  });

  test('論点・人・決定も出せる。知らない ID はエラー', () => {
    const s = project();
    expect(unwrap(showRecord(s, config, 'I-001', LATER, noMaterials))).toContain('- 状態：確定');
    expect(unwrap(showRecord(s, config, 'P-002', LATER, noMaterials))).toContain('- D-0004 R-004（確定・今回対応）');
    expect(unwrap(showRecord(s, config, 'D-0004', LATER, noMaterials))).toContain('- 置き換えた決定：D-0001');
    expect(errorsOf(showRecord(s, config, 'D-0099', LATER, noMaterials))).toEqual(['D-0099 はありません']);
    expect(errorsOf(showRecord(s, config, 'K-0001', LATER, noMaterials))[0]).toContain('ID ではありません');
  });
});

describe('digest', () => {
  test('各節：人の往復・答えていない問い・AI の番・確認待ち・論点・名簿・資料・報告', () => {
    let s = ai(project(), [
      {
        op: 'ingest',
        thread: { key: 'mail:1', channel: 'mail', label: '4/1 のメール', about: '返却の期限' },
        messages: [{ key: 'm1', by: '中村', text: '返却は 2 週間でお願いします。' }],
      },
      { op: 'propose_decision', thread: 'S-003', text: '貸出の上限は 10 冊', agreed: ['山田'] },
    ]);
    s = human(s, { op: 'reject_decision', decision: 'D-0006', reason: 'まだ回答が無い' });
    s = human(s, { op: 'ask_ai', thread: null, issue: 'I-002', text: '上限の相場は？' });
    const rounds: RoundRecord[] = [
      {
        n: 9,
        by: 'human',
        at: LATER,
        ops: [],
        message: '確認しました',
        changes: ['D-0006「貸出の上限は 10 冊」を「決定ではない」とした'],
      },
    ];
    const md = buildDigest(s, testConfig({ notes: '客先には敬語で書く' }), {
      now: LATER,
      rounds,
      materials: noMaterials,
    });
    expect(md.startsWith('# ronten の要約（digest）\n\n> ')).toBe(true);
    expect(md).toContain(DATA_NOTICE);
    expect(md).toContain('客先には敬語で書く');
    expect(md).toContain('- 往復 9（2026-04-02T09:00:00.000Z）：一言「確認しました」\n  - D-0006');
    expect(md).toMatch(/- M-\d{4}（I-002「貸出の上限」）：上限の相場は？/u);
    expect(md).toContain('- S-004「返却の期限」（メール 4/1 のメール・1 件）');
    expect(md).toContain('- 「中村」1 件（S-004）');
    expect(md).toContain('- I-003「社内の作業分担」：有効な決定 2 件・結論がまだ');
    expect(md).toContain('- D-0006（I-002「貸出の上限」）「貸出の上限は 10 冊」：理由「まだ回答が無い」');
    expect(md).toContain('- 結論の案 0 件・決定の案 0 件・だれか分からない発言者 1 人');
    expect(md).toContain('### I-001「予約の連絡手段」（章：予約）');
    expect(md).toContain(
      '- S-003「貸出の上限」（Backlog LIB-12・P-002 山田さん（発注元・生涯学習課・課長・決裁者））：返事待ち',
    );
    expect(md).toContain('- P-002 山田（客先・発注元・生涯学習課・課長・決裁者・別名：yamada）');
    expect(md).toContain('- きょうの報告：まだ（brief で書く）');
    const order = ['## 1.', '## 2.', '## 3.', '## 4.', '## 5.', '## 6.', '## 7.', '## 8.', '## 9.'].map((h) =>
      md.indexOf(h),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i > 0)).toBe(true);
  });

  test('資料の未読・変更を並べる', () => {
    const s = seeded();
    s.sources['docs/要件.xlsx'] = {
      hash: 'h1',
      kind: 'xlsx',
      role: 'material',
      size: 10,
      status: 'unread',
      readHash: null,
      firstSeen: NOW,
    };
    expect(buildDigest(s, config, { now: LATER, materials: noMaterials })).toContain(
      '- 全 1 件・未読 1・変更 0・無い 0\n  - docs/要件.xlsx（未読）',
    );
  });

  test('確定日・返事待ちの日付は、案件のタイムゾーンの日（日本の朝 9 時前でも前の日にしない）', () => {
    const early = '2026-04-01T23:30:00.000Z'; // 日本の 4/2 8:30
    let s = ai(seeded(), [
      {
        op: 'propose_decision',
        thread: 'S-001',
        message: 'M-0001',
        text: '予約の連絡はメールで送る',
        agreed: ['山田'],
      },
    ]);
    s = human(s, { op: 'confirm_decision', decision: 'D-0001' }, early);
    s = human(s, { op: 'say', thread: 'S-001', by: 'P-001', at: early, text: '文面はいかがですか。' }, early);
    const d = requirementsDoc(buildView(s, config, { mode: 'static', now: LATER }), 'team');
    expect(d.chapters[0]?.issues[0]?.requirements[0]?.at).toBe('2026-04-02');
    expect(d.open[0]?.waiting[0]?.since).toBe('2026-04-02');
  });
});
