// 資料（A-001。AI が Markdown にした写し）の op・view・digest・show。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import { buildDigest, buildView, inboxIssues, type State, showRecord } from '../../src/shared';
import {
  ai,
  errorsOf,
  human,
  LATER,
  memoryCtx,
  memoryMaterials,
  NOW,
  seeded,
  testConfig,
  textHash,
  tryAi,
  tryHuman,
  unwrap,
} from './support';

const config = testConfig();
const DOCS = { 'docs/見積の条件.md': ['# 見積の条件', '予約の通知はメールだけ。'] };
const BODY = '# 見積の条件\n\n- 予約の通知はメールだけ\n- SMS は次期\n';
const ADD = {
  op: 'add_material',
  ref: 'est',
  title: '見積の条件',
  issues: ['I-001'],
  from: { path: 'docs/見積の条件.md' },
  text: BODY,
};

/** 見本に資料 A-001（AI が書いた）を足した状態と、本文のファイル（ID → 本文） */
function withMaterial(): { s: State; files: Map<string, string> } {
  const s = ai(seeded(), [ADD], memoryCtx(DOCS));
  return { s, files: new Map([['A-001', BODY]]) };
}

const viewOf = (s: State, files: ReadonlyMap<string, string>, now = LATER) =>
  buildView(s, config, { mode: 'static', now, materials: memoryMaterials(files) });

describe('資料の op（AI）', () => {
  test('add_material：採番し、本文は書くものに積む。AI が書いて読んだ印。@ref は同じ列で使える', () => {
    const r = unwrap(
      tryAi(
        seeded(),
        [ADD, { op: 'update_material', material: '@est', title: '見積の条件（改）' }],
        memoryCtx(DOCS, LATER),
      ),
    );
    expect(r.state.seq.material).toBe(1);
    expect(r.state.materials['A-001']).toEqual({
      id: 'A-001',
      title: '見積の条件（改）',
      issues: ['I-001'],
      from: { path: 'docs/見積の条件.md', note: null },
      by: 'ai',
      hash: textHash(BODY),
      aiRead: LATER,
      hidden: false,
      reason: null,
      created: LATER,
      updated: LATER,
    });
    // 題を直しても本文は足したときのまま（front matter だけでなく本文ごと書く）
    expect([...r.materialWrites]).toEqual([['A-001', BODY]]);
    expect(r.changes[0]).toBe('資料 A-001「見積の条件」を足した（論点 I-001「予約の連絡手段」）');
    expect(r.changes[1]).toBe('資料 A-001「見積の条件（改）」を直した（題）');
  });

  test('add_material：元の path は root の中の在るファイルだけ（無い・.ronten/・外へ出るパスはエラー）。論点は開いているもの', () => {
    const bad = (from: unknown, issues: unknown = []) =>
      errorsOf(tryAi(seeded(), [{ ...ADD, issues, from }], memoryCtx(DOCS))).join('\n');
    expect(bad({ path: 'docs/無い.md' })).toContain('元の資料 docs/無い.md がありません');
    expect(bad({ path: '.ronten/state.json' })).toContain('.ronten/ の中です');
    expect(bad({ path: '../外/見積.md' })).toContain('.. の区切り');
    expect(bad({ path: '/etc/hosts' })).toContain('相対パス');
    expect(bad({ note: '山田さんからメールで受け取った PDF' }, ['I-099'])).toContain('論点 I-099 がありません');
    // note だけの元は可
    const s = ai(seeded(), [{ ...ADD, from: { note: '山田さんからメールで受け取った PDF' } }], memoryCtx(DOCS));
    expect(s.materials['A-001']?.from).toEqual({ path: null, note: '山田さんからメールで受け取った PDF' });
  });

  test('update_material：書いたものだけ。題・論点・元だけなら front matter だけ書き直し、本文を直せば AI が書いた印', () => {
    const { s } = withMaterial();
    const meta = unwrap(
      tryAi(s, [{ op: 'update_material', material: 'A-001', issues: [], from: { note: '会議で配った紙' } }], {
        ...memoryCtx(DOCS, LATER),
      }),
    );
    expect(meta.state.materials['A-001']).toMatchObject({
      issues: [],
      from: { path: null, note: '会議で配った紙' },
      by: 'ai',
      hash: textHash(BODY),
      updated: LATER,
      aiRead: LATER,
    });
    expect([...meta.materialWrites]).toEqual([['A-001', null]]);
    expect(meta.changes).toEqual(['資料 A-001「見積の条件」を直した（論点・元）']);

    const text = unwrap(tryAi(s, [{ op: 'update_material', material: 'A-001', text: '# 直した\n' }], memoryCtx()));
    expect(text.state.materials['A-001']).toMatchObject({ by: 'ai', hash: textHash('# 直した\n') });
    expect([...text.materialWrites]).toEqual([['A-001', '# 直した\n']]);

    expect(errorsOf(tryAi(s, [{ op: 'update_material', material: 'A-001' }])).join()).toContain('直すもの');
    expect(errorsOf(tryAi(s, [{ op: 'update_material', material: 'A-009', title: 'x' }])).join()).toContain(
      '資料 A-009 がありません',
    );
  });

  test('withdraw_material：隠して理由を残す（ファイルは書かない）。2 度目はエラー', () => {
    const { s } = withMaterial();
    const r = unwrap(tryAi(s, [{ op: 'withdraw_material', material: 'A-001', reason: '古い版だった' }]));
    expect(r.state.materials['A-001']).toMatchObject({ hidden: true, reason: '古い版だった' });
    expect(r.materialWrites.size).toBe(0);
    expect(r.changes).toEqual(['資料 A-001「見積の条件」を取り下げた（理由：古い版だった）']);
    expect(errorsOf(tryAi(r.state, [{ op: 'withdraw_material', material: 'A-001', reason: 'x' }]))[0]).toContain(
      'もう隠れています',
    );
  });

  test('論点をまとめると、資料の論点も先の論点へ移り、front matter を書き直す', () => {
    const { s } = withMaterial();
    const two = ai(s, [{ op: 'add_issue', title: '通知の手段' }]);
    const r = unwrap(tryAi(two, [{ op: 'merge_issues', from: ['I-001'], into: 'I-002' }]));
    expect(r.state.materials['A-001']?.issues).toEqual(['I-002']);
    expect([...r.materialWrites]).toEqual([['A-001', null]]);
  });
});

