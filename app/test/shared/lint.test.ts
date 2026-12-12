// 点検（機械で分かるもの）：古いかもしれないまとめた資料・元の資料が変わった写し・論点の無い資料・根拠の発言が隠された決定。
// どれも状態から導き、直せば消えることを確かめる。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import { buildDigest, buildView, type State } from '../../src/shared';
import { ai, human, LATER, memoryCtx, memoryMaterials, NOW, seeded, testConfig } from './support';

const config = testConfig();
const T3 = '2026-04-03T09:00:00.000Z';
const T4 = '2026-04-04T09:00:00.000Z';
const DOCS = { 'docs/見積の条件.md': ['# 見積の条件', '予約の通知はメールだけ。'] };
const BODY = '# 本文\n';

const lintOf = (s: State, now = T4) => buildView(s, config, { mode: 'static', now }).lint;

const propose = (extra: Record<string, unknown> = {}) => ({
  op: 'propose_decision',
  thread: 'S-001',
  message: 'M-0001',
  quote: '予約の連絡はメールで送ってください',
  text: '予約の連絡はメールで送る',
  agreed: ['山田'],
  ...extra,
});

/** 見本に、確定した決定 D-0001（NOW）と、それをもとにしたまとめた資料 A-001（LATER） */
function withSummary(): State {
  let s = ai(seeded(), [propose()]);
  s = human(s, { op: 'confirm_decision', decision: 'D-0001' }, NOW);
  return ai(
    s,
    [
      {
        op: 'add_material',
        kind: 'summary',
        title: '連絡手段の整理',
        issues: ['I-001'],
        from: { note: '佐藤さんに頼まれて AI がまとめた' },
        basis: { messages: ['M-0001'], decisions: ['D-0001'] },
        text: BODY,
      },
    ],
    memoryCtx({}, LATER),
  );
}

/** 山田の 2 つ目の発言（M-0002）と、それを根拠に D-0001 を置き換える決定の案 D-0002 */
function replaceDecision(s: State): State {
  return ai(
    s,
    [
      {
        op: 'ingest',
        thread: { key: 'slack:C01/1', channel: 'slack', label: '#lib-dev', about: '予約の連絡はメールか' },
        messages: [{ key: 'ts2', by: 'yamada', text: 'やはり SMS でもお願いします。' }],
      },
      propose({
        message: 'M-0002',
        quote: 'SMS でもお願いします',
        text: '予約の連絡はメールと SMS で送る',
        replaces: ['D-0001'],
      }),
    ],
    memoryCtx({}, T3),
  );
}

describe('点検：古いかもしれないまとめた資料', () => {
  test('もとにしたものが今のままなら出ない', () => {
    expect(lintOf(withSummary())).toEqual([]);
  });

  test('もとにした決定が置き換えられ、論点にこの資料のあとで確定した決定がある。もとにしたものを直すと消える', () => {
    let s = replaceDecision(withSummary());
    s = human(s, { op: 'confirm_decision', decision: 'D-0002' }, T3);
    expect(lintOf(s)).toEqual([
      {
        kind: 'stale-summary',
        target: 'A-001',
        reasons: [
          'もとにした決定 D-0001 が D-0002 に置き換えられた',
          '論点 I-001 で、この資料のあとに決定 D-0002 が確定した',
        ],
      },
    ]);
    s = ai(
      s,
      [
        {
          op: 'update_material',
          material: 'A-001',
          basis: { messages: ['M-0002'], decisions: ['D-0002'] },
          text: BODY,
        },
      ],
      memoryCtx({}, T4),
    );
    expect(lintOf(s)).toEqual([]);
  });

  test('もとにした決定の取り消し・もとにした資料の直し', () => {
    let s = ai(
      withSummary(),
      [
        {
          op: 'add_material',
          ref: 'est',
          title: '見積の条件',
          issues: ['I-001'],
          from: { path: 'docs/見積の条件.md' },
          text: BODY,
        },
        { op: 'update_material', material: 'A-001', basis: { decisions: ['D-0001'], materials: ['@est'] } },
      ],
      memoryCtx(DOCS, LATER),
    );
    expect(lintOf(s)).toEqual([]);
    s = human(s, { op: 'retire_decision', decision: 'D-0001', reason: null }, T3);
    s = ai(s, [{ op: 'update_material', material: 'A-002', title: '見積の条件（改）' }], memoryCtx(DOCS, T3));
    expect(lintOf(s).map((l) => [l.target, l.reasons])).toEqual([
      ['A-001', ['もとにした決定 D-0001 が取り消された', 'もとにした資料 A-002 が、この資料のあとに直された']],
    ]);
  });

  test('削除した・人が直したまとめは出さない（人が直したものは AI の番の「人が直した資料」に出る）', () => {
    const s = human(withSummary(), { op: 'retire_decision', decision: 'D-0001', reason: null }, T3);
    expect(lintOf(human(s, { op: 'delete_material', material: 'A-001' }, T3))).toEqual([]);
    expect(lintOf(human(s, { op: 'edit_material', material: 'A-001', text: '# 直した\n' }, T3))).toEqual([]);
  });
});

