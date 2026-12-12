// 論点の関連：付ける・外す（AI・人）、まとめたときの付け替え、画面の向き、digest と show。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import { buildDigest, buildView, inboxIssues, issueId, type State, showRecord } from '../../src/shared';
import { ai, errorsOf, human, LATER, NOW, noMaterials, seeded, testConfig, tryAi, tryHuman, unwrap } from './support';

const config = testConfig();

/** 見本に論点を 3 つ足す：I-002「上限冊数」・I-003「延滞」・I-004「窓口の受け取り」 */
const issues = (): State =>
  ai(seeded(), [
    { op: 'add_issue', title: '予約の上限冊数', chapter: '予約' },
    { op: 'add_issue', title: '延滞中の予約', chapter: '予約' },
    { op: 'add_issue', title: '窓口での受け取り', chapter: null },
  ]);

const linkOp = (issue: string, to: string, type: string, note: string) => ({ op: 'link', issue, to, type, note });

const linksOf = (s: State, id: string) => {
  const issue = buildView(s, config, { mode: 'static', now: LATER }).issues.find((i) => i.id === id);
  if (!issue) throw new Error(`${id} がありません`);
  return issue.links.map((l) => [l.dir, l.issue, l.type]);
};

describe('関連を付ける（link）', () => {
  test('論点から論点へ付ける。同じ相手・同じ種類は理由を直す。違う種類は別に持つ。並びは相手の ID・種類の順', () => {
    const s = issues();
    const r = unwrap(
      tryAi(s, [
        linkOp('I-001', 'I-003', 'relates', '延滞の扱いで連絡の文面が変わる'),
        linkOp('I-001', 'I-002', 'premise', '上限が決まらないと連絡の件数が決まらない'),
      ]),
    );
    expect(r.state.issues['I-001']?.links).toEqual([
      { to: 'I-002', type: 'premise', note: '上限が決まらないと連絡の件数が決まらない', at: NOW },
      { to: 'I-003', type: 'relates', note: '延滞の扱いで連絡の文面が変わる', at: NOW },
    ]);
    expect(r.changes[1]).toBe(
      'I-001「予約の連絡手段」から I-002「予約の上限冊数」への関連（前提）を付けた：「上限が決まらないと連絡の件数が決まらない」',
    );
    const again = unwrap(
      tryAi(r.state, [
        linkOp('I-001', 'I-002', 'premise', '上限で連絡の回数が変わる'),
        linkOp('I-001', 'I-002', 'relates', '同じ章'),
      ]),
    );
    expect(again.state.issues['I-001']?.links.map((l) => [l.to, l.type, l.note])).toEqual([
      ['I-002', 'relates', '同じ章'],
      ['I-002', 'premise', '上限で連絡の回数が変わる'],
      ['I-003', 'relates', '延滞の扱いで連絡の文面が変わる'],
    ]);
    expect(again.changes[0]).toContain('への関連（前提）の理由を直した');
  });

  test('同じ列で足した論点を @ref で指せる', () => {
    const s = ai(seeded(), [
      { op: 'add_issue', ref: 'limit', title: '予約の上限冊数', chapter: '予約' },
      linkOp('@limit', 'I-001', 'supersedes', '連絡の話を上限の論点で引き継ぐ'),
    ]);
    expect(s.issues['I-002']?.links.map((l) => [l.to, l.type])).toEqual([['I-001', 'supersedes']]);
  });

  test('自分自身・無い論点・閉じた論点へはエラー。1 つでも失敗すれば状態は変わらない', () => {
    const s = ai(issues(), [{ op: 'merge_issues', from: ['I-004'], into: 'I-003' }]);
    const before = structuredClone(s);
    const errors = errorsOf(
      tryAi(s, [
        linkOp('I-001', 'I-002', 'relates', '先に付ける'),
        linkOp('I-001', 'I-001', 'relates', '自分'),
        linkOp('I-001', 'I-099', 'relates', '無い'),
        linkOp('I-004', 'I-001', 'relates', '閉じた'),
      ]),
    );
    expect(errors).toEqual([
      'ops[1]（link）：I-001 から自分自身へは関連を付けられません',
      'ops[2]（link）：論点 I-099 がありません',
      'ops[3]（link）：論点 I-004 は I-003 にまとめられて閉じています',
    ]);
    expect(s).toEqual(before);
  });
});

