// 実際の Chrome で、AI と人の往復を端から端まで通す。ビルド済みの skills/ronten/（ronten.js・public/app.html）を使う（先に pnpm build）。
//   AI：apply（論点・ひとこと・質問・質問の案・あらすじ）
//   → 人：いまのカードの「ルームで見る」でルームへ → 質問のカードで「この質問で OK」→ コピー →「送り済みにする」→「元に戻す」
//     → もう一度送り済みにする
//   → AI：pull で受け取る（受信箱が 1 つの往復になる）
//   → 人：カードの「返事を貼る」で相手の返事を残す → 「…」の「追加で聞く」→ 右の AI に頼む欄の「結論の案を頼む」
//   → AI：pull で受け取り、結論の案を出す（根拠は画面で書いた返事）
//   → 人：結論のカードで「確定する」
//   → AI：結論を決まりに分ける（propose_fact）→ 人：結論のカードの下の候補で「選んだ 1 件を決まりにする」→ 決まったことに出る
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

test('ルームで質問を OK して送り、返事を書き、追加で聞き、結論を頼んで確定 1 回で決まりも決まったことに出る', async ({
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
  const ai = room.getByRole('complementary', { name: 'AI に頼む' });

  // 人：いまのカード（1 枚）から、あなたの番の論点のルームを開く
  const card = page.getByRole('region', { name: 'いまやること' });
  await expect(card).toContainText('経費の承認経路');
  await expect(page.getByRole('region', { name: 'あらすじ' })).toContainText('代理が決まっていない');
  await card.getByRole('button', { name: 'ルームで見る' }).click();
  await expect(room.getByRole('heading', { level: 2, name: '経費の承認経路' })).toBeVisible();
  await expect(ai).toBeVisible();
  await pageDoesNotScroll(page);

  // 人：質問のカードで、質問の案を OK する
  const question = room.getByRole('listitem', { name: '質問 K-0001' });
  await expect(question).toContainText('課長が不在の場合、代理で承認する方はどなたですか。');
  await question.getByRole('button', { name: 'この質問で OK' }).click();
  await expect(question.getByRole('button', { name: 'K-0001 を送り済みにする' })).toBeVisible();

  // 人：カードで コピー → 送り済みにする。押したあと 5 秒の「元に戻す」で戻し、もう一度送り済みにする
  await question.getByRole('button', { name: 'K-0001 をコピー' }).click();
  await question.getByRole('button', { name: 'K-0001 を送り済みにする' }).click();
  await expect(question).toContainText('返事待ち');
  await page.getByRole('status').getByRole('button', { name: '元に戻す' }).click();
  await expect(question.getByRole('button', { name: 'K-0001 を送り済みにする' })).toBeVisible();
  await question.getByRole('button', { name: 'K-0001 を送り済みにする' }).click();
  await expect(question).toContainText('返事待ち');
  // AI は待っていない：ヘッダの印に、伝えることの件数
  const aiMark = page.getByRole('banner').getByRole('button', { name: /^AI は画面を待っていません/ });
  await expect(aiMark).toHaveAccessibleName(/AI に伝えること \d+ 件/);

  // AI：受け取る（受信箱が 1 つの往復になる。2 度目は空）。印から件数が消える
  expect(ronten<{ status: string }>(root, ['pull']).status).toBe('new');
  expect(ronten<{ status: string }>(root, ['pull']).status).toBe('none');
  await expect(page.getByRole('banner').getByRole('button', { name: /AI に伝えること/ })).toHaveCount(0, {
    timeout: 10_000,
  });

  // 人：相手から返事が来た。カードの「返事を貼る」で、この質問への返事として残す（返事先は選ばない）
  await nav.getByRole('button', { name: '論点' }).click();
  await question.getByRole('button', { name: 'K-0001 の返事を貼る' }).click();
  const replyForm = question.getByRole('form', { name: 'K-0001 の返事を貼る' });
  await replyForm.getByRole('textbox').fill(REPLY);
  await replyForm.getByRole('button', { name: '返事を貼る' }).click();
  await expect(question.getByRole('listitem', { name: '返事 A-0001' })).toContainText('課長代理も不在なら');
  await expect(question).toContainText('済み');

  // 人：その返事に追加で聞く（カードの「…」から。書いた問いは OK 済みの質問のカードになる）
  await question.getByRole('button', { name: 'K-0001 の操作' }).click();
  await page.getByRole('menuitem', { name: '追加で聞く' }).click();
  const more = question.getByRole('form', { name: 'K-0001 に追加で聞く' });
  await more
    .getByRole('textbox', { name: '追加で聞くこと' })
    .fill('部長が承認するのは、課長と課長代理がどちらも不在のときだけですか。');
  await more.getByRole('button', { name: '追加で聞く' }).click();
  await expect(
    room.getByRole('listitem', { name: '質問 K-0002' }).getByRole('button', { name: 'K-0002 を送り済みにする' }),
  ).toBeVisible();

  // 人：右の AI に頼む欄で、結論の案を頼む
  await ai.getByRole('button', { name: '結論の案を頼む' }).click();
  await expect(ai).toContainText('結論の案を頼みました');

  // AI：受け取り、画面で書いた返事を根拠に結論の案を出す（決まったことの行つき）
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
          text: '**課長が不在のときは課長代理が承認し、課長代理も不在なら部長が承認する。**',
          why: '発注元の返事による。',
          evidence: [{ path: 'answer:A-0001', quote: '代理で承認するのは課長代理です' }],
          risks: ['部長の承認の条件は確認中'],
          facts: [
            {
              text: '課長が不在のときは、課長代理が経費を承認する。',
              evidence: [{ path: 'answer:A-0001', quote: '代理で承認するのは課長代理です' }],
            },
          ],
        },
      ],
      message: '結論の案を出しました',
    }),
  );

  // 人：画面が読み直すと、結論のカードに案と決まったことの行が出る。その場で確定する（1 回で行も決まったことに）
  const conclusion = room.getByRole('region', { name: '結論' });
  await expect(conclusion).toContainText('課長代理も不在なら部長が承認する', { timeout: 10_000 });
  await expect(conclusion).toContainText('課長が不在のときは、課長代理が経費を承認する。');
  await expect(conclusion).toContainText('発注元と合意');
  await conclusion.getByRole('button', { name: '確定する' }).click();
  await expect(conclusion).toContainText('結論（確定）');
  await expect(conclusion).toContainText('決まったこと（1）');
  await expect(room.getByRole('region', { name: '決まりの候補' })).toHaveCount(0);
  await pageDoesNotScroll(page);

  // 使い方は右から出るシート（ベル・詳しくと同じ。右の端に付き、左上に貼りつかない）
  await page.getByRole('button', { name: '使い方' }).click();
  const help = page.getByRole('dialog');
  const box = await help.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) - width)).toBeLessThan(4);
  expect(box?.x ?? 0).toBeGreaterThan(0);
  await help.getByRole('button', { name: '閉じる' }).click();

  // 決まったことに出る（画面と書き出しの両方）
  await nav.getByRole('button', { name: '決まったこと' }).click();
  const settled = page.getByRole('list', { name: '決まったことの一覧' });
  await expect(settled).toContainText('経費の承認経路');
  await expect(settled).toContainText('課長が不在のときは課長代理が承認し');
  const fact = settled.getByRole('listitem', { name: '決まり D-0001' });
  await expect(fact).toContainText('課長が不在のときは、課長代理が経費を承認する。');
  await fact.getByRole('button', { name: /課長代理が経費を承認する/ }).click();
  await expect(fact).toContainText('根拠（1）');
  await pageDoesNotScroll(page);

  const out = path.join(root, 'knowledge');
  const book = ronten<{ files: string[] }>(root, ['knowledge', '--out', out]);
  expect(book.files).toContain('I-001.md');
  expect(fs.readFileSync(path.join(out, 'I-001.md'), 'utf8')).toContain('課長代理も不在なら部長が承認する');
});

