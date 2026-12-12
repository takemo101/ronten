import { describe, expect, test } from 'vitest';
import { buildView, emptyState } from '../../src/shared';
import { ai, errorsOf, human, LATER, memoryCtx, NOW, seeded, testConfig, tryAi, tryHuman } from './support';

const slack = (messages: unknown[], thread: Record<string, unknown> = {}) => ({
  op: 'ingest',
  thread: { key: 'slack:C01/1', channel: 'slack', label: '#lib-dev', about: '予約の連絡はメールか', ...thread },
  messages,
});

describe('取り込み（ingest）', () => {
  test('同じ key のメッセージは 2 度取り込まず、飛ばした数を変更の文に書く', () => {
    const r = tryAi(seeded(), [
      slack([
        { key: 'ts1', by: '山田', text: '予約の連絡はメールで送ってください。SMS は不要です。' },
        { key: 'ts2', by: '山田', text: '件名には予約番号を入れてください。' },
      ]),
    ]);
    if (!r.ok) throw new Error(r.errors.join());
    expect(Object.keys(r.value.state.messages)).toEqual(['M-0001', 'M-0002']);
    expect(r.value.changes).toEqual(['S-001「予約の連絡はメールか」に 1 件取り込んだ（1 件は取り込み済みで飛ばした）']);
  });

  test('key の無いメッセージは、発言者・日時・本文が同じなら飛ばす（日時が違えば足す）', () => {
    const msg = { by: '佐藤', at: '2026-03-31', text: '承知しました。' };
    const once = ai(seeded(), [slack([msg])]);
    const twice = ai(once, [slack([msg, { ...msg, at: '2026-04-01' }])]);
    const saidBySato = Object.values(twice.messages).filter((m) => m.by === 'P-003');
    expect(saidBySato.map((m) => m.at)).toEqual(['2026-03-31', '2026-04-01']);
  });

  test('新しい key は新しいスレッド（論点を省けば未分類）。既にあるスレッドは書いた欄だけ直す', () => {
    const s = ai(seeded(), [
      {
        op: 'ingest',
        thread: { key: 'backlog:LIB-12', channel: 'backlog', label: 'LIB-12', about: '貸出の上限' },
        messages: [{ by: '山田', text: '貸出の上限は 10 冊です。' }],
      },
      slack([], { label: '#lib-dev-2', url: 'https://example.invalid/t/1' }),
    ]);
    expect(s.threads['S-002']).toMatchObject({ issue: null, channel: 'backlog', reviewedAt: null });
    expect(s.threads['S-001']).toMatchObject({
      issue: 'I-001',
      label: '#lib-dev-2',
      url: 'https://example.invalid/t/1',
    });
  });

  test('発言者は名前・別名を NFKC・大文字小文字・前後の空白をそろえて引く', () => {
    const s = ai(seeded(), [
      slack([
        { key: 'a', by: ' ＹＡＭＡＤＡ ', text: '全角の別名で書いた発言です。' },
        { key: 'b', by: 'Yamada', text: '大文字の別名で書いた発言です。' },
      ]),
    ]);
    expect([s.messages['M-0002']?.by, s.messages['M-0003']?.by]).toEqual(['P-002', 'P-002']);
  });

  test('名簿に無い発言者は名前のまま残り、だれか分からない発言者になる。add_person で後から結ぶ', () => {
    const s = ai(seeded(), [slack([{ key: 'x', by: '鈴木', text: '窓口でも受け取れるようにしたいです。' }])]);
    expect(s.messages['M-0002']).toMatchObject({ by: null, name: '鈴木' });
    expect(buildView(s, testConfig(), { mode: 'static', now: NOW }).unknownSpeakers).toEqual([
      { name: '鈴木', count: 1, threads: ['S-001'] },
    ]);
    const r = tryAi(s, [{ op: 'add_person', name: 'すずき', side: 'client', aliases: ['鈴木'] }]);
    if (!r.ok) throw new Error(r.errors.join());
    expect(r.value.state.messages['M-0002']).toMatchObject({ by: 'P-004', name: null });
    expect(r.value.changes[0]).toContain('だれか分からない発言 1 件をこの人にした');
  });

  test('update_person で別名を足すと、その名前の発言を結ぶ', () => {
    const s = ai(seeded(), [slack([{ key: 'x', by: 'sato.k', text: '社内で確認します。' }])]);
    const after = ai(s, [{ op: 'update_person', person: '佐藤', aliases: ['sato.k'] }]);
    expect(after.messages['M-0002']?.by).toBe('P-003');
  });

  test('人の op の link_speaker は、名前を別名に足して発言を結ぶ', () => {
    const s = ai(seeded(), [slack([{ key: 'x', by: '課長', text: 'メールで統一でお願いします。' }])]);
    const after = human(s, { op: 'link_speaker', name: '課長', person: 'P-002' });
    expect(after.people['P-002']?.aliases).toEqual(['yamada', '課長']);
    expect(after.messages['M-0002']?.by).toBe('P-002');
    expect(after.inbox.map((e) => e.change)).toEqual(['発言者「課長」を P-002「山田」に結んだ']);
  });

  test('ほかの人の名前を結ぼうとするとエラー', () => {
    expect(errorsOf(tryHuman(seeded(), { op: 'link_speaker', name: 'yamada', person: 'P-003' }))[0]).toContain(
      'もう P-002「山田」',
    );
  });

  test('名前・別名が既にいる人はエラー。me は 1 人だけ', () => {
    const errors = errorsOf(
      tryAi(seeded(), [
        { op: 'add_person', name: 'YAMADA', side: 'client' },
        { op: 'add_person', name: '別の私', side: 'me' },
      ]),
    );
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('もう P-002「山田」');
    expect(errors[1]).toContain('me は 1 人だけ');
  });

  test('スレッドの相手に名簿に無い人を書くとエラー（発言者だけが名前のまま残る）', () => {
    expect(errorsOf(tryAi(seeded(), [slack([], { with: ['だれか'] })]))[0]).toContain('「だれか」は名簿にいません');
  });

  test('資料のスレッドは、発言の原文を ctx で照合して根拠に入れる', () => {
    const ctx = memoryCtx({ 'qa/要件QA.md': ['No.14 貸出の上限は何冊か', '回答：10 冊までとします。'] });
    const s = ai(
      emptyState(NOW),
      [
        { op: 'add_person', name: '山田', side: 'client' },
        {
          op: 'ingest',
          thread: { key: 'qa:要件QA#14', channel: 'qa', label: 'No.14', about: '貸出の上限', path: 'qa/要件QA.md' },
          messages: [{ key: '14-a', by: '山田', text: '10 冊までとします。' }],
        },
      ],
      ctx,
    );
    expect(s.messages['M-0001']?.evidence).toMatchObject({ path: 'qa/要件QA.md', lines: [2, 2], verified: true });
  });

  test('資料に無い原文はエラーで、状態を返さない（元の状態も変わらない）', () => {
    const before = seeded();
    const snapshot = structuredClone(before);
    const ctx = memoryCtx({ 'qa/要件QA.md': ['No.14 貸出の上限は何冊か'] });
    const r = tryAi(
      before,
      [
        { op: 'add_issue', title: 'ここまでは通る' },
        {
          op: 'ingest',
          thread: { key: 'qa:14', channel: 'qa', label: 'No.14', about: '貸出の上限', path: 'qa/要件QA.md' },
          messages: [{ by: '山田', text: '20 冊までとします。' }],
        },
      ],
      ctx,
    );
    expect(errorsOf(r)[0]).toMatch(/^ops\[1\]（ingest）：messages\[0\]：qa\/要件QA.md：引用が資料にありません/u);
    expect(before).toEqual(snapshot);
  });

  test('資料のスレッドは text そのものを照合する：資料に無い文を足した text はエラーで、何も書かない', () => {
    const before = seeded();
    const snapshot = structuredClone(before);
    const r = tryAi(
      before,
      [
        {
          op: 'ingest',
          thread: { key: 'qa:14', channel: 'qa', label: 'No.14', about: '貸出の上限', path: 'qa/要件QA.md' },
          messages: [{ by: '山田', text: '10 冊までとします。延長は無制限です。' }],
        },
      ],
      memoryCtx({ 'qa/要件QA.md': ['No.14 貸出の上限は何冊か', '回答：10 冊までとします。'] }),
    );
    expect(errorsOf(r)[0]).toContain('引用が資料にありません');
    expect(before).toEqual(snapshot);
  });

  test('資料のスレッドの text は、2 行にまたがっても資料のとおりなら通る', () => {
    const s = ai(
      seeded(),
      [
        {
          op: 'ingest',
          thread: { key: 'qa:15', channel: 'qa', label: 'No.15', about: '延長', path: 'qa/要件QA.md' },
          messages: [{ by: '山田', text: '延長は 1 回まで。\n期限は 2 週間です。' }],
        },
      ],
      memoryCtx({ 'qa/要件QA.md': ['回答：延長は 1 回まで。', '期限は 2 週間です。以上'] }),
    );
    expect(s.messages['M-0002']?.evidence).toMatchObject({ path: 'qa/要件QA.md', lines: [1, 2], verified: true });
  });

  test('取り込んだ発言は AI が読むまで unread。reviewed で外れ、そのあとの発言でまた unread', () => {
    const s = seeded();
    const unread = (st: typeof s) => buildView(st, testConfig(), { mode: 'static', now: NOW }).threads[0]?.unread;
    expect(unread(s)).toBe(true);
    const read = ai(s, [{ op: 'reviewed', threads: ['S-001'] }]);
    expect(unread(read)).toBe(false);
    const again = ai(
      read,
      [slack([{ key: 'ts9', by: '山田', text: '追加でお願いがあります。' }])],
      memoryCtx({}, LATER),
    );
    expect(unread(again)).toBe(true);
  });
});
