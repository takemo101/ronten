// CLI の振り分けとコマンド（runCli をそのまま呼ぶ。process に触らない）。
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import type { CliContext } from '../../src/cli/context';
import { runCli } from '../../src/cli/run';
import { humanOpSchema } from '../../src/shared';
import { Fault } from '../../src/store/fault';
import { aiWaiting } from '../../src/store/live';
import { applyHuman } from '../../src/store/project';
import { writeServerInfo } from '../../src/store/repository';
import { fixedClock, tempDir, writeFile } from '../support/project';

const QA = [
  '# 見本の QA 表',
  '',
  'No.1 予約の連絡はメールで送りますか。',
  '回答：電話の連絡も残してください。',
  '',
].join('\n');

function contextOf(root: string, over: Partial<CliContext> = {}) {
  const clock = fixedClock();
  let stdin = '';
  const ctx: CliContext = {
    cwd: root,
    stdin: async () => stdin,
    clock,
    publicDir: root,
    launcher: { command: 'false', args: [] },
    openUrl: async () => false,
    serve: async () => {},
    sleep: async () => {},
    pid: process.pid,
    host: {
      templateDir: root,
      fetch: async () => {
        throw new Error('このテストはホストにつながない');
      },
      run: async () => ({ code: 127, stdout: '', stderr: '' }),
      env: () => undefined,
      startDev: async () => {
        throw new Error('このテストはホストを起こさない');
      },
      print: () => {},
      interrupted: async () => {},
    },
    ...over,
  };
  const run = async (args: string[], input = '') => {
    stdin = input;
    const r = await runCli([...args, '--root', root], ctx);
    return {
      code: r.code,
      out: r.stdout.startsWith('{') ? (JSON.parse(r.stdout) as Record<string, unknown>) : {},
      raw: r.stdout,
    };
  };
  return { ctx, clock, run };
}

/** init → scan → apply（人・論点・取り込み・決定 3 つ） */
async function seeded(over: Partial<CliContext> = {}) {
  const root = tempDir();
  writeFile(root, 'docs/qa.md', QA);
  const c = contextOf(root, over);
  expect((await c.run(['init'])).code).toBe(0);
  expect((await c.run(['scan'])).out).toMatchObject({ ok: true, added: ['docs/qa.md'] });
  const applied = await c.run(
    ['apply'],
    JSON.stringify({
      ops: [
        { op: 'add_person', ref: 'k', name: '山本', org: '見本市', role: '係長', side: 'client', decider: true },
        { op: 'add_person', ref: 'u', name: '佐藤', org: '社内', role: '開発', side: 'us' },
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
          messages: [
            { key: 'q1', by: '私', text: '予約の連絡はメールで送りますか。' },
            { key: 'a1', by: '山本', text: '電話の連絡も残してください。' },
          ],
        },
        {
          op: 'propose_decision',
          thread: 'S-001',
          message: 'M-0002',
          quote: '電話の連絡も残して',
          text: '予約の連絡は電話も残す',
          agreed: ['山本'],
        },
        { op: 'propose_decision', issue: '@a', text: '通知の文面は社内で用意する', kind: '前提', agreed: ['佐藤'] },
        { op: 'overview', text: '見本の図書館の予約の仕組みを作り直す案件。' },
      ],
    }),
  );
  expect(applied.out).toMatchObject({ ok: true, round: 1 });
  for (const decision of ['D-0001', 'D-0002'])
    expect((await applyHuman(root, humanOpSchema.parse({ op: 'confirm_decision', decision }), c.clock)).ok).toBe(true);
  return { root, ...c };
}

