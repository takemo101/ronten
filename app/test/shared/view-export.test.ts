import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildDigest,
  buildExport,
  buildView,
  humanOpSchema,
  type Result,
  type RoundRecord,
  type State,
  unexploredAnswers,
} from '../../src/shared';
import { answered, humanCtx, memoryCtx, NOW, stateWithSources, testConfig } from '../support/memory';

const config = testConfig({ parties: ['発注元'], notes: '社内メモ：値引きの余地あり', staleDays: 7 });
const docs = { 'spec.md': ['請求は月末締め。', '社内の事情：担当が足りない。'] };
const LATER = '2026-04-05T09:00:00.000Z';

function value<T>(r: Result<T, string>): T {
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

const ai = (s: State, raw: unknown[]): State =>
  value(applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs, { config }))).state;
const person = (s: State, raw: unknown, now = NOW): State =>
  value(applyHumanOp(s, humanOpSchema.parse(raw), humanCtx({ config, now }))).state;

/** 論点 2 つ：I-001 は確定、I-002 は I-001 の回答から派生し、I-001 を前提に結論の案 */
function project(): State {
  let s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', ref: 'a', title: '請求の締め日', gist: '社内のひとこと', tags: ['請求'] },
    {
      op: 'add_item',
      issue: '@a',
      ref: 'q',
      text: '締め日の確認',
      party: '発注元',
      background: '社内の事情：担当が足りない',
      evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
    },
    { op: 'draft', item: '@q', text: '締め日は月末でよろしいですか' },
  ]);
  s = answered(s, 'K-0001', '月末で確定です。祝日は別途。');
  s = ai(s, [
    { op: 'add_issue', ref: 'h', from: 'A-0001', title: '祝日の扱い' },
    {
      op: 'add_item',
      issue: '@h',
      from: 'A-0001',
      text: '祝日の締めは',
      party: '発注元',
      evidence: [{ path: 'answer:A-0001', quote: '祝日は別途' }],
    },
    { op: 'draft', item: 'K-0002', text: '祝日が月末のときの締め日を教えてください' },
    {
      op: 'propose_conclusion',
      issue: 'I-001',
      text: '月末締めにする',
      why: '発注元が確定と答えた',
      evidence: [{ path: 'answer:A-0001', quote: '月末で確定です' }],
    },
  ]);
  s = person(s, { op: 'approve_conclusion', issue: 'I-001' });
  return ai(s, [
    {
      op: 'propose_conclusion',
      issue: 'I-002',
      text: '祝日は前営業日に締める',
      why: '月末締めが前提',
      evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      premises: ['I-001'],
    },
    { op: 'add_issue', ref: 'x', title: '請求書の様式' },
    { op: 'link', issue: '@x', to: 'I-001', type: 'relates', note: '同じ請求の話' },
  ]);
}