test('狭い幅（320・390）でも、質問の案（3 件）のカードとルームが画面の右へはみ出さない。主ボタンは 1 つ', async ({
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
    await expect(card).toContainText('発注元への質問の案（3 件）から、出すものを選ぶ');
    await nothingCutOff(page);
    await card.getByRole('button', { name: 'ルームで見る' }).click();
    const room = page.getByRole('main', { name: '論点のルーム' });
    await expect(room.getByRole('heading', { level: 2, name: '経費の承認経路' })).toBeVisible();
    await nothingCutOff(page);
    await expect(room.locator('.btn.primary:visible')).toHaveCount(1);
    // 狭い幅の AI に頼む欄は、下から開くシート（はみ出さない）。Esc で閉じる
    await room.getByRole('button', { name: 'AI に頼む', exact: true }).click();
    await expect(room.getByRole('complementary', { name: 'AI に頼む' })).toBeVisible();
    await nothingCutOff(page);
    await page.keyboard.press('Escape');
    await expect(room.getByRole('complementary', { name: 'AI に頼む' })).toBeHidden();
    // 開き直すと最後に開いていたルームへ戻る：次の幅は いま から確かめる
    await page.evaluate(() => window.localStorage.clear());
  }
});

test('ファビコンは HTML に入れた data: の画像で、画面は外へ通信しない', async ({ page }) => {
  const { url } = ronten<{ url: string }>(root, ['open', '--no-open']);
  const origin = new URL(url).origin;
  const outside: string[] = [];
  page.on('request', (r) => {
    const to = r.url();
    if (!to.startsWith(`${origin}/`) && !to.startsWith('data:')) outside.push(to);
  });
  await page.goto(url);
  await expect(page.getByRole('region', { name: 'いまやること' })).toBeVisible();

  const icon = await page.evaluate(async () => {
    const href = document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '';
    const image = new Image();
    const { promise, resolve } = Promise.withResolvers<boolean>();
    image.onload = () => resolve(image.naturalWidth > 0);
    image.onerror = () => resolve(false);
    image.src = href;
    return { href, loaded: await promise };
  });
  expect(icon.href).toMatch(/^data:image\/svg\+xml,/);
  expect(icon.loaded).toBe(true);
  // HTML の中に、外を指す src・href が無い
  const links = await page.evaluate(() =>
    [...document.querySelectorAll('[src], [href]')].map((e) => e.getAttribute('src') ?? e.getAttribute('href') ?? ''),
  );
  expect(links.filter((l) => /^(https?:)?\/\//i.test(l))).toEqual([]);
  expect(outside).toEqual([]);
});
