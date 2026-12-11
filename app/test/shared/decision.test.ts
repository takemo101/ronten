import { describe, expect, test } from 'vitest';
import { buildView, type State } from '../../src/shared';
import { ai, errorsOf, human, LATER, NOW, seeded, testConfig, tryAi, tryHuman } from './support';

const propose = (extra: Record<string, unknown> = {}) => ({
  op: 'propose_decision',
  thread: 'S-001',
  message: 'M-0001',
  quote: '予約の連絡はメールで送ってください',
  text: '予約の連絡はメールで送る',
  agreed: ['山田'],
  ...extra,
});

const view = (s: State, now = LATER) => buildView(s, testConfig(), { mode: 'static', now });
const decision = (s: State, id: string) => view(s).decisions.find((d) => d.id === id);

describe('決定の案（propose_decision）', () => {
  test('quote は根拠の発言の本文と照らす（空白と全角半角をそろえる）。区分の既定は今回対応', () => {
    const s = ai(seeded(), [propose({ quote: '予約の連絡は　メールで 送ってください' })]);
    expect(s.decisions['D-0001']).toMatchObject({
      issue: 'I-001',
      thread: 'S-001',
      message: 'M-0001',
      kind: '今回対応',
      agreed: ['P-002'],
      status: 'proposed',
      number: null,
      by: 'ai',
    });
  });

  test('発言に無い quote はエラーで、状態を返さない', () => {
    const before = seeded();
    const snapshot = structuredClone(before);
    const errors = errorsOf(tryAi(before, [propose({ quote: '電話で連絡してください' })]));
    expect(errors[0]).toContain('M-0001 の本文にありません');
    expect(before).toEqual(snapshot);
  });

  test('根拠は、そのスレッドの発言（said）だけ。未分類のスレッドには出せない', () => {
    const s = ai(seeded(), [
      { op: 'draft', thread: 'S-001', text: 'メールで統一します。よろしいでしょうか。' },
      {
        op: 'ingest',
        thread: { key: 'mail:1', channel: 'mail', label: '3/31 のメール', about: '連絡の件' },
        messages: [{ by: '山田', text: 'メールでお願いします。' }],
      },
    ]);
    expect(errorsOf(tryAi(s, [propose({ message: 'M-0002', quote: undefined })]))[0]).toContain(
      '発言（said）ではありません',
    );
    expect(errorsOf(tryAi(s, [propose({ message: 'M-0003', quote: undefined })]))[0]).toContain(
      'S-001 のメッセージではありません',
    );
    expect(errorsOf(tryAi(s, [propose({ thread: 'S-002', message: 'M-0003', quote: undefined })]))[0]).toContain(
      '未分類のスレッド',
    );
  });

  test('合意に名簿に無い人を書くとエラー', () => {
    expect(errorsOf(tryAi(seeded(), [propose({ agreed: ['だれか'] })]))[0]).toContain('「だれか」は名簿にいません');
  });

  test('同じ論点に同じ文の案があれば出し直せない。却下された同じ文は理由つきでエラー', () => {
    const s = ai(seeded(), [propose()]);
    expect(errorsOf(tryAi(s, [propose({ text: '予約の連絡は メールで送る' })]))[0]).toContain(
      'D-0001 が、もうあります',
    );
    const rejected = human(s, { op: 'reject_decision', decision: 'D-0001', reason: 'SMS も残す方向で再確認中' });
    expect(errorsOf(tryAi(rejected, [propose()]))[0]).toContain('理由：SMS も残す方向で再確認中');
    // 文を変えれば出せる
    expect(tryAi(rejected, [propose({ text: '予約の連絡はメールを基本にする' })]).ok).toBe(true);
  });

  test('withdraw_decision は AI の案だけ', () => {
    const s = ai(seeded(), [propose()]);
    const confirmed = human(s, { op: 'confirm_decision', decision: 'D-0001' });
    expect(errorsOf(tryAi(confirmed, [{ op: 'withdraw_decision', decision: 'D-0001', reason: '古い' }]))[0]).toContain(
      'AI の決定の案ではありません',
    );
    expect(ai(s, [{ op: 'withdraw_decision', decision: 'D-0001', reason: '古い' }]).decisions['D-0001']?.status).toBe(
      'withdrawn',
    );
  });
});

