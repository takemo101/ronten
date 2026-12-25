// 発言について AI に聞く（ask_ai の message）と、送る文の下書きを「送った」にする（say の draft）。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import { buildDigest, buildView, type State, showRecord } from '../../src/shared';
import { ai, errorsOf, human, LATER, noMaterials, seeded, testConfig, tryAi, tryHuman, unwrap } from './support';

const config = testConfig();

/** 見本に、2 つ目のスレッド（S-002）と、S-001 の下書き（M-0003）を足す。P-001 私・P-002 山田（客先）・P-003 佐藤（社内） */
function withDraft(): State {
  return ai(seeded(), [
    {
      op: 'ingest',
      thread: {
        key: 'slack:C01/2',
        issue: 'I-001',
        channel: 'slack',
        label: '#lib-dev',
        about: '返却の期限',
        with: [],
      },
      messages: [{ key: 'ts2', by: '佐藤', at: '2026-03-30T11:00', text: '返却の期限は 2 週間です。' }],
    },
    { op: 'draft', thread: 'S-001', text: 'メールで統一します。件名の形式もご指定ください。' },
  ]);
}

const thread = (s: State, id: string) => {
  const t = buildView(s, config, { mode: 'static', now: LATER }).threads.find((x) => x.id === id);
  if (!t) throw new Error(`${id} がありません`);
  return t;
};

describe('発言について AI に聞く（ask_ai の message）', () => {
  test('問いに対象の発言が付き、場所は発言のスレッド。変更の文に発言者と原文の頭を引く', () => {
    const s = withDraft();
    const r = unwrap(
      tryHuman(s, { op: 'ask_ai', thread: null, issue: null, message: 'M-0001', text: 'SMS を外して困る人はいないか' }),
    );
    const ask = Object.values(r.state.messages).find((m) => m.kind === 'ask');
    expect(ask).toMatchObject({ thread: 'S-001', issue: 'I-001', about: 'M-0001', material: null, by: 'P-001' });
    expect(r.changes[0]).toBe(
      'S-001「予約の連絡はメールか」の M-0001（山田「予約の連絡はメールで送ってください。SMS は不要です。」）について AI に聞いた「SMS を外して困る人はいないか」',
    );
    expect(r.state.inbox[0]?.op).toMatchObject({ op: 'ask_ai', message: 'M-0001' });
  });

  test('無い発言・別のスレッド・削除した発言・発言でないもの・資料と一緒はエラー', () => {
    const s = withDraft();
    const ask = (raw: Record<string, unknown>) =>
      errorsOf(tryHuman(s, { op: 'ask_ai', thread: null, issue: null, text: 'どういう意味か', ...raw })).join('\n');
    expect(ask({ message: 'M-0099' })).toContain('M-0099 がありません');
    expect(ask({ thread: 'S-002', message: 'M-0001' })).toContain('M-0001 は S-002 ではなく S-001 の発言です');
    expect(ask({ message: 'M-0003' })).toContain('スレッドの発言ではありません');
    expect(ask({ message: 'M-0001', material: 'A-001' })).toContain('一緒にできません');
    const deleted = human(s, { op: 'delete_message', message: 'M-0001' });
    expect(
      errorsOf(
        tryHuman(deleted, { op: 'ask_ai', thread: null, issue: null, message: 'M-0001', text: '意味は' }),
      ).join(),
    ).toContain('メッセージ M-0001 は削除されています（戻すなら restore_message）');
  });

  test('digest の「人からの問い」に、対象の発言の ID・発言者・原文を添える。答えると消える', () => {
    const long = `${'長い原文です。'.repeat(40)}最後`;
    const s = human(
      ai(withDraft(), [
        {
          op: 'ingest',
          thread: {
            key: 'slack:C01/1',
            issue: 'I-001',
            channel: 'slack',
            label: '#lib-dev',
            about: '予約の連絡はメールか',
          },
          messages: [{ key: 'ts3', by: 'yamada', at: '2026-03-30T12:00', text: long }],
        },
      ]),
      { op: 'ask_ai', thread: 'S-001', issue: null, message: 'M-0004', text: '要点は' },
    );
    const digest = buildDigest(s, config, { now: LATER, materials: noMaterials });
    expect(digest).toContain(
      `- M-0005（S-001「予約の連絡はメールか」）：要点は\n  - 対象の発言 M-0004（山田さん（発注元・生涯学習課・課長・決裁者）・2026-03-30T12:00+09:00）：「${long.slice(0, 200)}…」`,
    );
    expect(digest).not.toContain('最後');
    const show = unwrap(showRecord(s, config, 'S-001', LATER, noMaterials));
    expect(show).toContain('  要点は\n  - 対象の発言 M-0004');
    const answered = ai(s, [{ op: 'note', replyTo: 'M-0005', text: '件名の形式を決めることです。' }]);
    expect(answered.messages['M-0006']).toMatchObject({ replyTo: 'M-0005', thread: 'S-001', about: null });
    expect(buildDigest(answered, config, { now: LATER, materials: noMaterials })).not.toContain('対象の発言');
  });
});

