import { describe, expect, test } from 'vitest';
import { buildView, inboxIssues, type RoundRecord, type State, sendInbox } from '../../src/shared';
import { ai, errorsOf, human, LATER, memoryCtx, NOW, seeded, testConfig, tryAi, tryHuman } from './support';

const view = (s: State, now = LATER, rounds?: readonly RoundRecord[]) =>
  buildView(s, testConfig({ replyDays: 3 }), { mode: 'live', now, rounds });

const thread = (s: State, now = LATER) => {
  const t = view(s, now).threads[0];
  if (!t) throw new Error('スレッドがありません');
  return t;
};

const say = (by: string, text: string, at?: string) => ({ op: 'say', thread: 'S-001', by, text, at });

describe('スレッドの状態', () => {
  test('最後の発言が客先ならやり取り中、自分の側なら返事待ち（その発言の時刻から）、決着の印なら決着', () => {
    const s = ai(seeded(), [{ op: 'reviewed', threads: ['S-001'] }]);
    expect(thread(s).state).toBe('open');
    const asked = human(s, say('P-003', '文面の案を送ります。ご確認ください。', '2026-04-01T10:00'));
    expect(thread(asked)).toMatchObject({ state: 'waiting', waitingSince: '2026-04-01T01:00:00.000Z', late: false });
    const settled = human(asked, { op: 'settle_thread', thread: 'S-001', settled: true });
    expect(thread(settled).state).toBe('settled');
  });

  test('返事待ちが replyDays を過ぎると遅れ', () => {
    const asked = human(seeded(), say('P-001', 'いかがでしょうか。', '2026-04-01'));
    expect(thread(asked, '2026-04-03T00:00:00.000Z').late).toBe(false);
    expect(thread(asked, '2026-04-05T00:00:00.000Z').late).toBe(true);
  });

  test('書き方の違う時刻（タイムゾーンなし・+09:00・UTC）を、案件のタイムゾーンでそろえて並べる：返事のあとに送れば返事待ち', () => {
    for (const at of ['2026-04-02T11:20', '2026-04-02T11:20+09:00', '2026-04-02T02:20Z']) {
      const replied = ai(seeded(), [
        {
          op: 'ingest',
          thread: { key: 'slack:C01/1', channel: 'slack', label: '#lib-dev', about: '予約の連絡はメールか' },
          messages: [{ key: 'reply', by: '山田', at, text: 'メールでお願いします。' }],
        },
      ]);
      // 日本の 18:42 に画面で送った
      const t = thread(human(replied, say('P-001', '承知しました。', '2026-04-02T09:42:30.508Z')));
      expect(t.messages.map((m) => m.text).slice(-2)).toEqual(['メールでお願いします。', '承知しました。']);
      expect(t.messages.at(-2)?.at).toBe('2026-04-02T02:20:00.000Z');
      expect(t).toMatchObject({ state: 'waiting', waitingSince: '2026-04-02T09:42:30.508Z' });
    }
  });

  test('日付だけの発言は暦の日のまま、その日の時刻つきの発言の前に並ぶ。日時の無い発言は入った時刻で', () => {
    // NOW（日本の 4/1 18:00）に入れる
    let s = human(seeded(), say('P-001', '日時なし'));
    s = human(s, say('P-001', '4/2 の朝', '2026-04-01T22:00:00.000Z'));
    s = human(s, say('P-001', '4/2', '2026-04-02'));
    const messages = thread(s).messages.filter((m) => m.by === 'P-001');
    expect(messages.map((m) => m.text)).toEqual(['日時なし', '4/2', '4/2 の朝']);
    expect(messages[1]?.at).toBe('2026-04-02');
  });

  test('削除した発言は状態に効かない（一覧からも外れる）。だれか分からない発言者の発言はやり取り中', () => {
    const asked = human(seeded(), say('P-001', 'いかがでしょうか。'));
    const deleted = human(asked, { op: 'delete_message', message: 'M-0002' });
    expect(thread(deleted).state).toBe('open');
    expect(thread(deleted).messages.map((m) => m.id)).toEqual(['M-0001']);
    const unknown = ai(
      asked,
      [
        {
          op: 'ingest',
          thread: { key: 'slack:C01/1', channel: 'slack', label: '#lib-dev', about: '予約の連絡はメールか' },
          messages: [{ key: 'z', by: '知らない人', text: '承知しました、確認します。' }],
        },
      ],
      memoryCtx({}, LATER),
    );
    expect(thread(unknown).state).toBe('open');
  });

  test('人が足した発言は、AI が読むまで unread', () => {
    const read = ai(seeded(), [{ op: 'reviewed', threads: ['S-001'] }]);
    expect(thread(read).unread).toBe(false);
    expect(thread(human(read, say('P-003', '社内で確認しました。'), LATER)).unread).toBe(true);
  });
});

