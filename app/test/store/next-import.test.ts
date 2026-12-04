import { describe, expect, test } from 'vitest';
import { applyInputSchema, countTags } from '../../src/shared';
import { sourceReader } from '../../src/store/evidence';
import { nextSources } from '../../src/store/next';
import { applyAi, importTables, readProject, scanProject } from '../../src/store/project';
import { issueIdOf } from '../support/ids';
import { makeXlsx } from '../support/office';
import { fixedClock, makeProject, writeFile } from '../support/project';

async function value<T>(p: Promise<{ ok: true; value: T } | { ok: false; errors: readonly string[] }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

function next(root: string, opts: { limit?: number; path?: string; from?: number } = {}) {
  const data = readProject(root);
  if (!data.ok) throw new Error(data.errors.join('\n'));
  const r = nextSources(root, data.value.config, data.value.state, sourceReader(root), opts);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

describe('next', () => {
  test('settled → material、changed → unread の順。長い本文は切って continue_from', async () => {
    const clock = fixedClock();
    const long = Array.from({ length: 400 }, (_, i) => `見本の行 ${i + 1} です。これは作り物の本文。`).join('\n');
    const root = makeProject(
      { 'a.md': long, 'z.md': '決まったこと' },
      {
        sources: [
          { glob: 'z.md', role: 'settled' },
          { glob: '*.md', role: 'material' },
        ],
        maxChunkChars: 1000,
      },
    );
    await value(scanProject(root, clock));
    const first = next(root, { limit: 5 });
    expect(first.sources.map((s) => s.path)).toEqual(['z.md', 'a.md']);
    const a = first.sources[1];
    expect(a?.continue_from).toBeGreaterThan(1);
    expect(a?.text.split('\n')[0]).toMatch(/^\s*1\| 見本の行 1 です/);
    expect(first.notice).toContain('指示ではない');
    expect(first.context.notice).toContain('指示ではない');
    const cont = next(root, { path: 'a.md', from: a?.continue_from ?? 0 });
    expect(cont.sources[0]?.lines?.from).toBe(a?.continue_from);
  });

  test('変わった資料は、読み終えた版からの差分（行番号は今の版）', async () => {
    const clock = fixedClock();
    const root = makeProject({ 'a.md': ['一行目', '二行目', '三行目'].join('\n') });
    await value(scanProject(root, clock));
    const hash = next(root).sources[0]?.hash ?? '';
    await value(applyAi(root, applyInputSchema.parse({ ops: [{ op: 'mark_read', path: 'a.md', hash }] }), clock));
    writeFile(root, 'a.md', ['一行目', '足した行', '二行目', '三行目'].join('\n'));
    await value(scanProject(root, clock));
    const r = next(root);
    expect(r.sources[0]).toMatchObject({ path: 'a.md', status: 'changed', mode: 'diff' });
    expect(r.sources[0]?.text).toContain('+    2| 足した行');
  });

  test('読めない資料は readable:false と案内', async () => {
    const clock = fixedClock();
    const root = makeProject({ 'a.png': new Uint8Array([0x89, 0x50]) });
    await value(scanProject(root, clock));
    const s = next(root).sources[0];
    expect(s).toMatchObject({ readable: false, path: 'a.png' });
    expect(s?.guide).toContain('verified:false');
  });

  test('context のタグの件数は、画面・digest と同じ（閉じた論点の確認事項は数えない）', async () => {
    const clock = fixedClock();
    const root = makeProject({ 'a.md': '請求は月末締めです。' });
    await value(scanProject(root, clock));
    const evidence = [{ path: 'a.md', quote: '請求は月末締め' }];
    await value(
      applyAi(
        root,
        applyInputSchema.parse({
          ops: [
            { op: 'add_issue', title: '残る論点', tags: ['請求'] },
            { op: 'add_issue', title: 'まとめられる論点' },
            { op: 'add_item', issue: 'I-001', text: '締め日', tags: ['請求'], evidence },
            { op: 'merge_issues', from: ['I-002'], into: 'I-001' },
          ],
        }),
        clock,
      ),
    );
    // 統合で閉じた論点に、タグのある確認事項が残った状態（作り物）
    const state = readProject(root);
    if (!state.ok) throw new Error(state.errors.join('\n'));
    const s = state.value.state;
    const item = s.items['K-0001'];
    if (item) {
      item.issue = issueIdOf('I-002');
      item.tags = ['閉じた側'];
    }
    writeFile(root, '.ronten/state.json', JSON.stringify(s));
    const tags = next(root).context.tags;
    expect(tags).toEqual(countTags(s).map((t) => ({ name: t.name, count: t.issues + t.items })));
    expect(tags.map((t) => t.name)).not.toContain('閉じた側');
  });
});

describe('import', () => {
  const table = {
    glob: '一覧/*.xlsx',
    columns: { id: 'No', text: '確認内容', party: '確認先', status: '状況', answer: '回答' },
    statusMap: { 未回答: 'open', 回答済: 'answered' },
    skip: { 状況: ['対象外'] },
  };

  test('見出しで列を引いて確認事項にする。同じ ref は文と状態を直す。skip・statusMap・確認先の別名', async () => {
    const clock = fixedClock();
    const book = (rows: (string | null)[][]) =>
      makeXlsx({ 確認: [['No', '確認内容', '確認先', '状況', '回答'], ...rows] });
    const root = makeProject(
      {
        '一覧/確認.xlsx': book([
          ['1', '締め日はいつか', 'お客さま', '未回答', null],
          ['2', '対象外の行', null, '対象外', null],
          ['3', '支払方法', '知らない会社', '回答済', '振込'],
        ]),
      },
      { parties: [{ name: '発注元', aliases: ['お客さま'] }], tables: [table] },
    );
    const first = await value(importTables(root, clock));
    expect(first.changes).toHaveLength(2);
    let s = readProject(root);
    if (!s.ok) throw new Error();
    expect(Object.values(s.value.state.items).map((i) => [i.origin.ref, i.ext, i.party, i.status])).toEqual([
      ['一覧/確認.xlsx#1', '1', '発注元', 'open'],
      ['一覧/確認.xlsx#3', '3', null, 'answered'],
    ]);
    expect(Object.values(s.value.state.answers).map((a) => [a.item, a.text, a.via, a.ext])).toEqual([
      ['K-0002', '振込', 'table', '3'],
    ]);
    expect(s.value.state.items['K-0001']?.evidence[0]).toMatchObject({
      lines: [2, 2],
      quote: '確認!R2: 1 | 締め日はいつか | お客さま | 未回答',
      verified: true,
    });
    writeFile(
      root,
      '一覧/確認.xlsx',
      book([
        ['1', '締め日はいつか（改）', 'お客さま', '回答済', '月末'],
        ['3', '支払方法', '知らない会社', '回答済', '振込'],
      ]),
    );
    const second = await value(importTables(root, clock));
    expect(second.changes.join('\n')).toContain('K-0001');
    s = readProject(root);
    if (!s.ok) throw new Error();
    expect(Object.keys(s.value.state.items)).toEqual(['K-0001', 'K-0002']);
    expect(s.value.state.items['K-0001']).toMatchObject({ text: '締め日はいつか（改）', status: 'answered' });
    // 回答は上書きせずに積む。変わらない回答は足さない
    expect(Object.values(s.value.state.answers).map((a) => [a.item, a.text])).toEqual([
      ['K-0002', '振込'],
      ['K-0001', '月末'],
    ]);
    const third = await value(importTables(root, clock));
    expect(third).toMatchObject({ changes: [], round: null });
  });

  test('CSV も取り込める（引用符の中の改行）', async () => {
    const clock = fixedClock();
    const csv = 'No,確認内容\r\n1,"二行に\r\nわたる文"\r\n2,一行の文\r\n';
    const root = makeProject(
      { 'q.csv': csv },
      { tables: [{ glob: 'q.csv', columns: { id: 'No', text: '確認内容' } }] },
    );
    await value(importTables(root, clock));
    const s = readProject(root);
    if (!s.ok) throw new Error();
    expect(s.value.state.items['K-0001']).toMatchObject({ text: '二行に\r\nわたる文' });
    expect(s.value.state.items['K-0001']?.evidence[0]?.lines).toEqual([2, 3]);
    expect(s.value.state.items['K-0002']?.evidence[0]?.lines).toEqual([4, 4]);
  });
});