describe('関連を外す（AI の unlink・人の unlink）', () => {
  const linked = (): State =>
    ai(issues(), [
      linkOp('I-001', 'I-002', 'premise', '上限が先'),
      linkOp('I-001', 'I-002', 'relates', '同じ章'),
      linkOp('I-003', 'I-001', 'relates', '延滞の連絡'),
    ]);

  test('AI はその組の関連（すべての種類）を外し、理由を変更の文に残す', () => {
    const r = unwrap(
      tryAi(linked(), [{ op: 'unlink', issue: 'I-001', to: 'I-002', reason: '上限は連絡と関係しなかった' }]),
    );
    expect(r.state.issues['I-001']?.links).toEqual([]);
    expect(r.changes).toEqual([
      'I-001「予約の連絡手段」から I-002「予約の上限冊数」への関連（関連・前提）を外した（理由：上限は連絡と関係しなかった）',
    ]);
  });

  test('その組の関連が無ければエラー（向きが逆の関連があれば、そう案内する）。状態は変わらない', () => {
    const s = linked();
    const before = structuredClone(s);
    expect(errorsOf(tryAi(s, [{ op: 'unlink', issue: 'I-001', to: 'I-003', reason: '理由' }]))).toEqual([
      'ops[0]（unlink）：I-001 から I-003 への関連はありません（I-003 から I-001 への関連はあります）',
    ]);
    expect(errorsOf(tryAi(s, [{ op: 'unlink', issue: 'I-002', to: 'I-004', reason: '理由' }]))[0]).toContain(
      'I-002 から I-004 への関連はありません',
    );
    expect(s).toEqual(before);
  });

  test('人が外すと、すぐ反映し、受信箱に変更の文を積む。経緯の論点は両方', () => {
    const r = unwrap(tryHuman(linked(), { op: 'unlink', issue: 'I-003', to: 'I-001' }, LATER));
    expect(r.state.issues['I-003']?.links).toEqual([]);
    expect(r.state.issues['I-003']?.updated).toBe(LATER);
    expect(r.state.inbox.map((e) => e.change)).toEqual([
      'I-003「延滞中の予約」から I-001「予約の連絡手段」への関連を外した',
    ]);
    expect(inboxIssues(r.state)).toEqual(['I-001', 'I-003']);
  });

  test('人が外す関連が無ければエラーで、受信箱にも積まない', () => {
    const s = linked();
    expect(errorsOf(tryHuman(s, { op: 'unlink', issue: 'I-002', to: 'I-001' }))[0]).toContain(
      'I-002 から I-001 への関連はありません（I-001 から I-002 への関連はあります）',
    );
    expect(errorsOf(tryHuman(s, { op: 'unlink', issue: 'I-001', to: 'I-001' }))).toEqual([
      'I-001 から自分自身へは関連を付けられません',
    ]);
    expect(s.inbox).toEqual([]);
  });
});

describe('論点をまとめたときの付け替え（merge_issues）', () => {
  test('まとめた論点の関連は先へ移し（先自身への関連は捨てる）、ほかの論点からの関連は先へ付け替える（重なりは 1 つ）', () => {
    const s = ai(issues(), [
      linkOp('I-004', 'I-001', 'relates', '受け取りの連絡'),
      linkOp('I-004', 'I-003', 'premise', '延滞なら受け取れない'),
      linkOp('I-004', 'I-002', 'supersedes', '受け取りで上限を数える'),
      linkOp('I-003', 'I-002', 'premise', '延滞は上限に数えるか'),
      linkOp('I-001', 'I-004', 'relates', '窓口でも連絡する'),
      linkOp('I-001', 'I-003', 'relates', '延滞の連絡'),
      linkOp('I-002', 'I-004', 'premise', '窓口の数え方'),
    ]);
    const merged = ai(s, [{ op: 'merge_issues', from: ['I-004'], into: 'I-003' }]);
    expect(merged.issues['I-004']?.links).toEqual([]);
    // I-004 → I-003 は I-003 自身への関連になるので捨てる。I-003 にあった I-002 への前提はそのまま（重ねない）
    expect(merged.issues['I-003']?.links.map((l) => [l.to, l.type, l.note])).toEqual([
      ['I-001', 'relates', '受け取りの連絡'],
      ['I-002', 'premise', '延滞は上限に数えるか'],
      ['I-002', 'supersedes', '受け取りで上限を数える'],
    ]);
    // I-001 → I-004 は I-001 → I-003 に付け替え、もとからあった I-001 → I-003（関連）と重なるので 1 つ
    expect(merged.issues['I-001']?.links.map((l) => [l.to, l.type, l.note])).toEqual([
      ['I-003', 'relates', '延滞の連絡'],
    ]);
    expect(merged.issues['I-002']?.links.map((l) => [l.to, l.type])).toEqual([['I-003', 'premise']]);
  });
});