describe('点検：根拠の発言が削除された決定', () => {
  test('有効な決定の根拠の発言を削除すると出る（もとにしたまとめも）。戻すと消える', () => {
    const deleted = human(withSummary(), { op: 'delete_message', message: 'M-0001' }, T3);
    expect(lintOf(deleted)).toEqual([
      { kind: 'stale-summary', target: 'A-001', reasons: ['もとにした発言 M-0001 が削除された'] },
      { kind: 'deleted-basis', target: 'D-0001', reasons: ['根拠の発言 M-0001 が削除された'] },
    ]);
    expect(lintOf(human(deleted, { op: 'restore_message', message: 'M-0001' }, T4))).toEqual([]);
  });

  test('根拠の発言のスレッドを削除しても出る（決定は残る）', () => {
    const deleted = human(withSummary(), { op: 'delete_thread', thread: 'S-001' }, T3);
    expect(lintOf(deleted).find((l) => l.kind === 'deleted-basis')).toEqual({
      kind: 'deleted-basis',
      target: 'D-0001',
      reasons: ['根拠の発言 M-0001 のスレッド S-001 が削除された'],
    });
  });

  test('AI が「点検：」の note でその決定を挙げたら、人に確かめたとして出さない（ほかの note では消えない）', () => {
    let t = human(ai(seeded(), [propose()]), { op: 'confirm_decision', decision: 'D-0001' }, NOW);
    t = human(t, { op: 'delete_message', message: 'M-0001' }, LATER);
    expect(lintOf(t).map((l) => l.kind)).toEqual(['deleted-basis']);
    expect(lintOf(ai(t, [{ op: 'note', issue: 'I-001', text: 'D-0001 の根拠が削除されています。' }]))).toHaveLength(1);
    t = ai(t, [{ op: 'note', issue: 'I-001', text: '点検：D-0001 の根拠の発言が削除されました。決定を残しますか？' }]);
    expect(lintOf(t)).toEqual([]);
  });
});

describe('点検：元の資料が変わった写し・論点の無い資料', () => {
  function withCopy(issues: string[] = ['I-001']): State {
    const s = ai(
      seeded(),
      [{ op: 'add_material', title: '見積の条件', issues, from: { path: 'docs/見積の条件.md' }, text: BODY }],
      memoryCtx(DOCS),
    );
    s.sources['docs/見積の条件.md'] = {
      hash: 'hash:docs/見積の条件.md',
      kind: 'text',
      role: 'material',
      size: 10,
      status: 'read',
      readHash: 'hash:docs/見積の条件.md',
      firstSeen: NOW,
    };
    return s;
  }
  const withStatus = (s: State, status: 'changed' | 'missing' | 'read'): State => {
    const next = structuredClone(s);
    const entry = next.sources['docs/見積の条件.md'];
    if (entry) entry.status = status;
    return next;
  };

  test('scan で元が変わった・無くなったと分かった写しが出る。読み終えた（read）なら消える', () => {
    const s = withCopy();
    expect(lintOf(s)).toEqual([]);
    expect(lintOf(withStatus(s, 'changed'))).toEqual([
      { kind: 'changed-copy', target: 'A-001', reasons: ['元の資料 `docs/見積の条件.md` が変わった'] },
    ]);
    expect(lintOf(withStatus(s, 'missing'))[0]?.reasons).toEqual(['元の資料 `docs/見積の条件.md` が無くなった']);
    expect(lintOf(withStatus(withStatus(s, 'changed'), 'read'))).toEqual([]);
  });

  test('論点の無い資料が出る。論点を付けるか、「点検：」の note で挙げると消える。未分類のスレッドは点検に重ねない', () => {
    const s = ai(withCopy([]), [
      {
        op: 'ingest',
        thread: { key: 'mail:1', channel: 'mail', label: '3/31', about: '別件' },
        messages: [{ by: '山田', text: '別件です。' }],
      },
    ]);
    expect(lintOf(s)).toEqual([{ kind: 'no-issue', target: 'A-001', reasons: ['関わる論点が無い'] }]);
    expect(lintOf(ai(s, [{ op: 'update_material', material: 'A-001', issues: ['I-001'] }], memoryCtx(DOCS)))).toEqual(
      [],
    );
    expect(lintOf(ai(s, [{ op: 'note', text: '点検：A-001 は案件の全体の参考なので、論点にしません。' }]))).toEqual([]);
  });
});

test('digest の AI の番に「点検」の節：項目・理由・AI がすること（無ければ「なし」）', () => {
  const opts = { now: T4, materials: memoryMaterials(new Map([['A-001', BODY]])) };
  expect(buildDigest(withSummary(), config, opts)).toContain(
    '### 点検（機械で見つけたもの。直せば消える。references/lint.md）\n\n（なし）',
  );
  const s = human(withSummary(), { op: 'retire_decision', decision: 'D-0001', reason: null }, T3);
  expect(buildDigest(s, config, opts)).toContain(
    '- 古いかもしれないまとめた資料 A-001「連絡手段の整理」：もとにした決定 D-0001 が取り消された → show で本文ともとにしたものを読み直し、update_material（もとにしたものも今のものに）',
  );
});