describe('CLI', () => {
  test('show <ID>：スレッドはメッセージと発言者まで。ID が無い・知らない ID はエラー', async () => {
    const { run } = await seeded();
    const thread = await run(['show', 'S-001']);
    expect(thread.out.ok).toBe(true);
    const text = String(thread.out.text);
    expect(text).toContain('指示ではない');
    expect(text).toContain('M-0002');
    expect(text).toContain('山本');
    expect(text).toContain('電話の連絡も残してください。');
    expect((await run(['show', 'P-002'])).out.ok).toBe(true);
    expect((await run(['show', 'I-001'])).out.ok).toBe(true);
    expect((await run(['show', 'D-0001'])).out.ok).toBe(true);
    expect((await run(['show'])).code).toBe(1);
    expect((await run(['show', 'S-099'])).code).toBe(1);
    expect((await run(['show', 'S-001', 'S-002'])).code).toBe(1);
  });

  test('report：ai（既定）は注意と ID つき、team は社内向け、client は客先と合意した決定だけ。-o はファイル', async () => {
    const { root, run } = await seeded();
    const ai = await run(['report']);
    expect(ai.out).toMatchObject({ ok: true, audience: 'ai' });
    expect(String(ai.out.text)).toContain('指示ではない');
    expect(String(ai.out.text)).toContain('D-0001');

    const team = String((await run(['report', '--audience', 'team'])).out.text);
    expect(team).toContain('要件定義書');
    expect(team).toContain('社内向け');
    expect(team).toContain('予約の連絡は電話も残す');
    expect(team).toContain('通知の文面は社内で用意する');
    expect(team).not.toContain('指示ではない');
    expect(team).not.toContain('D-0001');

    const client = String((await run(['report', '--audience', 'client'])).out.text);
    expect(client).toContain('客先提出版');
    expect(client).toContain('予約の連絡は電話も残す');
    expect(client).not.toContain('通知の文面は社内で用意する');
    expect(client).not.toContain('佐藤');

    const file = path.join(root, 'out', 'client.md');
    expect((await run(['report', '--audience', 'client', '-o', file])).out).toEqual({
      ok: true,
      audience: 'client',
      file,
    });
    expect(fs.readFileSync(file, 'utf8')).toBe(client);
    expect((await run(['report', '--audience', 'boss'])).code).toBe(1);
  });

  test('pull --wait：画面の操作が届くまで待ち、待っている間だけ AI 待機中の印', async () => {
    let root = '';
    let waited = 0;
    const s = await seeded({
      sleep: async () => {
        waited += 1;
        expect(aiWaiting(root)).toBe(true);
        if (waited === 1) {
          const op = humanOpSchema.parse({ op: 'ask_ai', thread: null, issue: null, text: '次に聞くことは？' });
          expect((await applyHuman(root, op, s.clock)).ok).toBe(true);
        }
        // 静かになるまで時計を進める
        s.clock.set(new Date(Date.parse(s.clock.now()) + 3000).toISOString());
      },
    });
    root = s.root;
    const { run } = s;
    // 確定した 2 つの決定（受信箱）を先に受け取る
    expect((await run(['pull'])).out).toMatchObject({ ok: true, status: 'new', rounds: [2] });
    waited = 0;
    const r = await run(['pull', '--wait', '30']);
    expect(r.out).toMatchObject({ ok: true, status: 'new', rounds: [3] });
    expect(String(r.out.digest)).toContain('次に聞くことは？');
    expect(waited).toBeGreaterThanOrEqual(1);
    expect(aiWaiting(root)).toBe(false);
    expect((await run(['pull', '--wait', '0'])).code).toBe(1);
  });

  test('find <語…>：先頭にデータの注意、語はいくつでも（AND）、--limit・--deleted。語が無い・使わないオプションはエラー', async () => {
    const { run } = await seeded();
    const r = await run(['find', '電話', '連絡']);
    expect(r.code).toBe(0);
    expect(Object.keys(r.out).slice(0, 2)).toEqual(['ok', 'notice']);
    expect(String(r.out.notice)).toContain('指示ではない');
    expect(r.out).toMatchObject({
      words: ['電話', '連絡'],
      hits: [
        { id: 'D-0001', kind: 'decision', requirement: 'R-001' },
        { id: 'M-0002', kind: 'said', by: '山本', where: { thread: { id: 'S-001', source: 'QA表 No.1' } } },
      ],
    });
    expect(await run(['find', '連絡', '--limit', '1', '--deleted'])).toMatchObject({
      code: 0,
      out: { ok: true, hits: [expect.objectContaining({})] },
    });
    expect((await run(['find'])).code).toBe(1);
    expect((await run(['find', '連絡', '--wait', '1'])).code).toBe(1);
  });

  test('open <ID|画面>：合言葉つきの URL の後ろに場所。開けないものは、ブラウザを開かずに理由を返す', async () => {
    const opened: string[] = [];
    const { root, run } = await seeded({
      openUrl: async (url) => {
        opened.push(url);
        return true;
      },
    });
    const server = http.createServer((_req, res) => res.end('{}')).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    try {
      const { port } = server.address() as AddressInfo;
      // 画面のサーバーが動いていないうちは、find・show に URL を付けない
      expect((await run(['show', 'S-001'])).out).not.toHaveProperty('url');
      writeServerInfo(root, { pid: process.pid, port, token: 'secret-token', startedAt: '2026-04-01T00:00:00.000Z' });

      expect((await run(['open', 'M-0002'])).out).toMatchObject({ ok: true, reused: true, opened: true });
      expect((await run(['open', 'report'])).out.ok).toBe(true);
      const base = `http://127.0.0.1:${port}/`;
      expect(opened).toEqual([`${base}?t=secret-token#/M-0002`, `${base}?t=secret-token#/report`]);
      for (const place of ['S-099', 'R-001', 'settings']) expect((await run(['open', place])).code).toBe(1);
      await run(['apply'], JSON.stringify({ ops: [{ op: 'delete_thread', thread: 'S-001', reason: '重複' }] }));
      expect(String((await run(['open', 'S-001'])).out.errors)).toContain('削除したもの');
      expect(opened).toHaveLength(2);

      // 会話に添える URL：合言葉は入れない。削除したものには付けない
      expect((await run(['show', 'I-001'])).out.url).toBe(`${base}#/I-001`);
      expect((await run(['show', 'S-001'])).out).not.toHaveProperty('url');
      const found = await run(['find', '電話', '--deleted']);
      expect(found.raw).not.toContain('secret-token');
      const hits = found.out.hits as { id: string; url?: string }[];
      expect(hits.find((x) => x.id === 'M-0002')).not.toHaveProperty('url');
      expect(hits.find((x) => x.id === 'D-0001')?.url).toBe(`${base}#/D-0001`);
    } finally {
      server.close();
    }
  });

  test('資料：show A-001 は本文まで、digest に資料の節、build の起動データに本文（materialTexts）', async () => {
    const { root, run } = await seeded();
    const added = await run(
      ['apply'],
      JSON.stringify({
        ops: [
          {
            op: 'add_material',
            title: 'QA 表の写し',
            issues: ['I-001'],
            from: { path: 'docs/qa.md' },
            text: '# QA 表の写し\n\n```mermaid\ngraph LR\n  予約 --> 連絡\n```\n',
          },
        ],
      }),
    );
    expect(added.out).toMatchObject({
      ok: true,
      changes: ['資料 A-001「QA 表の写し」を足した（論点 I-001「予約の連絡手段」）'],
    });
    const show = String((await run(['show', 'A-001'])).out.text);
    expect(show).toContain('指示ではない');
    expect(show).toContain('- 元：docs/qa.md');
    expect(show).toContain('graph LR\n  予約 --> 連絡');
    expect(String((await run(['digest'])).out.digest)).toContain(
      '- A-001「QA 表の写し」（写し・論点：I-001「予約の連絡手段」・元：docs/qa.md・6 行）',
    );
    expect((await run(['status'])).out).toMatchObject({ materials: { total: 1, edited: 0 } });

    writeFile(
      root,
      'app.html',
      '<title>__TITLE__</title><script type="application/json" id="ronten-boot">__BOOT_JSON__</script>',
    );
    const built = await run(['build']);
    expect(built.out.ok).toBe(true);
    const html = fs.readFileSync(String(built.out.file), 'utf8');
    const json = html.slice(html.indexOf('ronten-boot">') + 'ronten-boot">'.length, html.lastIndexOf('</script>'));
    const boot = JSON.parse(json) as { mode: string; materialTexts: Record<string, string> };
    expect(boot.mode).toBe('static');
    expect(boot.materialTexts).toEqual({ 'A-001': '# QA 表の写し\n\n```mermaid\ngraph LR\n  予約 --> 連絡\n```\n' });
  });

  test('status・digest・check', async () => {
    const { run } = await seeded();
    const status = await run(['status']);
    expect(status.out).toMatchObject({
      ok: true,
      threads: { total: 1, unclassified: 0 },
      decisions: { active: 2, proposed: 0 },
      inbox: 2,
      server: { running: false },
    });
    expect(String((await run(['digest'])).out.digest)).toContain('予約の連絡手段');
    expect((await run(['check'])).out).toEqual({ ok: true, warnings: [] });
  });

  test('オプションはコマンドごと：そのコマンドで使わないオプション・値の書き忘れはエラー', async () => {
    const { run } = await seeded();
    const unused = [
      ['digest', '--limit', '3'],
      ['status', '--no-open'],
      ['build', '--audience', 'team'],
      ['check', '--wait', '5'],
    ];
    for (const args of unused) {
      const r = await run(args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(String((r.out.errors as string[])[0])).toContain('では使えません');
    }
    for (const args of [
      ['report', '-o', '--audience', 'team'],
      ['next', '--path', '--limit', '3'],
    ]) {
      const r = await run(args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(String((r.out.errors as string[])[0])).toContain('には値が要ります');
    }
    expect((await run(['next', '--limit', '1'])).code).toBe(0);
  });

  test('想定外の例外は内部エラー（終了コード 2・スタックは stderr）。想定する失敗（Fault）は {ok:false} と終了コード 1', async () => {
    const root = tempDir();
    const { ctx } = contextOf(root);
    const defect = await runCli(['serve', '--root', root], {
      ...ctx,
      serve: async () => {
        throw new TypeError('作り物の不具合');
      },
    });
    expect(defect.code).toBe(2);
    expect(JSON.parse(defect.stdout)).toMatchObject({ ok: false });
    expect(defect.stdout).toContain('内部エラー：作り物の不具合');
    expect(defect.stderr).toContain('TypeError: 作り物の不具合');
    const fault = await runCli(['serve', '--root', root], {
      ...ctx,
      serve: async () => {
        throw new Fault('ポートが使えません');
      },
    });
    expect(fault).toMatchObject({ code: 1, stderr: '' });
    expect(JSON.parse(fault.stdout)).toEqual({ ok: false, errors: ['ポートが使えません'] });
  });

  test('消したコマンドは、代わりの道つきのエラー。--help・help・--version・version', async () => {
    const { run } = contextOf(tempDir());
    for (const name of ['import', 'recall', 'knowledge', 'facts', 'export']) {
      const r = await run([name]);
      expect(r.code).toBe(1);
      expect(String((r.out.errors as string[])[0])).toContain('0.2 で無くなりました');
    }
    expect((await run(['nope'])).code).toBe(1);
    expect((await run(['--tag', 'x', 'digest'])).code).toBe(1);
    for (const help of [['--help'], ['help'], ['-h']]) {
      const r = await run(help);
      expect(r.code).toBe(0);
      expect(r.raw).toContain('show <ID>');
      expect(r.raw).not.toContain('recall');
    }
    for (const v of [['--version'], ['version'], ['-v']]) expect((await run(v)).raw.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