describe('view', () => {
  test('関連は保存したもの・派生・前提を、両向きで出す', () => {
    const view = buildView(project(), config, { mode: 'static', now: NOW });
    const linksOf = (id: string) =>
      view.issues.find((i) => i.id === id)?.links.map((l) => `${l.type}:${l.dir}:${l.issue}`);
    expect(linksOf('I-001')).toEqual(['derived:out:I-002', 'premise:in:I-002', 'relates:in:I-003']);
    expect(linksOf('I-002')).toEqual(['derived:in:I-001', 'premise:out:I-001']);
    expect(linksOf('I-003')).toEqual(['relates:out:I-001']);
  });

  test('あなたの番は押せば済むものだけ：結論の案 → 質問の案 → 確認先を決める → ルール（見直し・振り分けは AI の仕事）', () => {
    let s = project();
    s = answered(s, 'K-0001', '祝日は前営業日です', LATER);
    s = ai(s, [
      { op: 'add_item', text: '未分類の問い', evidence: [{ path: 'spec.md', quote: '担当が足りない' }] },
      { op: 'propose_rule', text: '敬語で書く' },
    ]);
    const view = buildView(s, config, { mode: 'static', now: LATER });
    expect(view.todo.map((t) => [t.kind, t.issue ?? t.item])).toEqual([
      ['conclusion', 'I-002'],
      ['draft', 'I-002'],
      ['assign', 'K-0003'],
      ['rule', null],
    ]);
    const settled = view.issues.find((i) => i.id === 'I-001');
    expect(settled).toMatchObject({ phase: 'review', turn: 'ai', next: '結論を見直す' });
    expect(settled?.autoFlags.map((f) => f.type)).toContain('review');
  });

  test('承認した質問は「送る」になり、送ってから replyDays を過ぎても返事が無ければ「催促」になる', () => {
    let s = person(project(), { op: 'approve_draft', item: 'K-0002' });
    let view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.todo.filter((t) => t.kind === 'send').map((t) => t.party)).toEqual(['発注元']);
    expect(view.outbox).toMatchObject([{ party: '発注元', count: 1 }]);
    s = person(s, { op: 'mark_sent', party: '発注元' });
    view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.todo.some((t) => t.kind === 'send' || t.kind === 'nudge')).toBe(false);
    expect(view.outbox).toEqual([]);
    view = buildView(s, config, { mode: 'static', now: '2026-04-09T09:00:00.000Z' });
    expect(view.todo.filter((t) => t.kind === 'nudge').map((t) => t.item)).toEqual(['K-0002']);
  });

  test('outbox の items・letters は mark_sent が送るものと同じで、保留の論点の質問は入らない', () => {
    let s = person(project(), { op: 'approve_draft', item: 'K-0002' });
    s = ai(s, [
      {
        op: 'add_item',
        issue: 'I-003',
        text: '様式の確認',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      },
      { op: 'draft', item: 'K-0003', text: '様式は自由ですか' },
    ]);
    s = person(s, { op: 'approve_draft', item: 'K-0003' });
    s = person(s, { op: 'park', issue: 'I-003', parked: true });
    const view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.outbox).toMatchObject([{ party: '発注元', count: 1, items: ['K-0002'], letters: [] }]);
    s = person(s, { op: 'mark_sent', party: '発注元' });
    expect(Object.values(s.items).flatMap((i) => (i.askedAt === null ? [] : [i.id]))).toEqual(['K-0002']);
  });

  test('社内の承認済みの質問は、outbox・export・mark_sent で相手に送らない（社内で決める）', () => {
    const s = person(project(), { op: 'ask_followup', issue: 'I-002', text: '社内の締めはどうする', party: '社内' });
    const view = buildView(s, config, { mode: 'static', now: NOW });
    expect(view.outbox).toEqual([]);
    expect(view.todo.filter((t) => t.kind === 'internal').map((t) => t.item)).toEqual(['K-0003']);
    expect(buildExport(s, config, '社内', 'md').count).toBe(0);
    expect(applyHumanOp(s, humanOpSchema.parse({ op: 'mark_sent', party: '社内' }), humanCtx({ config })).ok).toBe(
      false,
    );
  });

  test('人が確認事項・文を変えたら、その論点も触れたことになり、「放置」の札が外れる', () => {
    const later = '2026-05-01T09:00:00.000Z';
    const stale = (s: State) =>
      buildView(s, config, { mode: 'static', now: later })
        .issues.find((i) => i.id === 'I-002')
        ?.autoFlags.some((f) => f.type === 'stale');
    const s = project();
    expect(stale(s)).toBe(true);
    expect(stale(person(s, { op: 'approve_draft', item: 'K-0002' }, later))).toBe(false);
    expect(stale(person(s, { op: 'set_item_party', item: 'K-0002', party: null }, later))).toBe(false);
  });

  test('受信箱は、触った論点の ID を出す（ID の順・重ねない。未分類の質問だけの op は入らない）', () => {
    let s = person(project(), { op: 'approve_draft', item: 'K-0002' });
    s = person(s, { op: 'memo', issue: 'I-001', text: '覚え書き' });
    s = person(s, { op: 'memo', issue: 'I-002', text: 'もう 1 つ' });
    s = person(s, { op: 'ask_ai', issue: null, text: '全体を見直して' });
    expect(buildView(s, config, { mode: 'static', now: NOW }).inbox).toMatchObject({
      issues: ['I-001', 'I-002'],
    });
  });

  test('最近の変化は新しい順に 30 まで', () => {
    const rounds: RoundRecord[] = Array.from({ length: 35 }, (_, i) => ({
      n: i + 1,
      by: 'ai',
      at: NOW,
      ops: [],
      message: null,
      changes: [`変化 ${i + 1}`],
    }));
    const view = buildView(project(), config, { mode: 'static', now: NOW, rounds });
    expect(view.recent).toHaveLength(30);
    expect(view.recent[0]?.n).toBe(35);
    expect(view.recent.at(-1)?.n).toBe(6);
  });

  test('論点のやり取りは、質問・返事・メモ・結論を時間順の 1 本にする（追加で聞いた問いも同じ論点に並ぶ）', () => {
    let s = person(project(), { op: 'memo', issue: 'I-002', text: '先方に急ぎで聞く？' }, LATER);
    s = person(s, { op: 'write_reply', item: 'K-0002', text: '前営業日です' }, '2026-04-06T09:00:00.000Z');
    s = person(
      s,
      { op: 'ask_followup', issue: 'I-002', item: 'K-0002', text: '年末も同じですか' },
      '2026-04-07T09:00:00.000Z',
    );
    const room = buildView(s, config, { mode: 'static', now: LATER }).issues.find((i) => i.id === 'I-002');
    expect(room?.timeline.map((m) => [m.kind, m.side, 'item' in m ? m.item : null])).toEqual([
      ['question', 'us', 'K-0002'],
      ['conclusion', 'ai', null],
      ['memo', 'me', null],
      ['reply', 'them', 'K-0002'],
      ['question', 'us', 'K-0003'],
    ]);
    expect(room?.timeline[0]).toMatchObject({ state: 'proposed', about: '祝日の締めは', from: 'A-0001' });
    expect(room?.timeline[3]).toMatchObject({
      text: '前営業日です',
      via: 'reply',
      source: 'K-0002 への返事（発注元・画面で書いた）',
    });
    expect(room?.timeline[4]).toMatchObject({ state: 'approved', by: 'human', from: 'A-0002' });
    // AI が質問に向けて書いた注意も、その論点のやり取りに時間順で入る
    const warned = value(
      applyAiOps(
        s,
        applyInputSchema.parse({ ops: [{ op: 'message', item: 'K-0003', text: '送る前に確かめて' }] }).ops,
        memoryCtx(docs, { config, now: '2026-04-08T09:00:00.000Z' }),
      ),
    ).state;
    const last = buildView(warned, config, { mode: 'static', now: LATER })
      .issues.find((i) => i.id === 'I-002')
      ?.timeline.at(-1);
    expect(last).toMatchObject({ kind: 'message', side: 'ai', item: 'K-0003', text: '送る前に確かめて' });
  });
});

