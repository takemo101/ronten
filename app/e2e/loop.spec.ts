// 実際の Chrome で、AI と人の往復を端から端まで通す。ビルド済みの skills/ronten/（ronten.js・public/app.html）を使う（先に pnpm build）。
//   AI：apply（人・論点・Backlog のスレッドの取り込み・決定の案・結論の案・送る文の下書き・きょうの報告）
//   → 人：きょうのカードで「決定にする」→「元に戻す」→ もう一度「決定にする」
//   → 人：論点で「結論にする」→ まとめに要件（R-001）と結論が出る
//   → AI：pull で受け取る（受信箱が 1 つの往復になり、digest に人の確定が入る）
//   → 狭い幅（390・320px）でも、ページはスクロールせず、中身が右へはみ出さない
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'ronten', 'ronten.js');

/** CLI を動かし、出力の JSON を返す。T は呼び出し側が読む欄だけの形（失敗は終了コードで止める。欄の中身は expect で確かめる） */
function ronten<T = unknown>(root: string, args: string[], stdin = ''): T {
  const r = spawnSync(process.execPath, [cli, ...args, '--root', root], { input: stdin, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ronten ${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}

/** 画面全体はスクロールしない（中の欄だけがスクロールする。見出しが画面の外へ消えない） */
async function pageDoesNotScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => (document.scrollingElement?.scrollHeight ?? 0) <= window.innerHeight)).toBe(true);
}

/** 中身が画面の右へはみ出さない（ページは横にスクロールしないので、はみ出した所は見えない）。表は自分の枠の中だけ横に動く */
async function nothingCutOff(page: Page): Promise<void> {
  const out = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll('header *, main *')].flatMap((e) => {
      if (e.closest('.table-wrap, .md-table, .hd-nav')) return [];
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.right > width + 0.5
        ? [`${e.tagName.toLowerCase()}.${e.getAttribute('class') ?? ''}`]
        : [];
    });
  });
  expect(out).toEqual([]);
}

let root = '';

test.beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ronten-e2e-')));
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(
    path.join(root, 'docs', '打合せ.md'),
    '# 打合せメモ\n\n- 予約の知らせの手段は、発注元に確かめる。\n',
  );
  ronten(root, ['init']);
  const configFile = path.join(root, '.ronten', 'config.json');
  const config: Record<string, unknown> = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(configFile, JSON.stringify({ ...config, name: '図書館の予約システム更新' }, null, 2));
  ronten(root, ['scan']);
});

test.afterEach(() => {
  spawnSync(process.execPath, [cli, 'stop', '--root', root]);
  fs.rmSync(root, { recursive: true, force: true });
});

const REPLY = 'メールだけで結構です。SMS は来年度に検討します。';

