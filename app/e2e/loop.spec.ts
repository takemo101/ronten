// 実際の Chrome で、AI と人の往復を端から端まで通す。ビルド済みの skills/ronten/（ronten.js・public/app.html）を使う（先に pnpm build）。
//   AI：apply（論点・ひとこと・質問・質問の案・あらすじ）
//   → 人：いまのカードの「ルームで見る」でルームへ → 吹き出しで「この質問で OK」→ コピー →「送り済みにする」→「元に戻す」→ もう一度送り済みにする
//   → AI：pull で受け取る（受信箱が 1 つの往復になる）
//   → 人：ルームの入力欄（閉じた形を押して開く）で「相手の返事」を書く → 「追加で聞く」→「結論の案を頼む」
//   → AI：pull で受け取り、結論の案を出す（根拠は画面で書いた返事）
//   → 人：ルームの吹き出しで「確定する」→ 決まったことに出る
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

/** 中身が画面の右へはみ出さない（ページは横にスクロールしないので、はみ出した所は見えない） */
async function nothingCutOff(page: Page): Promise<void> {
  const out = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll('main *')].flatMap((e) => {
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
    '# 打合せメモ\n\n- 経費の承認は課長まで。\n- 課長が不在のときの代理承認は、まだ決まっていない。\n',
  );
  ronten(root, ['init']);
  const configFile = path.join(root, '.ronten', 'config.json');
  const config: Record<string, unknown> = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(configFile, JSON.stringify({ ...config, name: '経費精算の刷新', parties: ['発注元'] }, null, 2));
  ronten(root, ['scan']);
});

test.afterEach(() => {
  spawnSync(process.execPath, [cli, 'stop', '--root', root]);
  fs.rmSync(root, { recursive: true, force: true });
});

const REPLY = '代理で承認するのは課長代理です。\n課長代理も不在なら、部長が承認します。';