describe('相手に出す文', () => {
  test('選んだ点を AI が 1 通の文にし、OK して送り、文への返事から AI が解決した点だけを振り分ける', () => {
    let s = ai(project(), [
      {
        op: 'add_item',
        issue: 'I-002',
        ref: 'p',
        text: '休日の締めは',
        party: '発注元',
        evidence: [{ path: 'spec.md', quote: '請求は月末締め' }],
      },
      { op: 'draft', item: '@p', text: '休日が月末のときの締め日を教えてください' },
    ]);
    s = person(s, { op: 'choose_drafts', issue: 'I-002', party: '発注元', chosen: ['K-0002', 'K-0003'] });
    const letter = '月末が祝日や休日にあたるときの締め日について、それぞれどのように扱えばよいか教えていただけますか。';
    s = ai(s, [{ op: 'write_letter', letter: 'L-0001', text: letter }]);
    s = person(s, { op: 'approve_letter', letter: 'L-0001' });
    const md = buildExport(s, config, '発注元', 'md');
    expect(md.count).toBe(1);
    expect(md.text).toContain(`${letter}\n\n（確認事項：K-0002・K-0003）`);
    expect(md.text).not.toContain('1. ');
    s = person(s, { op: 'mark_letter_sent', letter: 'L-0001' }, LATER);
    expect([s.items['K-0002']?.status, s.items['K-0003']?.status]).toEqual(['asking', 'asking']);
    expect(buildExport(s, config, '発注元', 'md').count).toBe(0);
    s = person(
      s,
      { op: 'reply_letter', letter: 'L-0001', text: '祝日は前営業日です。\n休日は追って連絡します。' },
      LATER,
    );
    expect(s.intakes['T-0002']).toMatchObject({ letter: 'L-0001', read: false });
    expect(buildDigest(s, config, { now: LATER })).toContain(
      'L-0001 で聞いた点：K-0002「祝日の締めは」・K-0003「休日の締めは」',
    );
    // 返事は 1 つでも、答えられたのは祝日の点だけ。休日の点は「追って」で答えになっていない（返事待ちのまま）
    s = ai(s, [
      { op: 'record_answer', item: 'K-0002', path: 'intake:T-0002', quote: '祝日は前営業日です。' },
      { op: 'record_answer', item: 'K-0003', path: 'intake:T-0002', quote: '休日は追って連絡します。', settles: false },
      { op: 'mark_read', path: 'intake:T-0002', hash: 'intake:T-0002' },
    ]);
    expect([s.items['K-0002']?.status, s.items['K-0003']?.status]).toEqual(['answered', 'asking']);
    const room = buildView(s, config, { mode: 'static', now: LATER }).issues.find((i) => i.id === 'I-002');
    expect(room?.timeline.filter((m) => m.kind === 'question').map((m) => ('item' in m ? m.item : ''))).toEqual([]);
    expect(room?.timeline.find((m) => m.kind === 'letter')).toMatchObject({
      state: 'sent',
      points: [
        { item: 'K-0002', answered: true },
        { item: 'K-0003', answered: false },
      ],
    });
    expect(room?.timeline.find((m) => m.kind === 'letter_reply')).toMatchObject({
      read: true,
      resolved: [{ item: 'K-0002', answer: 'A-0002' }],
    });
    expect(
      applyHumanOp(s, humanOpSchema.parse({ op: 'unmark_letter_sent', letter: 'L-0001' }), humanCtx({ config })).ok,
    ).toBe(false);
  });
});

