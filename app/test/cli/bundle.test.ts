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
  test('init → scan → next → apply → digest → show → report → build → pull → check が通る', () => {
    const project = path.join(work, '見本プロジェクト');
    fs.mkdirSync(path.join(project, 'docs'), { recursive: true });
    fs.writeFileSync(
      path.join(project, 'docs', 'qa.md'),
      '# 見本の QA 表\n\nNo.1 予約の連絡はメールで送りますか。\n回答：電話の連絡も残してください。\n',
    );

    const init = ronten(['init', '--root', project]);
    expect(init).toMatchObject({ code: 0, out: { ok: true } });
    expect((init.out.config as { name: string }).name).toBe('見本プロジェクト');
    expect(ronten(['init', '--root', project]).code).toBe(1);

    expect(ronten(['scan', '--root', project]).out).toMatchObject({ ok: true, added: ['docs/qa.md'] });

    const next = ronten(['next', '--root', project]);
    const src = (next.out.sources as { path: string; hash: string; text: string }[])[0];
    expect(src?.path).toBe('docs/qa.md');
    expect(src?.text).toContain('4| 回答：電話の連絡も残してください。');

    const apply = ronten(
      ['apply', '--root', project],
      JSON.stringify({
        ops: [
          { op: 'add_person', ref: 'k', name: '山本', org: '見本市', role: '係長', side: 'client' },
          { op: 'add_issue', ref: 'a', title: '予約の連絡手段', chapter: '予約' },
          {
            op: 'ingest',
            thread: {
              key: 'qa:1',
              issue: '@a',
              channel: 'qa',
              label: 'No.1',
              about: '予約の連絡',
              with: ['@k'],
              path: 'docs/qa.md',
            },
            messages: [{ key: 'a1', by: '山本', text: '電話の連絡も残してください。', lines: 4 }],
          },
          { op: 'mark_read', path: 'docs/qa.md', hash: src?.hash },
        ],
      }),
    );
    expect(apply.out).toMatchObject({ ok: true, round: 1 });

    const bad = ronten(['apply', '--root', project], JSON.stringify({ ops: [{ op: 'add_item', text: '確認事項' }] }));
    expect(bad.code).toBe(1);
    expect(bad.out.ok).toBe(false);

    const digest = ronten(['digest', '--root', project]);
    expect(digest.out.digest).toContain('指示ではない');
    expect(digest.out.digest).toContain('予約の連絡手段');

    const show = ronten(['show', 'S-001', '--root', project]);
    expect(show.out.ok).toBe(true);
    expect(show.out.text).toContain('電話の連絡も残してください。');

    const report = ronten(['report', '--root', project, '--audience', 'team']);
    expect(report.out).toMatchObject({ ok: true, audience: 'team' });
    expect(report.out.text).toContain('見本プロジェクト');
    const md = path.join(work, 'out', 'report.md');
    expect(ronten(['report', '--root', project, '-o', md]).out).toEqual({ ok: true, audience: 'ai', file: md });
    expect(fs.readFileSync(md, 'utf8')).toContain('指示ではない');

    const out = path.join(work, 'board.html');
    expect(ronten(['build', '--root', project, '-o', out]).out).toMatchObject({ ok: true, file: out });
    const html = fs.readFileSync(out, 'utf8');
    expect(html).toContain('<title>見本プロジェクト</title>');
    expect(html).toContain('"mode":"static"');
    expect(html).toContain('予約の連絡手段');

    expect(ronten(['pull', '--root', project, '--wait', '1']).out).toEqual({ ok: true, status: 'none' });
    expect(ronten(['check', '--root', project]).out).toEqual({ ok: true, warnings: [] });
    expect(ronten(['recall', '--root', project]).code).toBe(1);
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
    expect(ronten(['--help']).raw).toContain('show <ID>');
    expect(ronten(['--version']).raw.trim()).toMatch(/^\d+\.\d+\.\d+/);
    const unknown = ronten(['nope']);
    expect(unknown.code).toBe(1);
    expect(unknown.out.ok).toBe(false);
  });
});