test('ルームで質問を OK して送り、返事を書き、追加で聞き、結論を頼んで確定すると決まったことに出る', async ({
  page,
}) => {
  // AI：資料を読み、論点・質問・質問の案・あらすじを書く
  const read = ronten<{ sources: { path: string; hash: string }[] }>(root, ['next']);
  const src = read.sources[0];
  if (!src) throw new Error('next が資料を返さない');
  ronten(
    root,
    ['apply'],
    JSON.stringify({
      ops: [
        {
          op: 'add_issue',
          ref: 'a',
          title: '経費の承認経路',
          gist: '課長が不在のときに、だれが代わりに承認するか。',
          tags: ['業務:承認'],
        },
        {
          op: 'add_item',
          ref: 'q',
          issue: '@a',
          party: '発注元',
          text: '課長が不在のとき、代理で承認するのはだれか。',
          evidence: [{ path: src.path, quote: '代理承認は、まだ決まっていない' }],
        },
        { op: 'draft', item: '@q', text: '課長が不在の場合、代理で承認する方はどなたですか。' },
        { op: 'write_story', text: '経費精算の刷新。承認経路のうち、課長が不在のときの代理が決まっていない。' },
        { op: 'mark_read', path: src.path, hash: src.hash },
      ],
      message: '最初の読み込みを終えました',
    }),
  );

  const { url } = ronten<{ url: string }>(root, ['open', '--no-open']);
  await page.goto(url);
  const nav = page.getByRole('navigation', { name: '画面' });
  const room = page.getByRole('main', { name: '論点のルーム' });
  const log = room.getByRole('region', { name: 'やり取り' });
  const composer = room.getByRole('form', { name: 'やり取りに書く' });

  // 人：いまのカード（1 枚）から、あなたの番の論点のルームを開く
  const card = page.getByRole('region', { name: 'いまやること' });
  await expect(card).toContainText('経費の承認経路');
  await expect(page.getByRole('region', { name: 'あらすじ' })).toContainText('代理が決まっていない');
  await card.getByRole('button', { name: 'ルームで見る' }).click();
  await expect(room.getByRole('heading', { level: 2, name: '経費の承認経路' })).toBeVisible();
  await pageDoesNotScroll(page);

  // 人：吹き出しの中で、質問の案を OK する
  const question = log.getByRole('listitem', { name: 'こちらの質問 K-0001' });
  await expect(question).toContainText('課長が不在の場合、代理で承認する方はどなたですか。');
  await question.getByRole('button', { name: 'この質問で OK' }).click();
  await expect(question).toContainText('まだ送っていない');

  // 人：吹き出しで コピー → 送り済みにする。押したあと 5 秒の「元に戻す」で戻し、もう一度送り済みにする
  await question.getByRole('button', { name: 'K-0001 をコピー' }).click();
  await question.getByRole('button', { name: 'K-0001 を送り済みにする' }).click();
  await expect(question).toContainText('✓ 送った');
  await page.getByRole('status').getByRole('button', { name: '元に戻す' }).click();
  await expect(question).toContainText('まだ送っていない');
  await question.getByRole('button', { name: 'K-0001 を送り済みにする' }).click();
  await expect(question).toContainText('✓ 送った');
  // AI は待っていない：ヘッダの印に、伝えることの件数
  const aiMark = page.getByRole('banner').getByRole('button', { name: /^AI は画面を待っていません/ });
  await expect(aiMark).toHaveAccessibleName(/AI に伝えること \d+ 件/);

  // AI：受け取る（受信箱が 1 つの往復になる。2 度目は空）。印から件数が消える
  expect(ronten<{ status: string }>(root, ['pull']).status).toBe('new');
  expect(ronten<{ status: string }>(root, ['pull']).status).toBe('none');
  await expect(page.getByRole('banner').getByRole('button', { name: /AI に伝えること/ })).toHaveCount(0, {
    timeout: 10_000,
  });

  // 人：相手から返事が来た。入力欄（閉じた形は 1 行）を開き、「相手の返事」として書く（返す質問は 1 つなので選ばない）
  await nav.getByRole('button', { name: '論点' }).click();
  await expect(question).toContainText('送った');
  await composer.getByRole('button', { name: '相手の返事を書く・貼る…' }).click();
  await composer.getByRole('textbox', { name: '相手の返事' }).fill(REPLY);
  await composer.getByRole('button', { name: '返事を残す' }).click();
  await expect(log.getByRole('listitem', { name: '返事 A-0001' })).toContainText('課長代理も不在なら');

  // 人：その返事に追加で聞く（K-0001 への追加。書いた問いは OK 済みの質問になる）
  await composer.getByRole('button', { name: '追加で聞く' }).click();
  await composer.getByRole('combobox', { name: '追加先' }).selectOption('K-0001');
  await composer
    .getByRole('textbox', { name: '追加で聞くこと' })
    .fill('部長が承認するのは、課長と課長代理がどちらも不在のときだけですか。');
  await composer.getByRole('button', { name: '質問をためる' }).click();
  await expect(log.getByRole('listitem', { name: 'こちらの質問 K-0002' })).toContainText('まだ送っていない');

  // 人：結論の案を頼む
  await room.getByRole('button', { name: '結論の案を頼む' }).click();
  await expect(log.getByRole('listitem', { name: '結論の依頼' })).toBeVisible();
  await expect(room.getByRole('button', { name: '結論の案を頼む' })).toBeHidden();

  // AI：受け取り、画面で書いた返事を根拠に結論の案を出す
  const pulled = ronten<{ status: string; digest: string }>(root, ['pull']);
  expect(pulled.status).toBe('new');
  expect(pulled.digest).toContain('代理で承認するのは課長代理です');
  ronten(
    root,
    ['apply'],
    JSON.stringify({
      ops: [
        {
          op: 'propose_conclusion',
          issue: 'I-001',
          text: '課長が不在のときは課長代理が承認し、課長代理も不在なら部長が承認する。',
          why: '発注元の返事による。',
          evidence: [{ path: 'answer:A-0001', quote: '代理で承認するのは課長代理です' }],
          risks: ['部長の承認の条件は確認中'],
        },
      ],
      message: '結論の案を出しました',
    }),
  );

  // 人：画面が読み直すと、結論の案の吹き出しが出る。その場で確定する
  const proposed = log.getByRole('listitem', { name: '結論の案' });
  await expect(proposed).toContainText('課長代理も不在なら部長が承認する', { timeout: 10_000 });
  await proposed.getByRole('button', { name: '確定する' }).click();
  await expect(log.getByRole('listitem', { name: '結論（確定）' })).toBeVisible();
  await expect(room).toContainText('結論（確定）：課長が不在のときは課長代理が承認し');
  await pageDoesNotScroll(page);

  // ダイアログは画面の中央に出る（左上に貼りつかない）
  await page.getByRole('button', { name: '使い方' }).click();
  const help = page.getByRole('dialog');
  const box = await help.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(Math.abs((box?.x ?? 0) * 2 + (box?.width ?? 0) - width)).toBeLessThan(4);
  await help.getByRole('button', { name: '閉じる' }).click();

  // 決まったことに出る（画面と書き出しの両方）
  await nav.getByRole('button', { name: '決まったこと' }).click();
  const settled = page.getByRole('list', { name: '決まったことの一覧' });
  await expect(settled).toContainText('経費の承認経路');
  await expect(settled).toContainText('課長が不在のときは課長代理が承認し');
  await pageDoesNotScroll(page);

  const out = path.join(root, 'knowledge');
  const book = ronten<{ files: string[] }>(root, ['knowledge', '--out', out]);
  expect(book.files).toContain('I-001.md');
  expect(fs.readFileSync(path.join(out, 'I-001.md'), 'utf8')).toContain('課長代理も不在なら部長が承認する');
});

