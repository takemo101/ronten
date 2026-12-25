// find（言葉で探す）：語の AND・全角半角のそろえ・削除したものの既定の除外・場所（論点・スレッド）・資料の本文・並び・limit。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import { FIND_LIMIT, type FindResult, findRecords, type State } from '../../src/shared';
import { ai, errorsOf, human, LATER, memoryCtx, memoryMaterials, seeded, unwrap } from './support';

const BODY = [
  '# 見積の条件',
  '',
  '前提：この表は打合せの前に受け取ったもので、金額は税抜き、数量は年間の見込みで書いている。',
  '',
  '- 予約の通知はメールだけ',
  '- 窓口の受付は平日のみ。土日の受付は次期に回す',
  '- 備考：窓口の時間は条例で決まっているため、変えるときは別の手続きが要る。',
  '',
].join('\n');

/**
 * 見本（support の seeded）に：佐藤の発言 M-0002・決定 D-0001（M-0001 が根拠。確定して R-001）・AI の解説 M-0003・
 * 削除したメモ M-0004・資料 A-001（本文あり）・削除した資料 A-002
 */
function project(): { state: State; files: Map<string, string> } {
  let s = ai(
    seeded(),
    [
      {
        op: 'ingest',
        thread: {
          key: 'slack:C01/1',
          issue: 'I-001',
          channel: 'slack',
          label: '#lib-dev',
          about: '予約の連絡はメールか',
        },
        messages: [{ key: 'ts2', by: '佐藤', at: '2026-03-31T10:00', text: '予約の確保はメールで知らせます。' }],
      },
      {
        op: 'propose_decision',
        thread: 'S-001',
        message: 'M-0001',
        quote: '予約の連絡はメールで送ってください。',
        text: '予約の連絡はメールで送る',
        agreed: ['山田'],
      },
      { op: 'note', thread: 'S-001', text: 'SMS は課金が要るので、客先は見送りの意向。' },
      {
        op: 'add_material',
        title: '見積の条件',
        issues: ['I-001'],
        from: { note: '山田さんからメールで受け取った表' },
        text: BODY,
      },
      {
        op: 'add_material',
        title: '古い窓口の案',
        issues: ['I-001'],
        from: { note: '前の打合せ' },
        text: '窓口の受付は毎日\n',
      },
    ],
    memoryCtx({}, LATER),
  );
  s = human(s, { op: 'confirm_decision', decision: 'D-0001' }, LATER);
  s = human(s, { op: 'memo', thread: 'S-001', issue: null, text: '窓口の受付は課長に聞く' }, LATER);
  s = human(s, { op: 'delete_message', message: 'M-0004' }, LATER);
  s = human(s, { op: 'delete_material', material: 'A-002' }, LATER);
  return {
    state: s,
    files: new Map([
      ['A-001', BODY],
      ['A-002', '窓口の受付は毎日\n'],
    ]),
  };
}

function find(query: string, opts: { limit?: number; deleted?: boolean } = {}): FindResult {
  const { state, files } = project();
  return unwrap(
    findRecords(state, query, {
      materials: memoryMaterials(files),
      timezone: 'Asia/Tokyo',
      limit: opts.limit ?? FIND_LIMIT,
      deleted: opts.deleted ?? false,
    }),
  );
}

const ids = (r: FindResult): string[] => r.hits.map((h) => h.id);