describe('決定の確定（人の op）', () => {
  test('確定で要件の番号を振る。元に戻しても番号は残り、また確定すると同じ番号', () => {
    let s = ai(seeded(), [propose(), propose({ quote: 'SMS は不要です', text: 'SMS では送らない', kind: '対象外' })]);
    s = human(s, { op: 'confirm_decision', decision: 'D-0002' });
    s = human(s, { op: 'confirm_decision', decision: 'D-0001' });
    expect([s.decisions['D-0002']?.number, s.decisions['D-0001']?.number]).toEqual([1, 2]);
    s = human(s, { op: 'unconfirm_decision', decision: 'D-0001' });
    expect(s.decisions['D-0001']).toMatchObject({ status: 'proposed', number: 2, decidedAt: null });
    s = human(s, { op: 'confirm_decision', decision: 'D-0001' });
    expect(s.decisions['D-0001']?.number).toBe(2);
    expect(s.seq.requirement).toBe(2);
    expect(decision(s, 'D-0001')?.label).toBe('R-002');
    expect(s.inbox.map((e) => e.change)).toEqual([
      'D-0002「SMS では送らない」を確定した（R-001）',
      'D-0001「予約の連絡はメールで送る」を確定した（R-002）',
      'D-0001「予約の連絡はメールで送る」の確定を元に戻した（案に戻した）',
      'D-0001「予約の連絡はメールで送る」を確定した（R-002）',
    ]);
  });

  test('直して確定すると by が human になる。確定済みの確定はエラー', () => {
    let s = ai(seeded(), [propose()]);
    s = human(s, { op: 'confirm_decision', decision: 'D-0001', text: '予約の連絡はメールだけで送る', kind: '前提' });
    expect(s.decisions['D-0001']).toMatchObject({ by: 'human', kind: '前提', text: '予約の連絡はメールだけで送る' });
    expect(errorsOf(tryHuman(s, { op: 'confirm_decision', decision: 'D-0001' }))[0]).toContain('もう確定しています');
  });

  test('add_decision はすぐ有効で番号を振る。message はスレッドの発言を照らす', () => {
    const s = human(seeded(), {
      op: 'add_decision',
      issue: 'I-001',
      thread: 'S-001',
      message: 'M-0001',
      text: '連絡の文面は課が用意する',
      kind: '前提',
      agreed: ['P-002', 'P-001'],
    });
    expect(s.decisions['D-0001']).toMatchObject({ status: 'active', number: 1, by: 'human' });
    expect(
      errorsOf(
        tryHuman(s, {
          op: 'add_decision',
          issue: 'I-001',
          thread: null,
          message: 'M-0001',
          text: '別の決定',
          kind: '今回対応',
          agreed: ['P-002'],
        }),
      )[0],
    ).toContain('thread も書いて');
  });

  test('置き換えた決定は、有効のまま superseded と導く（置き換えた先つき）', () => {
    let s = ai(seeded(), [propose()]);
    s = human(s, { op: 'confirm_decision', decision: 'D-0001' });
    s = ai(s, [propose({ quote: 'SMS は不要です', text: '予約の連絡はメールだけ', replaces: ['D-0001'] })]);
    expect(decision(s, 'D-0001')?.state).toBe('active');
    s = human(s, { op: 'confirm_decision', decision: 'D-0002' });
    expect(s.decisions['D-0001']?.status).toBe('active');
    expect(decision(s, 'D-0001')).toMatchObject({ state: 'superseded', supersededBy: 'D-0002' });
  });

  test('replaces は有効な決定だけ', () => {
    const s = ai(seeded(), [propose()]);
    expect(
      errorsOf(tryAi(s, [propose({ quote: 'SMS は不要です', text: '別の文', replaces: ['D-0001'] })]))[0],
    ).toContain('D-0001 は有効な決定ではありません');
  });
});

