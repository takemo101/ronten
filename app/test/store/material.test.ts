// 資料（A-001）の本文のファイル `.ronten/materials/<ID>.md`：書く順・失敗で何も書かない・外での直し・人の直しと読み直し。
// 内容はすべて作り物。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { applyInputSchema, humanOpSchema, type State } from '../../src/shared';
import { bodyOf } from '../../src/store/materials';
import {
  applyAi,
  applyHuman,
  checkProject,
  projectView,
  pullHumanRounds,
  readProject,
  scanProject,
} from '../../src/store/project';
import { fixedClock, makeProject, tempDir, writeFile } from '../support/project';

const BODY = '# 見積の条件\n\n| 項目 | 条件 |\n| --- | --- |\n| 通知 | メールだけ |\n';

const input = (ops: unknown[]) => applyInputSchema.parse({ ops });

async function ok<T>(p: Promise<{ ok: true; value: T } | { ok: false; errors: readonly string[] }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

function stateOf(root: string, now: string): State {
  const r = readProject(root, now);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value.state;
}

const fileOf = (root: string, id = 'A-001') => path.join(root, '.ronten', 'materials', `${id}.md`);

function materialView(root: string, now: string) {
  const data = readProject(root, now);
  if (!data.ok) throw new Error(data.errors.join('\n'));
  const view = projectView(root, data.value, 'live', now);
  if (!view.ok) throw new Error(view.errors.join('\n'));
  return view.value.materials;
}

/** 論点 1 つと、元のファイルから作った資料 A-001 */
async function seeded() {
  const clock = fixedClock();
  const root = makeProject({ 'docs/見積.md': '見積の条件：通知はメールだけ。\n' });
  await ok(scanProject(root, clock));
  await ok(
    applyAi(
      root,
      input([
        { op: 'add_issue', ref: 'a', title: '予約の連絡手段' },
        {
          op: 'add_material',
          title: '見積の条件',
          issues: ['@a'],
          from: { path: 'docs/見積.md', note: '山田さんからメールで受け取った' },
          text: BODY,
        },
      ]),
      clock,
    ),
  );
  return { root, clock };
}

describe('資料の本文のファイル', () => {
  test('add_material：front matter（状態の値）＋本文を書く。view は直していない・在る・行数', async () => {
    const { root, clock } = await seeded();
    const file = fs.readFileSync(fileOf(root), 'utf8');
    expect(file).toBe(
      [
        '---',
        'id: A-001',
        'title: "見積の条件"',
        'kind: copy',
        'from:',
        '  path: "docs/見積.md"',
        '  note: "山田さんからメールで受け取った"',
        'issues: ["I-001"]',
        'deleted: null',
        '---',
        '',
        BODY,
      ].join('\n'),
    );
    expect(bodyOf(file)).toBe(BODY);
    expect(materialView(root, clock.now())).toMatchObject([{ id: 'A-001', edited: false, missing: false, lines: 5 }]);
  });

  test('1 つでも失敗した列は、資料のファイルも状態も往復の記録も書かない', async () => {
    const { root, clock } = await seeded();
    const before = fs.readFileSync(path.join(root, '.ronten', 'state.json'), 'utf8');
    const r = await applyAi(
      root,
      input([
        { op: 'add_material', title: '別の資料', from: { note: '会議の紙' }, text: '# 別の資料\n' },
        { op: 'update_material', material: 'A-001', text: '# 書き換え\n' },
        { op: 'add_material', title: '外の資料', from: { path: '.ronten/state.json' }, text: '# x\n' },
      ]),
      clock,
    );
    expect(r.ok).toBe(false);
    expect(fs.existsSync(fileOf(root, 'A-002'))).toBe(false);
    expect(bodyOf(fs.readFileSync(fileOf(root), 'utf8'))).toBe(BODY);
    expect(fs.readFileSync(path.join(root, '.ronten', 'state.json'), 'utf8')).toBe(before);
    expect(fs.readdirSync(path.join(root, '.ronten', 'rounds'))).toEqual(['000001.json']);
  });

  test('外で本文を直すと人が直した印（front matter だけの直しは読まない）。題を直しても外の本文は残る', async () => {
    const { root, clock } = await seeded();
    const file = fileOf(root);
    // front matter の題だけを書き換える：本文は同じなので、直していない
    writeFile(root, '.ronten/materials/A-001.md', fs.readFileSync(file, 'utf8').replace('見積の条件"', '別の題"'));
    expect(materialView(root, clock.now())[0]).toMatchObject({ title: '見積の条件', edited: false });
    // 本文を直す
    const edited = `${BODY}| 電話 | 次期 |\n`;
    writeFile(root, '.ronten/materials/A-001.md', `---\nid: A-001\n---\n\n${edited}`);
    expect(materialView(root, clock.now())[0]).toMatchObject({ edited: true, lines: 6 });
    const check = checkProject(root, clock.now());
    expect(check.ok && check.value.warnings).toContain(
      'A-001 の本文がファイルで直されています（AI は読んで read_material）',
    );

    // 題だけを直す：front matter は状態の値で書き直し、本文は外で直したまま（読むまで印は残る）
    await ok(
      applyAi(root, input([{ op: 'update_material', material: 'A-001', title: '見積の条件（第 2 版）' }]), clock),
    );
    const after = fs.readFileSync(file, 'utf8');
    expect(after).toContain('title: "見積の条件（第 2 版）"');
    expect(bodyOf(after)).toBe(edited);
    expect(materialView(root, clock.now())[0]?.edited).toBe(true);

    await ok(applyAi(root, input([{ op: 'read_material', materials: ['A-001'] }]), clock));
    expect(materialView(root, clock.now())[0]?.edited).toBe(false);
  });

  test('人が画面で直す → ファイルを書く → pull の digest に「人が直した資料」→ read_material で外れる', async () => {
    const { root, clock } = await seeded();
    clock.set('2026-04-01T10:00:00.000Z');
    const text = '# 見積の条件\n\n通知はメールと SMS。\n';
    await ok(applyHuman(root, humanOpSchema.parse({ op: 'edit_material', material: 'A-001', text }), clock));
    const file = fs.readFileSync(fileOf(root), 'utf8');
    expect(file.startsWith('---\nid: A-001\ntitle: "見積の条件"')).toBe(true);
    expect(bodyOf(file)).toBe(text);
    expect(stateOf(root, clock.now()).materials['A-001']).toMatchObject({ by: 'human', updated: clock.now() });
    expect(materialView(root, clock.now())[0]?.edited).toBe(true);

    clock.set('2026-04-01T11:00:00.000Z');
    const pulled = await ok(pullHumanRounds(root, clock));
    expect(pulled?.digest).toContain('資料 A-001「見積の条件」の本文を直した');
    expect(pulled?.digest).toContain('- A-001「見積の条件」：show A-001 で読んで read_material');

    await ok(applyAi(root, input([{ op: 'read_material', materials: ['A-001'] }]), clock));
    expect(stateOf(root, clock.now()).materials['A-001']?.aiRead).toBe(clock.now());
    expect(materialView(root, clock.now())[0]?.edited).toBe(false);
  });

  test('元の資料の path は実パスで確かめる：リンクで root の外・.ronten/ の中を指すものは受け付けない', async () => {
    const { root, clock } = await seeded();
    const outside = tempDir();
    writeFile(outside, 'secret.md', '外の文\n');
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'docs', 'link.md'));
    fs.symlinkSync(path.join(root, '.ronten', 'state.json'), path.join(root, 'docs', 'state.json'));
    fs.symlinkSync(outside, path.join(root, 'outside'));
    const add = (from: string) =>
      applyAi(root, input([{ op: 'add_material', title: '外の資料', from: { path: from }, text: '# 外\n' }]), clock);
    for (const from of ['docs/link.md', 'docs/state.json', 'outside/secret.md', 'docs']) {
      const r = await add(from);
      expect(r.ok, from).toBe(false);
    }
    expect(fs.existsSync(fileOf(root, 'A-002'))).toBe(false);
    // root の中を指すリンクは、その先のファイルとして受け付ける
    fs.symlinkSync(path.join(root, 'docs', '見積.md'), path.join(root, 'docs', 'alias.md'));
    expect((await add('docs/alias.md')).ok).toBe(true);
  });

  test('本文のファイルが無い：view は missing、check は注意', async () => {
    const { root, clock } = await seeded();
    fs.rmSync(fileOf(root));
    expect(materialView(root, clock.now())[0]).toMatchObject({ missing: true, lines: 0 });
    const check = checkProject(root, clock.now());
    expect(check.ok && check.value.warnings).toContain(
      'A-001 の本文のファイル .ronten/materials/A-001.md がありません',
    );
  });
});