describe('下書きを「送った」にする（say の draft）', () => {
  const send = { op: 'say', thread: 'S-001', by: 'P-001', draft: 'M-0003', at: '2026-03-30' };

  test('自分の発言として入り、下書きは送ったとみなす（発言の日付が下書きより前でも）。変更の文は下書きを引く', () => {
    const s = withDraft();
    expect(thread(s, 'S-001').messages.find((m) => m.id === 'M-0003')?.done).toBe(false);
    const r = unwrap(tryHuman(s, { ...send, text: 'メールで統一します。件名の形式もご指定ください。' }));
    expect(r.state.messages['M-0004']).toMatchObject({ kind: 'said', by: 'P-001', draft: 'M-0003', author: 'human' });
    expect(thread(r.state, 'S-001').messages.find((m) => m.id === 'M-0003')?.done).toBe(true);
    expect(r.changes[0]).toBe(
      'S-001「予約の連絡はメールか」で、下書き「メールで統一します。件名の形式もご指定ください。」を送った（P-001「私」の発言にした）',
    );
    // 直して送ったなら、送った文も引く
    const edited = unwrap(tryHuman(s, { ...send, by: 'P-003', text: 'メールで統一します。' }));
    expect(edited.changes[0]).toContain('を送った（P-003「佐藤」の発言「メールで統一します。」にした）');
  });

  test('別のスレッド・削除した下書き・下書きでないもの・客先の人・2 度目はエラー。送った発言を削除すれば、また送れる', () => {
    const s = withDraft();
    const say = (st: State, raw: Record<string, unknown>) =>
      errorsOf(tryHuman(st, { ...send, text: '送りました', ...raw })).join('\n');
    expect(say(s, { thread: 'S-002' })).toContain('M-0003 は S-002 ではなく S-001 の下書きです');
    expect(say(s, { draft: 'M-0001' })).toContain('M-0001 は送る文の下書きではありません');
    expect(say(s, { by: 'P-002' })).toContain('P-002「山田」は自分の側の人ではありません');
    const withdrawn = ai(s, [{ op: 'delete_message', message: 'M-0003', reason: '方針が変わった' }]);
    expect(say(withdrawn, {})).toContain('M-0003 は削除されています');
    const sent = human(s, { ...send, text: '送りました' });
    expect(say(sent, {})).toContain('M-0003 の下書きは、もう送っています（M-0004）');
    const unsent = human(sent, { op: 'delete_message', message: 'M-0004' });
    expect(thread(unsent, 'S-001').messages.find((m) => m.id === 'M-0003')?.done).toBe(false);
    expect(tryHuman(unsent, { ...send, text: '送りました' }).ok).toBe(true);
  });

  test('送った下書きは、AI が直せない（人が送ったものは人のもの）。送る前なら直せる', () => {
    const s = withDraft();
    const edit = [{ op: 'edit_message', message: 'M-0003', text: '直した文面です。' }];
    expect(tryAi(s, edit).ok).toBe(true);
    const sent = human(s, { ...send, text: '送りました' });
    expect(errorsOf(tryAi(sent, edit)).join()).toContain('人が送りました（M-0004 の発言にした）');
  });
});
