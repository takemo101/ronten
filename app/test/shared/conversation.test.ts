// AI との会話のクリア（clear_ai・unclear_ai）：区切った問いと答えは「前の会話」（cleared）になり、AI の digest・show・status に出ず、
// まだ答えていない問いにも答えない。メモは区切らない。区切りより後の問いは今の会話。元に戻すと前の区切りへ。
// ホストに写す状態（hostCopyOf）からは、AI との会話を外す。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import {
  buildDigest,
  buildView,
  checkState,
  conversationKey,
  hostCopyOf,
  type State,
  showRecord,
  statusCounts,
} from '../../src/shared';
import { ai, errorsOf, human, LATER, memoryMaterials, noMaterials, seeded, testConfig, tryHuman } from './support';

const config = testConfig();
const view = (s: State) => buildView(s, config, { mode: 'static', now: LATER, materials: noMaterials });
const digest = (s: State) => buildDigest(s, config, { now: LATER, materials: noMaterials });
const ask = (s: State, text: string, place: { thread?: string; issue?: string } = {}) =>
  human(s, { op: 'ask_ai', thread: place.thread ?? null, issue: place.issue ?? null, text });
const clear = (s: State, place: { thread?: string; issue?: string } = {}) =>
  human(s, { op: 'clear_ai', thread: place.thread ?? null, issue: place.issue ?? null, material: null });

/** 見本：スレッド S-001 で聞いて答えた問い・まだ答えていない問い、論点 I-001 で聞いた問い、スレッドのメモ */
function project(): State {
  let s = seeded();
  s = ask(s, 'この返事から決まったことは？', { thread: 'S-001' });
  const first = Object.values(s.messages).at(-1)?.id;
  s = ai(s, [{ op: 'note', replyTo: first, text: 'メールで送ることが決まりました。' }]);
  s = ask(s, '相手に何を聞けばいい？', { thread: 'S-001' });
  s = human(s, { op: 'memo', thread: 'S-001', issue: null, text: '課長は電話が早い' });
  return ask(s, 'この論点の結論の案を書いて', { issue: 'I-001' });
}

const idOf = (s: State, text: string): string => {
  const m = Object.values(s.messages).find((x) => x.text === text);
  if (!m) throw new Error(`${text} がありません`);
  return m.id;
};

