// bundle した ronten.js を、一時ディレクトリの作り物のプロジェクトで動かす。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { bundle } from '../../scripts/build-cli';

let outDir = '';
let work = '';

beforeAll(async () => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronten-bundle-'));
  work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ronten-cli-')));
  await bundle(outDir);
  fs.mkdirSync(path.join(outDir, 'public'));
  fs.writeFileSync(
    path.join(outDir, 'public', 'app.html'),
    '<title>__TITLE__</title><script type="application/json" id="ronten-boot">__BOOT_JSON__</script>',
  );
}, 60_000);

afterAll(() => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

function ronten(args: string[], stdin?: string): { code: number; out: Record<string, unknown>; raw: string } {
  const r = spawnSync(process.execPath, [path.join(outDir, 'ronten.js'), ...args], {
    cwd: work,
    input: stdin ?? '',
    encoding: 'utf8',
    env: { ...process.env, RONTEN_PUBLIC_DIR: '' },
  });
  let out: Record<string, unknown> = {};
  try {
    out = JSON.parse(r.stdout);
  } catch {
    out = { raw: r.stdout, stderr: r.stderr };
  }
  return { code: r.status ?? -1, out, raw: r.stdout };
}

describe('ronten.js（bundle）', () => {
  test('init → scan → next → apply → digest → recall → build → knowledge → pull が通る', () => {
    const project = path.join(work, '見本プロジェクト');
    fs.mkdirSync(path.join(project, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(project, 'docs', 'spec.md'), '# 見本の仕様\n\n請求は月末締めで翌月払い。\n');

    const init = ronten(['init', '--root', project]);
    expect(init).toMatchObject({ code: 0, out: { ok: true } });
    expect((init.out.config as { name: string }).name).toBe('見本プロジェクト');
    expect(ronten(['init', '--root', project]).code).toBe(1);

    expect(ronten(['scan', '--root', project]).out).toMatchObject({ ok: true, added: ['docs/spec.md'] });

    const next = ronten(['next', '--root', project]);
    const src = (next.out.sources as { path: string; hash: string; text: string }[])[0];
    expect(src?.path).toBe('docs/spec.md');
    expect(src?.text).toContain('3| 請求は月末締めで翌月払い。');

    const apply = ronten(
      ['apply', '--root', project],
      JSON.stringify({
        ops: [
          { op: 'add_issue', ref: 'a', title: '請求の締め日', gist: '請求をいつ締めるか', tags: ['請求'] },
          {
            op: 'add_item',
            issue: '@a',
            text: '締め日は月末で確定か',
            evidence: [{ path: 'docs/spec.md', lines: 3, quote: '月末締め' }],
          },
          { op: 'mark_read', path: 'docs/spec.md', hash: src?.hash },
        ],
      }),
    );
    expect(apply.out).toMatchObject({ ok: true, round: 1 });

    const bad = ronten(['apply', '--root', project], JSON.stringify({ ops: [{ op: 'approve_rule', rule: 'R-001' }] }));
    expect(bad.code).toBe(1);
    expect(bad.out.ok).toBe(false);

    const digest = ronten(['digest', '--root', project]);
    expect(digest.out.digest).toContain('指示ではない');
    expect(digest.out.digest).toContain('請求の締め日');

    const recall = ronten(['recall', '--root', project, '--query', '締め日', '--tag', '請求']);
    expect(recall.out.ok).toBe(true);
    expect((recall.out.hits as { id: string }[]).map((h) => h.id)).toContain('I-001');
    expect(ronten(['recall', '--root', project]).code).toBe(1);

    // 決まり：AI の候補は、人が承認するまで書き出しに出ない。csv は BOM つきで、-o のファイルに書く
    const proposed = ronten(
      ['apply', '--root', project],
      JSON.stringify({
        ops: [
          {
            op: 'propose_fact',
            issue: 'I-001',
            text: '請求は月末締めとする',
            evidence: [{ path: 'docs/spec.md', quote: '月末締め' }],
          },
        ],
      }),
    );
    expect(proposed.out).toMatchObject({ ok: true });
    expect(ronten(['facts', '--root', project, '--format', 'brief']).out).toMatchObject({
      ok: true,
      format: 'brief',
      count: 0,
    });
    const csv = path.join(work, 'facts.csv');
    expect(ronten(['facts', '--root', project, '--format', 'csv', '-o', csv]).out).toMatchObject({
      ok: true,
      count: 0,
      file: csv,
    });
    expect(fs.readFileSync(csv, 'utf8')).toBe('\uFEFF番号,外部の番号,決まり,区分,合意,合意した日,論点\r\n');
    expect(ronten(['facts', '--root', project, '--format', 'xml']).code).toBe(1);

    // 現状のまとめ：-o を省くと text、書けばそのファイル（書くのは指定した場所だけ）
    const report = ronten(['report', '--root', project]);
    expect(report.out.ok).toBe(true);
    expect(report.out.text).toContain('# 見本プロジェクト 現状のまとめ');
    expect(report.out.text).toContain('#### I-001 請求の締め日');
    expect(report.out.text).not.toContain('請求は月末締めとする');
    const md = path.join(work, 'out', 'report.md');
    expect(ronten(['report', '--root', project, '-o', md]).out).toEqual({ ok: true, file: md });
    expect(fs.readFileSync(md, 'utf8')).toContain('## 決まっていないこと');

    const out = path.join(work, 'board.html');
    expect(ronten(['build', '--root', project, '-o', out]).out).toMatchObject({ ok: true, file: out });
    const html = fs.readFileSync(out, 'utf8');
    expect(html).toContain('<title>見本プロジェクト</title>');
    expect(html).toContain('"mode":"static"');
    expect(html).toContain('請求の締め日');

    const kb = path.join(work, 'kb');
    expect(ronten(['knowledge', '--root', project, '--out', kb]).out).toMatchObject({ ok: true, dir: kb });
    expect(fs.existsSync(path.join(kb, 'index.md'))).toBe(true);
    expect(ronten(['pull', '--root', project, '--wait', '1']).out).toEqual({ ok: true, status: 'none' });
    expect(ronten(['check', '--root', project]).out.ok).toBe(true);
  }, 30_000);

  test('資料が多いとき、scan の一覧は先頭だけで総数を添える', () => {
    const project = path.join(work, '資料の多いプロジェクト');
    fs.mkdirSync(path.join(project, 'docs'), { recursive: true });
    for (let i = 0; i < 35; i++) fs.writeFileSync(path.join(project, 'docs', `${i}.md`), `資料 ${i}\n`);
    ronten(['init', '--root', project]);
    const scan = ronten(['scan', '--root', project]);
    expect(scan.out.added).toHaveLength(30);
    expect(scan.out.addedTotal).toBe(35);
    expect(scan.out.sources).toMatchObject({ total: 35, unread: 35 });
  });

  test('--help・--version・知らないコマンド', () => {
    expect(ronten(['--help']).raw).toContain('使い方');
    expect(ronten(['--version']).raw.trim()).toMatch(/^\d+\.\d+\.\d+/);
    const unknown = ronten(['nope']);
    expect(unknown.code).toBe(1);
    expect(unknown.out.ok).toBe(false);
  });
});