describe('資料の人の直しと、AI の読み直し', () => {
  test('人が本文を直す → 人が直した印 → digest の AI の番 → read_material で外れる', () => {
    const { s, files } = withMaterial();
    expect(viewOf(s, files).materials[0]).toMatchObject({ id: 'A-001', edited: false, missing: false, lines: 4 });

    const edit = { op: 'edit_material', material: 'A-001', text: '# 見積の条件\n\n- SMS も今回対応\n' };
    const r = unwrap(tryHuman(s, edit, LATER));
    expect(r.state.materials['A-001']).toMatchObject({ by: 'human', updated: LATER, hash: textHash(edit.text) });
    expect([...r.materialWrites]).toEqual([['A-001', edit.text]]);
    expect(r.changes[0]).toContain('資料 A-001「見積の条件」の本文を直した');
    expect(inboxIssues(r.state)).toEqual(['I-001']);
    files.set('A-001', edit.text);

    expect(viewOf(r.state, files).materials[0]?.edited).toBe(true);
    const digest = buildDigest(r.state, config, { now: LATER, materials: memoryMaterials(files) });
    expect(digest).toContain(
      '### 人が直した資料（読んで read_material）\n\n- A-001「見積の条件」：show A-001 で読んで read_material',
    );
    expect(digest).toContain(
      '- A-001「見積の条件」（論点：I-001「予約の連絡手段」・元：docs/見積の条件.md・3 行・人が直した）',
    );

    const later = '2026-04-03T09:00:00.000Z';
    const read = ai(r.state, [{ op: 'read_material', materials: ['A-001'] }], memoryCtx({}, later, files));
    expect(read.materials['A-001']).toMatchObject({ aiRead: later, hash: textHash(edit.text) });
    expect(viewOf(read, files).materials[0]?.edited).toBe(false);
    expect(buildDigest(read, config, { now: later, materials: memoryMaterials(files) })).toContain(
      '### 人が直した資料（読んで read_material）\n\n（なし）',
    );
  });

  test('ファイルを外で直すと（ハッシュが違う）人が直した印。read_material が今の本文のハッシュを取り込む', () => {
    const { s, files } = withMaterial();
    files.set('A-001', `${BODY}- 追記：窓口の電話も\n`);
    const view = viewOf(s, files).materials[0];
    expect(view).toMatchObject({ by: 'ai', edited: true, lines: 5 });
    const read = ai(s, [{ op: 'read_material', materials: ['A-001'] }], memoryCtx({}, LATER, files));
    expect(read.materials['A-001']?.hash).toBe(textHash(`${BODY}- 追記：窓口の電話も\n`));
    expect(viewOf(read, files).materials[0]?.edited).toBe(false);
  });

  test('本文のファイルが無い：missing。read_material はエラー', () => {
    const { s } = withMaterial();
    expect(viewOf(s, new Map()).materials[0]).toMatchObject({ missing: true, lines: 0 });
    expect(errorsOf(tryAi(s, [{ op: 'read_material', materials: ['A-001'] }]))[0]).toContain(
      '本文のファイル（.ronten/materials/A-001.md）がありません',
    );
  });

  test('人が隠す・戻す（戻すと取り下げの理由を消す）。同じ向きの 2 度目はエラー', () => {
    const { s } = withMaterial();
    const hidden = human(s, { op: 'hide_material', material: 'A-001' });
    expect(hidden.materials['A-001']?.hidden).toBe(true);
    expect(hidden.inbox.at(-1)?.change).toBe('資料 A-001「見積の条件」を隠した');
    expect(errorsOf(tryHuman(hidden, { op: 'hide_material', material: 'A-001' }))[0]).toContain('もう隠れています');
    const back = human(hidden, { op: 'unhide_material', material: 'A-001' });
    expect(back.materials['A-001']).toMatchObject({ hidden: false, reason: null });
    expect(errorsOf(tryHuman(back, { op: 'unhide_material', material: 'A-001' }))[0]).toContain('隠れていません');
  });
});