describe('export', () => {
  test('確認先が同じ・未決・承認済みの案だけ。社内の文は入れず、ext があれば元の質問を添える', () => {
    let s = person(project(), { op: 'memo', issue: 'I-002', text: '社内メモ：急がない' });
    s = person(s, { op: 'approve_draft', item: 'K-0002' });
    s.items['K-0002'] = { ...(s.items['K-0002'] as NonNullable<State['items'][string]>), ext: 'BL-12' };
    const md = buildExport(s, config, '発注元', 'md');
    expect(md.count).toBe(1);
    expect(md.text).toContain('祝日が月末のときの締め日を教えてください（K-0002）（元の質問：BL-12）');
    for (const secret of [
      '社内',
      '担当が足りない',
      '前営業日に締める',
      '月末締めが前提',
      '締め日は月末でよろしいですか',
    ])
      expect(md.text).not.toContain(secret);
    const csv = buildExport(s, config, '発注元', 'csv');
    expect(csv.text.split('\r\n')[1]).toBe('I-002,祝日の扱い,K-0002,BL-12,祝日が月末のときの締め日を教えてください');
    expect(buildExport(s, config, '別の会社', 'md').count).toBe(0);
  });
});

describe('digest', () => {
  test('AI の番：人からの依頼（論点・全体）と、深掘りしていない回答の原文を出す', () => {
    let s = answered(project(), 'K-0002', '祝日のときは前営業日です');
    s = person(s, { op: 'ask_ai', issue: 'I-003', text: 'この様式はだれが決める？' });
    s = person(s, { op: 'ask_ai', issue: null, item: null, text: '全体を見直して' });
    const digest = buildDigest(s, config, { now: NOW });
    expect(digest).toContain('A-0002（K-0002「祝日の締めは」への回答・I-002）：「祝日のときは前営業日です」');
    expect(digest).toContain('### 人からの依頼');
    expect(digest).toContain('- Q-0001（I-003「請求書の様式」）：「この様式はだれが決める？」');
    expect(digest).toContain('- Q-0002（案件の全体）：「全体を見直して」');
    expect(digest).toContain('まだ無い。書く');
  });

  test('深掘りしていない回答は、digest と status（unexploredAnswers）で同じ数。閉じた論点の分は数えない', () => {
    let s = answered(project(), 'K-0002', '祝日のときは前営業日です');
    s = answered(s, 'K-0001', '月末は営業日でなくてもよい', LATER);
    // 統合で閉じた論点に、深掘りしていない回答が残った状態（作り物）
    const closed = s.issues['I-001'];
    if (closed) closed.status = 'closed';
    expect(unexploredAnswers(s).map((a) => a.id)).toEqual(['A-0002']);
    expect(buildDigest(s, config, { now: NOW })).toContain('- 深掘りしていない回答：1');
  });

  test('前の版で別案を頼まれた（rejected）質問の案は、前の案と「こうしてほしい」を AI の番に出す', () => {
    const s = project();
    const item = s.items['K-0002'];
    if (item?.draft) item.draft = { ...item.draft, state: 'rejected', reason: '選択肢をつけて' };
    expect(buildDigest(s, config, { now: NOW })).toContain(
      '- K-0002（I-002「祝日の扱い」・発注元）：前の案「祝日が月末のときの締め日を教えてください」（こうしてほしい：選択肢をつけて）',
    );
  });
});