describe('メッセージの導き', () => {
  test('下書きのあとに自分の側の発言が入ると done。客先の発言では done にならない', () => {
    const s = ai(seeded(), [
      { op: 'draft', thread: 'S-001', text: 'メールで統一します。件名の形式もご指定ください。' },
    ]);
    const draft = () => thread(s).messages.find((m) => m.kind === 'draft');
    expect(draft()?.done).toBe(false);
    const fromClient = human(s, say('P-002', 'よろしくお願いします。'), LATER);
    expect(thread(fromClient).messages.find((m) => m.kind === 'draft')?.done).toBe(false);
    const sent = human(s, say('P-001', 'メールで統一します。件名の形式もご指定ください。'), LATER);
    expect(thread(sent).messages.find((m) => m.kind === 'draft')?.done).toBe(true);
  });

  test('問いに note の replyTo で答えると answered。答えは問いと同じ場所に置く。ask 以外への replyTo はエラー', () => {
    const asked = human(seeded(), { op: 'ask_ai', thread: 'S-001', issue: null, text: 'SMS を外す理由は？' });
    const ask = asked.messages['M-0002'];
    expect(ask).toMatchObject({ kind: 'ask', by: 'P-001', author: 'human', issue: 'I-001' });
    const answered = ai(asked, [{ op: 'note', replyTo: 'M-0002', text: '費用がかかるためと読めます。' }]);
    expect(answered.messages['M-0003']).toMatchObject({ thread: 'S-001', issue: 'I-001', replyTo: 'M-0002' });
    expect(thread(answered).messages.find((m) => m.id === 'M-0002')?.answered).toBe(true);
    expect(errorsOf(tryAi(answered, [{ op: 'note', replyTo: 'M-0001', text: '答え' }]))[0]).toContain(
      '問い（ask）ではありません',
    );
  });

  test('スレッドの外の問いと答えは asks に古い順で入る', () => {
    const asked = human(seeded(), { op: 'ask_ai', thread: null, issue: null, text: '全体で決まっていないことは？' });
    const answered = ai(asked, [{ op: 'note', replyTo: 'M-0002', text: '予約の連絡の件だけです。' }]);
    expect(view(answered).asks.map((m) => [m.id, m.kind, m.answered])).toEqual([
      ['M-0002', 'ask', true],
      ['M-0003', 'note', false],
    ]);
  });

  test('AI の edit_message は AI の注記・下書きだけ（取り込んだ発言は直さない）', () => {
    const s = ai(seeded(), [{ op: 'draft', thread: 'S-001', text: '下書きです。' }]);
    expect(
      ai(s, [{ op: 'edit_message', message: 'M-0002', text: '直した下書きです。' }]).messages['M-0002'],
    ).toMatchObject({ text: '直した下書きです。', deleted: null });
    expect(errorsOf(tryAi(s, [{ op: 'edit_message', message: 'M-0001', text: '書き換え' }]))[0]).toContain(
      'AI が書いた注記・下書きではありません',
    );
  });
});

describe('あなたの確認（todo）', () => {
  test('結論の案（論点の順）→ 決定の案（ID の順）→ だれか分からない発言者（件数の多い順）', () => {
    const s = ai(seeded(), [
      { op: 'add_issue', ref: 'b', title: '貸出の上限' },
      {
        op: 'ingest',
        thread: { key: 'slack:C01/1', channel: 'slack', label: '#lib-dev', about: '予約の連絡はメールか' },
        messages: [
          { key: 'u1', by: '高橋', text: '一つ目の発言です。' },
          { key: 'u2', by: '伊藤', text: '二つ目の発言です。' },
          { key: 'u3', by: '伊藤', text: '三つ目の発言です。' },
        ],
      },
      { op: 'propose_decision', ref: 'd', thread: 'S-001', message: 'M-0001', text: 'メールで送る', agreed: ['山田'] },
      { op: 'propose_conclusion', issue: 'I-001', text: 'メールで送る。', agreed: ['山田'], decisions: ['@d'] },
    ]);
    expect(view(s).todo).toEqual([
      { kind: 'conclusion', issue: 'I-001', thread: null, decision: null, name: null },
      { kind: 'decision', issue: 'I-001', thread: 'S-001', decision: 'D-0001', name: null },
      { kind: 'speaker', issue: null, thread: 'S-001', decision: null, name: '伊藤' },
      { kind: 'speaker', issue: null, thread: 'S-001', decision: null, name: '高橋' },
    ]);
    expect(view(s).issues[0]?.counts).toMatchObject({ threads: 1, active: 0, pending: 2 });
  });
});