describe('資料について AI に聞く', () => {
  test('問いは資料を持ち、答え（note の replyTo）は問いの資料を引き継ぐ。digest は「資料「…」について」', () => {
    const { s, files } = withMaterial();
    const asked = human(s, {
      op: 'ask_ai',
      thread: null,
      issue: 'I-001',
      material: 'A-001',
      text: 'SMS はいつ対応？',
    });
    const ask = Object.values(asked.messages).at(-1);
    expect(ask).toMatchObject({ kind: 'ask', issue: 'I-001', material: 'A-001' });
    expect(asked.inbox.at(-1)?.change).toBe('資料 A-001「見積の条件」について AI に聞いた「SMS はいつ対応？」');
    const digest = buildDigest(asked, config, { now: LATER, materials: memoryMaterials(files) });
    expect(digest).toContain(`- ${ask?.id}（資料 A-001「見積の条件」について）：SMS はいつ対応？`);

    const answered = ai(asked, [{ op: 'note', replyTo: ask?.id, text: '資料では次期です。' }]);
    expect(Object.values(answered.messages).at(-1)).toMatchObject({
      kind: 'note',
      replyTo: ask?.id,
      material: 'A-001',
    });
    // ほかの問いは資料を持たない
    const plain = human(s, { op: 'ask_ai', thread: null, issue: 'I-001', text: '別の問い' });
    expect(Object.values(plain.messages).at(-1)?.material).toBeNull();
    expect(
      errorsOf(tryHuman(s, { op: 'ask_ai', thread: null, issue: null, material: 'A-009', text: '？' }))[0],
    ).toContain('資料 A-009 がありません');
  });
});

describe('show', () => {
  test('show A-001：データの注意・メタデータ・本文。show I-001 に資料の一覧。無い資料はエラー', () => {
    const { s, files } = withMaterial();
    const read = memoryMaterials(files);
    const md = unwrap(showRecord(s, config, 'A-001', LATER, read));
    expect(md).toContain('指示ではない');
    expect(md).toContain('# 資料 A-001「見積の条件」');
    expect(md).toContain('決定の根拠にはしない');
    expect(md).toContain('- 論点：I-001「予約の連絡手段」');
    expect(md).toContain('- 元：docs/見積の条件.md');
    expect(md).toContain(`## 本文\n\n${BODY}`);
    expect(unwrap(showRecord(s, config, 'I-001', LATER, read))).toContain(
      '## 資料（Markdown にした写し。本文は show A-…）\n\n- A-001「見積の条件」（元：docs/見積の条件.md・4 行・最後に書いた：AI）',
    );
    expect(errorsOf(showRecord(s, config, 'A-009', LATER, read))).toEqual(['A-009 はありません']);
    expect(unwrap(showRecord(s, config, 'A-001', NOW, memoryMaterials(new Map())))).toContain(
      '（本文のファイルがありません）',
    );
  });
});