describe('結論', () => {
  const concluded = (): State => {
    let s = ai(seeded(), [propose()]);
    s = human(s, { op: 'confirm_decision', decision: 'D-0001' }, NOW);
    s = ai(s, [
      {
        op: 'propose_conclusion',
        issue: 'I-001',
        text: '予約の連絡は**メール**で送る。',
        agreed: ['山田'],
        decisions: ['D-0001'],
      },
    ]);
    return human(s, { op: 'confirm_conclusion', issue: 'I-001' }, NOW);
  };

  test('結論の案のもとにできるのは、その論点の有効な決定か案だけ', () => {
    const s = ai(seeded(), [propose()]);
    const r = tryAi(s, [
      { op: 'add_issue', ref: 'other', title: '貸出の上限' },
      { op: 'propose_conclusion', issue: '@other', text: '上限は 10 冊', agreed: ['山田'], decisions: ['D-0001'] },
    ]);
    expect(errorsOf(r)[0]).toContain('D-0001 は I-002 の決定ではありません');
  });

  test('確定のあとに論点の決定が確定・取り消しされたら見直し', () => {
    const s = concluded();
    expect(view(s).issues[0]?.conclusion).toMatchObject({ state: 'approved', review: false });
    const retired = human(s, { op: 'retire_decision', decision: 'D-0001', reason: null }, LATER);
    expect(view(retired).issues[0]?.conclusion?.review).toBe(true);
    const added = ai(s, [propose({ quote: 'SMS は不要です', text: 'SMS では送らない' })], undefined);
    const confirmed = human(added, { op: 'confirm_decision', decision: 'D-0002' }, LATER);
    expect(view(confirmed).issues[0]?.conclusion?.review).toBe(true);
  });

  test('確定した論点に案を出すと、確定するまで案になる。元に戻すと案、却下は理由つき', () => {
    const s = concluded();
    const again = ai(s, [
      { op: 'propose_conclusion', issue: 'I-001', text: 'メールだけで送る。', agreed: ['山田'], decisions: ['D-0001'] },
    ]);
    expect(again.issues['I-001']?.conclusion).toMatchObject({ state: 'proposed', decidedAt: null });
    const undone = human(s, { op: 'unconfirm_conclusion', issue: 'I-001' });
    expect(undone.issues['I-001']?.conclusion).toMatchObject({ state: 'proposed', decidedAt: null });
    const rejected = human(undone, { op: 'reject_conclusion', issue: 'I-001', reason: '文面の担当も書く' });
    expect(rejected.issues['I-001']?.conclusion).toMatchObject({ state: 'rejected', reason: '文面の担当も書く' });
    expect(errorsOf(tryHuman(rejected, { op: 'confirm_conclusion', issue: 'I-001' }))[0]).toContain('却下されています');
  });

  test('論点をまとめると、スレッド・決定・結論が先へ移り、元は閉じる', () => {
    const s = ai(concluded(), [
      { op: 'add_issue', ref: 'into', title: '連絡の全般' },
      { op: 'merge_issues', from: ['I-001'], into: '@into' },
    ]);
    expect(s.issues['I-001']).toMatchObject({ status: 'closed', mergedInto: 'I-002', conclusion: null });
    expect(s.threads['S-001']?.issue).toBe('I-002');
    expect(s.messages['M-0001']?.issue).toBe('I-002');
    expect(s.decisions['D-0001']?.issue).toBe('I-002');
    expect(s.issues['I-002']?.conclusion?.state).toBe('approved');
  });
});