describe('find', () => {
  test('空白で区切った語はすべて含むもの（AND）。場所は論点とスレッドの ID と題、発言者の名前・日時・当たった所', () => {
    const r = find('SMS 不要');
    expect(r.words).toEqual(['sms', '不要']);
    expect(r.hits).toEqual([
      {
        id: 'M-0001',
        kind: 'said',
        where: {
          issue: { id: 'I-001', title: '予約の連絡手段' },
          thread: { id: 'S-001', title: '予約の連絡はメールか', source: 'Slack #lib-dev' },
        },
        by: '山田',
        at: '2026-03-30T10:00+09:00',
        snippet: '予約の連絡はメールで送ってください。SMS は不要です。',
      },
    ]);
    // 片方の語しか無いものは当たらない
    expect(ids(find('SMS 課金'))).toEqual(['M-0003']);
    expect(find('SMS 課金').hits[0]?.by).toBe('AI');
    // 発言者の名前でも絞れる
    expect(ids(find('佐藤 メール'))).toEqual(['M-0002']);
  });

  test('全角・半角と大文字・小文字をそろえる', () => {
    expect(ids(find('ｓｍｓ　不要'))).toEqual(['M-0001']);
    expect(ids(find('ﾒｰﾙ 確保'))).toEqual(['M-0002']);
  });

  test('削除した発言・資料は既定で除き、--deleted で印つきで出す', () => {
    expect(find('課長に聞く').total).toBe(0);
    expect(ids(find('毎日'))).toEqual([]);
    const withDeleted = find('受付', { deleted: true });
    expect(withDeleted.hits.find((h) => h.id === 'M-0004')).toMatchObject({ kind: 'memo', by: '私', deleted: true });
    expect(withDeleted.hits.find((h) => h.id === 'A-002')).toMatchObject({ kind: 'material', deleted: true });
    expect(find('受付').hits.every((h) => h.deleted === undefined)).toBe(true);
  });

  test('資料は本文まで探し、当たった所の前後を出す。決定は状態と要件の番号でも引ける', () => {
    const body = find('土日');
    expect(body.hits).toEqual([
      {
        id: 'A-001',
        kind: 'material',
        where: { issue: { id: 'I-001', title: '予約の連絡手段' }, thread: null },
        by: null,
        at: '2026-04-02T18:00+09:00',
        snippet:
          '…はメールだけ - 窓口の受付は平日のみ。土日の受付は次期に回す - 備考：窓口の時間は条例で決まっているため、変えるときは別の手続きが要る。',
      },
    ]);
    expect(find('R-001').hits).toMatchObject([
      { id: 'D-0001', kind: 'decision', state: '確定', requirement: 'R-001', snippet: '予約の連絡はメールで送る' },
    ]);
  });

  test('並び：題に当たった論点・スレッド・資料 → 決定 → 発言（新しい順）→ 資料の本文', () => {
    const r = find('予約');
    expect(ids(r).slice(0, 2).sort()).toEqual(['I-001', 'S-001']);
    expect(ids(r).slice(2)).toEqual(['D-0001', 'M-0002', 'M-0001', 'A-001']);
    expect(r.hits.find((h) => h.id === 'S-001')?.snippet).toBe('Slack #lib-dev 予約の連絡はメールか');
    // 資料の題に当たれば、本文より先
    expect(ids(find('見積'))).toEqual(['A-001']);
  });

  test('limit で切り、総数を添える。当たらなければ空。語が無ければエラー', () => {
    const r = find('予約', { limit: 2 });
    expect(r.hits).toHaveLength(2);
    expect(r.total).toBe(6);
    expect(find('存在しない語')).toEqual({ words: ['存在しない語'], total: 0, hits: [] });
    const { state } = project();
    expect(
      errorsOf(
        findRecords(state, '  ', {
          materials: memoryMaterials(new Map()),
          timezone: 'Asia/Tokyo',
          limit: 20,
          deleted: false,
        }),
      ),
    ).toEqual(['find には探す語を書いてください（例：find 予約 メール）']);
  });

  test('新しい順は、日時の書き方が違っても案件のタイムゾーンでそろえる。日時はその地域の時刻で返す', () => {
    let s = ai(seeded(), [
      {
        op: 'ingest',
        thread: { key: 'slack:C01/1', channel: 'slack', label: '#lib-dev', about: '予約の連絡はメールか' },
        messages: [{ key: 'reply', by: '山田', at: '2026-04-02T11:20', text: '到着の順の確かめ' }],
      },
    ]);
    const at = '2026-04-02T09:42:30.508Z';
    s = human(s, { op: 'say', thread: 'S-001', by: 'P-001', at, text: '到着の順の返事' }, LATER);
    const r = unwrap(
      findRecords(s, '到着の順', {
        materials: memoryMaterials(new Map()),
        timezone: 'Asia/Tokyo',
        limit: FIND_LIMIT,
        deleted: false,
      }),
    );
    expect(r.hits.map((h) => h.at)).toEqual(['2026-04-02T18:42+09:00', '2026-04-02T11:20+09:00']);
  });
});