describe('クリア（clear_ai）', () => {
  test('スレッドの問いと答えは前の会話に。メモと、ほかの会話（論点）は区切らない。AI の digest・show・status に出ない', () => {
    const before = project();
    expect(digest(before)).toContain('相手に何を聞けばいい？');
    // まだ答えていない問いは、スレッドの中（相手に何を聞けばいい？）と外（論点の問い）の両方を数える
    expect(statusCounts(before, view(before)).asks).toBe(2);
    const s = clear(before, { thread: 'S-001' });
    expect(s.aiCleared).toEqual({ [conversationKey({ thread: 'S-001', issue: null, material: null })]: s.seq.message });
    const v = view(s);
    const messages = v.threads.find((t) => t.id === 'S-001')?.messages ?? [];
    const cleared = (text: string) => messages.find((m) => m.text === text)?.cleared;
    expect(cleared('この返事から決まったことは？')).toBe(true);
    expect(cleared('メールで送ることが決まりました。')).toBe(true);
    expect(cleared('相手に何を聞けばいい？')).toBe(true);
    expect(cleared('課長は電話が早い')).toBe(false);
    expect(v.asks.find((m) => m.text === 'この論点の結論の案を書いて')?.cleared).toBe(false);

    // AI：答えていないスレッドの問いは、もう問いに出ない（論点の問いは出る）。show のスレッドにも出さない（メモは出す）
    const d = digest(s);
    expect(d).not.toContain('相手に何を聞けばいい？');
    expect(d).toContain('この論点の結論の案を書いて');
    const shown = showRecord(s, config, 'S-001', LATER, noMaterials);
    if (!shown.ok) throw new Error(shown.errors.join('\n'));
    expect(shown.value).not.toContain('この返事から決まったことは？');
    expect(shown.value).not.toContain('メールで送ることが決まりました。');
    expect(shown.value).toContain('課長は電話が早い');
    expect(statusCounts(s, v).asks).toBe(1);
    // 記録は残す（検査も通る）
    expect(Object.keys(s.messages)).toEqual(Object.keys(before.messages));
    expect(checkState(s, { materials: noMaterials }).ok).toBe(true);
  });

  test('区切りより後の問いは今の会話。もう一度クリアできる', () => {
    let s = clear(project(), { thread: 'S-001' });
    s = ask(s, 'もう一度聞きます', { thread: 'S-001' });
    const latest = view(s)
      .threads.find((t) => t.id === 'S-001')
      ?.messages.find((m) => m.text === 'もう一度聞きます');
    expect(latest?.cleared).toBe(false);
    expect(digest(s)).toContain('もう一度聞きます');
    s = clear(s, { thread: 'S-001' });
    expect(digest(s)).not.toContain('もう一度聞きます');
  });

  test('クリアする問いが無い・場所を 2 つ書いた・知らない場所はエラー（何も変えない）', () => {
    const s = clear(project(), { thread: 'S-001' });
    expect(errorsOf(tryHuman(s, { op: 'clear_ai', thread: 'S-001', issue: null, material: null }))).toEqual([
      expect.stringContaining('クリアする問いがありません'),
    ]);
    // 全体の会話には問いが無い（メモも数えない）
    expect(errorsOf(tryHuman(s, { op: 'clear_ai', thread: null, issue: null, material: null }))).toEqual([
      expect.stringContaining('案件の全体の AI との会話に、クリアする問いがありません'),
    ]);
    expect(errorsOf(tryHuman(s, { op: 'clear_ai', thread: 'S-001', issue: 'I-001', material: null }))).toEqual([
      expect.stringContaining('どれか 1 つ'),
    ]);
    expect(errorsOf(tryHuman(s, { op: 'clear_ai', thread: 'S-099', issue: null, material: null })).length).toBe(1);
  });

  test('クリアしてからスレッドを削除しても、show の削除したスレッドに前の会話を出さない（メモは出す）', () => {
    const s = human(clear(project(), { thread: 'S-001' }), { op: 'delete_thread', thread: 'S-001', reason: null });
    const shown = showRecord(s, config, 'S-001', LATER, noMaterials);
    if (!shown.ok) throw new Error(shown.errors.join('\n'));
    expect(shown.value).toContain('（削除した）');
    expect(shown.value).not.toContain('この返事から決まったことは？');
    expect(shown.value).not.toContain('メールで送ることが決まりました。');
    expect(shown.value).not.toContain('相手に何を聞けばいい？');
    expect(shown.value).toContain('課長は電話が早い');
  });
});

describe('クリアを元に戻す（unclear_ai）', () => {
  test('前の区切りへ戻す（null は区切り無し）。前の会話が今の会話に戻り、まだ答えていない問いはまた AI の番', () => {
    const before = project();
    const once = clear(before, { thread: 'S-001' });
    const first = once.aiCleared['thread:S-001'];
    const back = human(once, { op: 'unclear_ai', thread: 'S-001', issue: null, material: null, through: null });
    expect(back.aiCleared).toEqual({});
    expect(digest(back)).toContain('相手に何を聞けばいい？');

    const twice = clear(ask(once, 'あとの問い', { thread: 'S-001' }), { thread: 'S-001' });
    const undone = human(twice, { op: 'unclear_ai', thread: 'S-001', issue: null, material: null, through: first });
    expect(undone.aiCleared['thread:S-001']).toBe(first);
    expect(digest(undone)).toContain('あとの問い');
    expect(digest(undone)).not.toContain('相手に何を聞けばいい？');
  });

  test('クリアしていない会話・今の区切りより後へは戻せない', () => {
    const s = project();
    expect(
      errorsOf(tryHuman(s, { op: 'unclear_ai', thread: 'S-001', issue: null, material: null, through: null })),
    ).toEqual([expect.stringContaining('クリアしていません')]);
    const once = clear(s, { thread: 'S-001' });
    const now = once.aiCleared['thread:S-001'] ?? 0;
    expect(
      errorsOf(tryHuman(once, { op: 'unclear_ai', thread: 'S-001', issue: null, material: null, through: now })),
    ).toEqual([expect.stringContaining('今の区切り')]);
  });
});