describe('受信箱（inbox）', () => {
  test('人の op はすぐ反映して受信箱に積み、sendInbox で 1 つの往復にして空にする', () => {
    let s = human(seeded(), { op: 'move_thread', thread: 'S-001', issue: null });
    s = human(s, { op: 'add_issue', title: '貸出の上限', chapter: '貸出' }, LATER);
    expect(s.threads['S-001']?.issue).toBeNull();
    expect(s.messages['M-0001']?.issue).toBeNull();
    expect(inboxIssues(s)).toEqual(['I-002']);
    expect(view(s).inbox.changes).toEqual([
      'S-001「予約の連絡はメールか」を未分類に戻した',
      '論点 I-002「貸出の上限」を足した（章「貸出」）',
    ]);
    const r = sendInbox(s, ' よろしく ', LATER);
    if (!r.ok) throw new Error(r.errors.join());
    expect(r.value.round).toMatchObject({
      n: s.seq.round + 1,
      by: 'human',
      message: 'よろしく',
      changes: view(s).inbox.changes,
    });
    expect(r.value.round.ops.map((o) => o.op)).toEqual(['move_thread', 'add_issue']);
    expect(r.value.state.inbox).toEqual([]);
    expect(r.value.state.seq.round).toBe(s.seq.round + 1);
  });

  test('送るものが無ければエラー', () => {
    expect(errorsOf(sendInbox(seeded(), '  ', NOW))[0]).toBe('送る変更も一言もありません');
  });

  test('人の op が失敗したら、状態は返さず受信箱にも積まない', () => {
    const before = seeded();
    const snapshot = structuredClone(before);
    expect(errorsOf(tryHumanSafe(before))[0]).toContain('決定 D-0009 がありません');
    expect(before).toEqual(snapshot);
  });

  test('最近の往復は新しい順。きょうの報告は、書いたあとの往復の数を添える', () => {
    const s = ai(seeded(), [{ op: 'brief', text: '予約の連絡の決定の案を 1 件出しました。' }]);
    const later = ai(s, [{ op: 'reviewed', threads: ['S-001'] }]);
    const rounds: RoundRecord[] = [1, 2, 3].map((n) => ({
      n,
      by: 'ai',
      at: NOW,
      ops: [],
      message: null,
      changes: [`往復 ${n}`],
    }));
    const v = view(later, LATER, rounds);
    expect(v.recent.map((r) => r.n)).toEqual([3, 2, 1]);
    expect(v.brief).toMatchObject({ round: 2, behind: 1 });
  });
});
const tryHumanSafe = (s: State) => tryHuman(s, { op: 'confirm_decision', decision: 'D-0009' });

describe('資料を読み終えた（mark_read）', () => {
  test('今の版のハッシュなら読んだ印。版が違えばエラー', () => {
    const s = seeded();
    s.sources['docs/要件.md'] = {
      hash: 'hash:docs/要件.md',
      kind: 'text',
      role: 'material',
      size: 1,
      status: 'changed',
      readHash: 'old',
      firstSeen: NOW,
    };
    const ctx = memoryCtx({ 'docs/要件.md': ['要件'] });
    expect(
      ai(s, [{ op: 'mark_read', path: 'docs/要件.md', hash: 'hash:docs/要件.md' }], ctx).sources['docs/要件.md'],
    ).toMatchObject({
      status: 'read',
      readHash: 'hash:docs/要件.md',
    });
    expect(errorsOf(tryAi(s, [{ op: 'mark_read', path: 'docs/要件.md', hash: 'old' }], ctx))[0]).toContain(
      '読んだあとに変わりました',
    );
  });
});