test('きょうで決定にする（元に戻してもう一度）→ 論点で結論にする → まとめに出る → AI が pull で受け取る', async ({
  page,
}) => {
  // AI：取り込み、決定と結論の案、送る文の下書き、きょうの報告
  const read = ronten<{ sources: { path: string; hash: string }[] }>(root, ['next']);
  const src = read.sources[0];
  if (!src) throw new Error('next が資料を返さない');
  ronten(
    root,
    ['apply'],
    JSON.stringify({
      ops: [
        {
          op: 'add_person',
          ref: 'yamada',
          name: '山田',
          org: '発注元・生涯学習課',
          role: '課長',
          side: 'client',
          decider: true,
        },
        { op: 'add_issue', ref: 'notice', title: '予約の連絡手段', chapter: '予約' },
        {
          op: 'ingest',
          thread: {
            ref: 't',
            key: 'backlog:LIB-12',
            issue: '@notice',
            channel: 'backlog',
            label: 'LIB-12',
            about: '予約の知らせの手段',
            with: ['@yamada'],
            url: 'https://example.com/LIB-12',
          },
          messages: [
            { key: 'c1', by: '私', at: '2026-11-28', text: '予約の知らせはメールだけでよいですか。' },
            { key: 'c2', by: '山田', at: '2026-11-30', text: REPLY },
          ],
        },
        {
          op: 'propose_decision',
          ref: 'd',
          thread: '@t',
          message: 'M-0002',
          quote: 'メールだけで結構です。',
          text: '予約の知らせはメールだけで送る。',
          agreed: ['@yamada'],
        },
        {
          op: 'propose_conclusion',
          issue: '@notice',
          text: '予約の知らせはメールで送る。SMS は来年度に検討する。',
          agreed: ['@yamada'],
          decisions: ['@d'],
        },
        { op: 'draft', thread: '@t', text: '承知しました。予約の知らせはメールだけで進めます。' },
        { op: 'brief', text: 'Backlog から 2 件取り込み、決定の案と結論の案を出しました。' },
        { op: 'mark_read', path: src.path, hash: src.hash },
      ],
      message: '最初の取り込み',
    }),
  );

  const { url } = ronten<{ url: string }>(root, ['open', '--no-open']);
  await page.goto(url);
  const nav = page.getByRole('navigation', { name: '画面' });
  const today = page.getByRole('main', { name: 'きょう' });

  // きょう：AI から・あなたの確認（結論の案・決定の案）・送る文の下書き
  await expect(today.getByRole('region', { name: 'AI から' })).toContainText('Backlog から 2 件取り込み');
  const todo = today.getByRole('region', { name: 'あなたの確認' });
  const proposal = todo.getByRole('article', { name: 'AI が読み取った決定の案' });
  await expect(proposal).toContainText('予約の知らせはメールだけで送る。');
  await expect(proposal.getByRole('blockquote')).toContainText(REPLY);
  await expect(today.getByRole('region', { name: '送る文の下書き' })).toContainText('メールだけで進めます');
  await expect(today.locator('.btn.primary')).toHaveCount(1);
  await pageDoesNotScroll(page);
  await nothingCutOff(page);

  // 人：決定にする → 元に戻す → もう一度
  await proposal.getByRole('button', { name: '決定にする' }).click();
  const undo = page.getByRole('status').filter({ hasText: '決定にしました' });
  await expect(undo).toBeVisible();
  await expect(todo.getByRole('article', { name: 'AI が読み取った決定の案' })).toHaveCount(0);
  await undo.getByRole('button', { name: '元に戻す' }).click();
  await expect(todo.getByRole('article', { name: 'AI が読み取った決定の案' })).toBeVisible();
  await todo
    .getByRole('article', { name: 'AI が読み取った決定の案' })
    .getByRole('button', { name: '決定にする' })
    .click();
  await expect(todo.getByRole('article', { name: 'AI が読み取った決定の案' })).toHaveCount(0);

  // 人：論点で結論にする（決定は R-001 になっている）
  await nav.getByRole('button', { name: '論点' }).click();
  await page
    .getByRole('navigation', { name: '論点の一覧' })
    .getByRole('button', { name: /予約の連絡手段/ })
    .click();
  const issue = page.getByRole('region', { name: '論点' });
  const thread = page.getByRole('region', { name: 'スレッド', exact: true });
  await expect(thread.getByRole('article', { name: '決定' })).toContainText('R-001');
  await expect(thread).toContainText('山田発注元・生涯学習課・課長・決裁者');
  await issue.getByRole('button', { name: '結論にする' }).click();
  await expect(issue.getByRole('region', { name: '論点の結論' })).toContainText('確定');
  await pageDoesNotScroll(page);

  // まとめ：要件の表と結論
  await nav.getByRole('button', { name: 'まとめ' }).click();
  const doc = page.getByRole('main', { name: 'まとめ' }).getByRole('article', { name: '要件定義書' });
  await expect(doc).toContainText('図書館の予約システム更新 要件定義書（社内向け）');
  await expect(doc).toContainText('R-001');
  await expect(doc).toContainText('予約の知らせはメールで送る。SMS は来年度に検討する。');
  await page.getByRole('button', { name: '客先に出す版' }).click();
  await expect(doc).toContainText('（客先提出版）');
  await expect(doc).toContainText('予約の知らせはメールだけで送る。');

  // AI：pull で受け取る（人の確定が digest に入る）
  const pulled = ronten<{ status: string; digest: string }>(root, ['pull']);
  expect(pulled.status).toBe('new');
  expect(pulled.digest).toContain('を確定した');

  // 狭い幅：ページはスクロールせず、はみ出さない
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    for (const name of ['きょう', '論点', 'まとめ', '人']) {
      await nav.getByRole('button', { name, exact: false }).first().click();
      await pageDoesNotScroll(page);
      await nothingCutOff(page);
    }
  }
});