test('狭い幅（320・390）でも、質問の案（3 点）のカードとルームが画面の右へはみ出さない。主ボタンは 1 つ', async ({
  page,
}) => {
  const read = ronten<{ sources: { path: string; hash: string }[] }>(root, ['next']);
  const src = read.sources[0];
  if (!src) throw new Error('next が資料を返さない');
  const evidence = [{ path: src.path, quote: '代理承認は、まだ決まっていない' }];
  const questions = [
    '課長が不在のときに、代理で承認する方は、どの役職の方になりますか。',
    '代理の方も不在のときは、だれが承認しますか。それとも、戻るまで待ちますか。',
    '代理で承認したことは、あとで課長に知らせる必要がありますか。',
  ];
  ronten(
    root,
    ['apply'],
    JSON.stringify({
      ops: [
        { op: 'add_issue', ref: 'a', title: '経費の承認経路', gist: '課長が不在のときに、だれが代わりに承認するか。' },
        ...questions.flatMap((text, i) => [
          { op: 'add_item', ref: `q${i}`, issue: '@a', party: '発注元', text, evidence },
          { op: 'draft', item: `@q${i}`, text },
        ]),
        { op: 'mark_read', path: src.path, hash: src.hash },
      ],
      message: '質問の案を 3 点',
    }),
  );
  const { url } = ronten<{ url: string }>(root, ['open', '--no-open']);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(url);
    const card = page.getByRole('region', { name: 'いまやること' });
    await expect(card).toContainText('発注元への質問の案（3 点）から、出すものを選ぶ');
    await nothingCutOff(page);
    await card.getByRole('button', { name: 'ルームで見る' }).click();
    const room = page.getByRole('main', { name: '論点のルーム' });
    await expect(room.getByRole('heading', { level: 2, name: '経費の承認経路' })).toBeVisible();
    await nothingCutOff(page);
    await expect(room.locator('.btn.primary:visible')).toHaveCount(1);
    // 開き直すと最後に開いていたルームへ戻る：次の幅は いま から確かめる
    await page.evaluate(() => window.localStorage.clear());
  }
});