describe('画面の関連（ViewIssue.links）', () => {
  test('出る向きは保存したもの、入る向きはほかの論点から。相手の ID の順で、同じ相手は出る向きが先', () => {
    const s = ai(issues(), [
      linkOp('I-001', 'I-003', 'relates', '延滞の連絡'),
      linkOp('I-003', 'I-001', 'premise', '連絡手段が先'),
      linkOp('I-002', 'I-001', 'supersedes', '上限で引き継ぐ'),
    ]);
    expect(linksOf(s, 'I-001')).toEqual([
      ['in', 'I-002', 'supersedes'],
      ['out', 'I-003', 'relates'],
      ['in', 'I-003', 'premise'],
    ]);
    const view = buildView(s, config, { mode: 'static', now: LATER });
    expect(view.issues.find((i) => i.id === 'I-002')?.links).toEqual([
      { type: 'supersedes', dir: 'out', issue: 'I-001', title: '予約の連絡手段', note: '上限で引き継ぐ' },
    ]);
    expect(linksOf(s, 'I-004')).toEqual([]);
  });

  test('閉じた論点への関連は、まとめた先に読み替える。自分自身への読み替えは捨て、重なりは 1 つ', () => {
    const merged = ai(issues(), [{ op: 'merge_issues', from: ['I-004'], into: 'I-003' }]);
    // 保存した関連が閉じた論点を指していても（前の版の名残など）、画面はまとめた先に読み替える
    const s = structuredClone(merged);
    const i1 = s.issues['I-001'];
    const i3 = s.issues['I-003'];
    if (!i1 || !i3) throw new Error('論点がありません');
    i1.links = [
      { to: issueId(3), type: 'relates', note: '延滞の連絡', at: NOW },
      { to: issueId(4), type: 'relates', note: '窓口の連絡', at: NOW },
    ];
    i3.links = [{ to: issueId(4), type: 'relates', note: '自分にまとめた', at: NOW }];
    expect(linksOf(s, 'I-001')).toEqual([['out', 'I-003', 'relates']]);
    expect(linksOf(s, 'I-003')).toEqual([['in', 'I-001', 'relates']]);
  });
});

describe('digest と show の関連', () => {
  test('digest の論点の節に 1 行、show の論点に「関係する論点」', () => {
    const s = ai(issues(), [
      linkOp('I-001', 'I-002', 'premise', '上限が先'),
      linkOp('I-003', 'I-001', 'relates', '延滞の連絡'),
    ]);
    expect(buildDigest(s, config, { now: LATER, materials: noMaterials })).toContain(
      '- 関連：I-002「予約の上限冊数」（前提）・I-003「延滞中の予約」（関連・相手から）',
    );
    const md = unwrap(showRecord(s, config, 'I-001', LATER, noMaterials));
    expect(md).toContain('## 関係する論点');
    expect(md).toContain('- I-002「予約の上限冊数」（前提・この論点から）：上限が先');
    expect(md).toContain('- I-003「延滞中の予約」（関連・相手から）：延滞の連絡');
    expect(unwrap(showRecord(s, config, 'I-004', LATER, noMaterials))).toContain('## 関係する論点\n\n（なし）');
  });

  test('人が外したあとは digest にも出ない', () => {
    const s = human(ai(issues(), [linkOp('I-001', 'I-002', 'premise', '上限が先')]), {
      op: 'unlink',
      issue: 'I-001',
      to: 'I-002',
    });
    expect(buildDigest(s, config, { now: LATER, materials: noMaterials })).not.toContain('- 関連：');
  });
});
