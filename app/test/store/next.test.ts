import { describe, expect, test } from 'vitest';
import { applyInputSchema } from '../../src/shared';
import { sourceReader } from '../../src/store/evidence';
import { nextSources } from '../../src/store/next';
import { applyAi, readProject, scanProject } from '../../src/store/project';
import { fixedClock, makeProject, writeFile } from '../support/project';

const NOW = '2026-04-01T09:00:00.000Z';

async function value<T>(p: Promise<{ ok: true; value: T } | { ok: false; errors: readonly string[] }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

function next(root: string, opts: { limit?: number; path?: string; from?: number } = {}) {
  const data = readProject(root, NOW);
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

  test('読めない資料は readable:false と案内。一覧に無いパスはエラー', async () => {
    const clock = fixedClock();
    const root = makeProject({ 'a.png': new Uint8Array([0x89, 0x50]) });
    await value(scanProject(root, clock));
    const s = next(root).sources[0];
    expect(s).toMatchObject({ readable: false, path: 'a.png' });
    expect(s?.guide).toContain('verified:false');
    const data = readProject(root, NOW);
    if (!data.ok) throw new Error(data.errors.join('\n'));
    const r = nextSources(root, data.value.config, data.value.state, sourceReader(root), { path: 'intake:T-0001' });
    expect(r.ok).toBe(false);
  });

  test('壊れた Excel は読めない資料に縮退し、理由を reason と案内に出す', async () => {
    const clock = fixedClock();
    const root = makeProject({ '確認表.xlsx': new Uint8Array([0x50, 0x4b, 1, 2, 3]) });
    await value(scanProject(root, clock));
    const s = next(root).sources[0];
    expect(s).toMatchObject({
      path: '確認表.xlsx',
      readable: false,
      reason: expect.stringContaining('zip として開けません'),
    });
    expect(s?.guide).toContain(s?.reason ?? '?');
  });

  test('context は取り込みに使う人の名簿（名前・別名）と、開いている論点', async () => {
    const clock = fixedClock();
    const root = makeProject({ 'a.md': '見本' });
    await value(scanProject(root, clock));
    await value(
      applyAi(
        root,
        applyInputSchema.parse({
          ops: [
            { op: 'add_person', name: '山本', org: '見本市役所', role: '係長', side: 'client', aliases: ['山本係長'] },
            { op: 'add_issue', title: '残る論点', chapter: '予約' },
            { op: 'add_issue', title: 'まとめられる論点' },
            { op: 'merge_issues', from: ['I-002'], into: 'I-001' },
          ],
        }),
        clock,
      ),
    );
    const { context } = next(root);
    expect(context.people.map((p) => [p.id, p.name, p.side, p.aliases])).toEqual([
      ['P-001', '私', 'me', []],
      ['P-002', '山本', 'client', ['山本係長']],
    ]);
    expect(context.issues).toEqual([{ id: 'I-001', title: '残る論点', chapter: '予約' }]);
  });
});