describe('ホストに写す状態（hostCopyOf）', () => {
  test('AI との問いと答え・受信箱の会話の op・区切りを外す。メモ・発言は残し、外したものを指す参照も外す。採番は変えない', () => {
    let s = clear(project(), { thread: 'S-001' });
    const answer = idOf(s, 'メールで送ることが決まりました。');
    s = ai(s, [
      {
        op: 'add_material',
        kind: 'summary',
        title: '連絡手段の整理',
        issues: ['I-001'],
        from: { note: 'AI の答えから' },
        basis: { messages: [answer, 'M-0001'] },
        text: '# 整理\n\nメールで送る。',
      },
    ]);
    const { state: copy, conversationBasis } = hostCopyOf(s);
    expect(conversationBasis).toEqual({ 'A-001': 1 });
    const kinds = Object.values(copy.messages).map((m) => m.kind);
    expect(kinds).not.toContain('ask');
    expect(Object.keys(copy.messages)).not.toContain(answer);
    expect(Object.values(copy.messages).map((m) => m.text)).toContain('課長は電話が早い');
    expect(copy.materials['A-001']?.basis.messages).toEqual(['M-0001']);
    expect(copy.inbox.map((e) => e.op.op)).not.toEqual(expect.arrayContaining(['ask_ai']));
    expect(copy.inbox.map((e) => e.op.op)).not.toEqual(expect.arrayContaining(['clear_ai']));
    expect(copy.inbox.map((e) => e.op.op)).toEqual(expect.arrayContaining(['memo']));
    expect(copy.aiCleared).toEqual({});
    expect(copy.seq).toEqual(s.seq);
    // 写しの参照はそろう
    expect(checkState(copy, { materials: memoryMaterials(new Map([['A-001', '# 整理\n\nメールで送る。']])) }).ok).toBe(
      true,
    );
    // 手元の状態は変えない
    expect(Object.values(s.messages).some((m) => m.kind === 'ask')).toBe(true);
  });

  test('AI との会話だけをもとにしたまとめ：写しでは、もとにしたものを「AI との会話 n 件（ホストには出さない）」と示す', () => {
    let s = project();
    const answer = idOf(s, 'メールで送ることが決まりました。');
    const question = idOf(s, 'この返事から決まったことは？');
    s = ai(s, [
      {
        op: 'add_material',
        kind: 'summary',
        title: '会話の整理',
        issues: ['I-001'],
        from: { note: 'AI の答えから' },
        basis: { messages: [question, answer] },
        text: '# 整理',
      },
    ]);
    const { state: copy, conversationBasis } = hostCopyOf(s);
    expect(copy.materials['A-001']?.basis.messages).toEqual([]);
    expect(conversationBasis).toEqual({ 'A-001': 2 });
    const materials = memoryMaterials(new Map([['A-001', '# 整理']]));
    // 手元の view は 0。写しの view は数を持つ
    expect(view(s).materials[0]?.conversationBasis).toBe(0);
    const hostView = buildView(copy, config, { mode: 'host', now: LATER, materials, conversationBasis });
    expect(hostView.materials[0]?.conversationBasis).toBe(2);
    // show（MCP）は会話の数を示し、check は「もとにしたものがありません」と言わない
    const shown = showRecord(copy, config, 'A-001', LATER, materials, conversationBasis);
    expect(shown.ok && shown.value).toContain('- AI との会話 2 件（ホストには出さない）');
    const checked = checkState(copy, { materials, conversationBasis });
    expect(checked.ok && checked.value.warnings.join('\n')).not.toContain('もとにしたものがありません');
    expect(checkState(copy, { materials }).ok && checkState(copy, { materials })).toMatchObject({
      value: { warnings: expect.arrayContaining([expect.stringContaining('もとにしたものがありません')]) },
    });
  });
});
