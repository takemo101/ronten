// 人のメモ（memo）：スレッド・論点に残す人の覚え書き。AI の番にしない・AI は取り下げない・書き出しに入れない。
import { describe, expect, test } from 'vitest';
import { buildDigest, buildReport, buildView, type ReportAudience, sendInbox, showRecord } from '../../src/shared';
import { ai, errorsOf, human, LATER, NOW, noMaterials, seeded, testConfig, tryAi, tryHuman, unwrap } from './support';

const config = testConfig();
const THREAD_MEMO = '山田さんは電話のほうが話が早い。';
const ISSUE_MEMO = 'SMS の費用は来期の予算で見る。';

/** 見本に、スレッドのメモと論点のメモを 1 つずつ */
function withMemos() {
  let s = human(seeded(), { op: 'memo', thread: 'S-001', issue: null, text: THREAD_MEMO });
  s = human(s, { op: 'memo', thread: null, issue: 'I-001', text: ISSUE_MEMO }, LATER);
  return s;
}

describe('メモを残す（人の memo）', () => {
  test('スレッドのメモは論点がスレッドの論点、論点のメモはスレッドの外。あなたの覚え書きで、受信箱に文を積む', () => {
    const s = withMemos();
    expect(s.messages['M-0002']).toMatchObject({
      thread: 'S-001',
      issue: 'I-001',
      kind: 'memo',
      by: 'P-001',
      author: 'human',
      at: NOW,
      text: THREAD_MEMO,
    });
    expect(s.messages['M-0003']).toMatchObject({ thread: null, issue: 'I-001', kind: 'memo', at: LATER });
    expect(s.inbox.map((e) => e.change)).toEqual([
      'S-001「予約の連絡はメールか」にメモを残した「山田さんは電話のほうが話が早い。」',
      'I-001「予約の連絡手段」にメモを残した「SMS の費用は来期の予算で見る。」',
    ]);
  });

  test('スレッドも論点も無い・無いスレッド・閉じた論点はエラーで、何も書かない', () => {
    let s = ai(seeded(), [
      { op: 'add_issue', ref: 'b', title: 'まとめる論点' },
      { op: 'merge_issues', from: ['I-002'], into: 'I-001' },
    ]);
    const before = structuredClone(s);
    expect(errorsOf(tryHuman(s, { op: 'memo', thread: null, issue: null, text: 'どこにも' }))[0]).toContain(
      'thread か issue が要ります',
    );
    expect(errorsOf(tryHuman(s, { op: 'memo', thread: 'S-009', issue: null, text: '無い' }))).toEqual([
      'スレッド S-009 がありません',
    ]);
    expect(errorsOf(tryHuman(s, { op: 'memo', thread: null, issue: 'I-002', text: '閉じた' }))[0]).toContain(
      '閉じています',
    );
    expect(s).toEqual(before);
    s = human(s, { op: 'memo', thread: null, issue: 'I-001', text: '開いた論点には残せる' });
    expect(s.inbox).toHaveLength(1);
  });

  test('AI の番にしない：AI が読んでいないメッセージにも、人からの問いにも入らない。digest の人の往復には文が出る', () => {
    const s0 = ai(seeded(), [{ op: 'reviewed', threads: ['S-001'] }]);
    const s = human(s0, { op: 'memo', thread: 'S-001', issue: null, text: THREAD_MEMO }, LATER);
    const view = buildView(s, config, { mode: 'static', now: LATER });
    expect(view.threads[0]?.unread).toBe(false);
    const sent = unwrap(sendInbox(s, undefined, LATER));
    const md = buildDigest(sent.state, config, { now: LATER, rounds: [sent.round], materials: noMaterials });
    expect(md).toContain('  - S-001「予約の連絡はメールか」にメモを残した「山田さんは電話のほうが話が早い。」');
    expect(md).toMatch(/## 2\. 人からの問い[^\n]*\n\n（なし）/u);
    expect(md).toMatch(/### AI が読んでいないメッセージのあるスレッド\n\n（なし）/u);
  });

  test('AI はメモを取り下げられない。人は隠して戻せる', () => {
    const s = withMemos();
    expect(errorsOf(tryAi(s, [{ op: 'withdraw_message', message: 'M-0002', reason: '古い' }]))[0]).toContain(
      '人のメモ',
    );
    const hidden = human(s, { op: 'hide_message', message: 'M-0003' });
    expect(hidden.messages['M-0003']?.hidden).toBe(true);
    expect(hidden.inbox.at(-1)?.change).toBe('I-001「予約の連絡手段」のメモ「SMS の費用は来期の予算で見る。」を隠した');
    expect(human(hidden, { op: 'unhide_message', message: 'M-0003' }).messages['M-0003']?.hidden).toBe(false);
  });

  test('show のスレッド・論点にメモが出る（メモ・あなた）。論点の問いと答えの節には入れない', () => {
    const s = withMemos();
    const thread = unwrap(showRecord(s, config, 'S-001', LATER, noMaterials));
    expect(thread).toContain(`- M-0002 メモ・私（社内）・${NOW}\n  ${THREAD_MEMO}`);
    const issue = unwrap(showRecord(s, config, 'I-001', LATER, noMaterials));
    expect(issue).toContain(`## メモ（人の覚え書き）\n\n- M-0003 メモ・私（社内）・${LATER}\n  ${ISSUE_MEMO}`);
    expect(issue).not.toContain('## AI との問いと答え');
  });

  test.each<ReportAudience>(['team', 'client', 'ai'])('書き出し（%s）にメモを入れない', (audience) => {
    const s = ai(withMemos(), [
      {
        op: 'propose_decision',
        thread: 'S-001',
        message: 'M-0001',
        text: '予約の連絡はメールで送る',
        agreed: ['山田'],
      },
    ]);
    const done = human(s, { op: 'confirm_decision', decision: 'D-0001' });
    const md = buildReport(done, config, { now: LATER, audience });
    expect(md).toContain('予約の連絡はメールで送る');
    expect(md).not.toContain(THREAD_MEMO);
    expect(md).not.toContain(ISSUE_MEMO);
  });
});
