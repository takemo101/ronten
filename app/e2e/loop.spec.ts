// 実際の Chrome で、AI と人の往復を端から端まで通す。ビルド済みの skills/ronten/（ronten.js・public/app.html）を使う（先に pnpm build）。
//   AI：apply（人・論点・Backlog のスレッドの取り込み・決定の案・結論の案・送る文の下書き・きょうの報告）
//   → 人：きょうのカードで「決定にする」→「元に戻す」→ もう一度「決定にする」
//   → 人：論点で「結論にする」（関係する論点・チャットの吹き出し・「＋ 発言を記録」で会議の発言を記録）→ AI に聞く欄で聞く（広い幅では 4 列目）
//   → ベル（AI から）・ボード（カードから論点へ）・まとめの図 → まとめに要件（R-001）と結論が出る
//   → AI：pull で受け取る（受信箱が 1 つの往復になり、digest に人の確定が入る）
//   → 狭い幅（390・320px）でも広い幅（1440・2560px）でも、ページはスクロールせず、中身が右へはみ出さない
// もう 1 つ：AI が資料（Markdown の写し）を足す → 論点の欄の「資料」から開く → 図（Mermaid）が SVG に・数式が KaTeX に
//   （chunk はサーバーの /assets/ から読む）→ 直す（プレビュー → 保存）→ AI の digest に「人が直した資料」
//   → .drawio の写し（```drawio）が SVG になり、拡大でソース（draw.io）を見られる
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
        { op: 'add_issue', ref: 'move', title: 'データ移行', chapter: '移行' },
        {
          op: 'link',
          issue: '@notice',
          to: '@move',
          type: 'premise',
          note: '知らせを送るには、利用者の連絡先を移す必要がある。',
        },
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
  const issue = page.getByRole('region', { name: '論点', exact: true });
  const thread = page.getByRole('region', { name: 'スレッド', exact: true });
  await expect(thread.getByRole('article', { name: '決定', exact: true })).toContainText('R-001');
  await expect(thread).toContainText('山田発注元・生涯学習課・課長・決裁者');
  // チャット：客先（山田）の吹き出しは左、あなた（私）は右
  await expect(thread.getByRole('article', { name: '山田の発言' })).toContainText(REPLY);
  await expect(thread.locator('.said[data-own]')).toHaveCount(1);
  // 発言を記録：常設の入力は無い。ログの最後の「＋ 発言を記録」→ 記録のカード（相手には送られない）→ 吹き出しになる
  await expect(thread.getByRole('form')).toHaveCount(0);
  await thread.getByRole('button', { name: '発言を記録' }).click();
  const record = thread.getByRole('form', { name: '発言を記録' });
  await expect(record).toContainText('相手には送られません');
  await record.getByRole('combobox', { name: 'だれの発言' }).selectOption({ label: '山田（発注元・生涯学習課）' });
  await record.getByRole('textbox', { name: '本文' }).fill('打合せで、SMS は来年度と言われました。');
  await record.getByRole('button', { name: '記録する' }).click();
  await expect(thread.getByRole('form')).toHaveCount(0);
  await expect(
    thread.getByRole('article', { name: '山田の発言' }).filter({ hasText: 'SMS は来年度と言われました' }),
  ).toBeVisible();
  await expect(issue.getByRole('region', { name: '関係する論点' })).toContainText('データ移行');
  await issue.getByRole('button', { name: '結論にする' }).click();
  await expect(issue.getByRole('region', { name: '論点の結論' })).toContainText('確定');
  await pageDoesNotScroll(page);

  // 広い幅：4 列目の AI に聞く欄で、このスレッドについて聞く（定型の頼み → 送る → 答え待ちは「AI の番」）
  await page.setViewportSize({ width: 1500, height: 900 });
  const ai = page.getByRole('complementary', { name: 'AI に聞く' });
  await expect(ai).toBeVisible();
  await ai.getByRole('button', { name: '相手に何を聞けばいい？' }).click();
  await ai.getByRole('button', { name: '聞く', exact: true }).click();
  await expect(ai.getByRole('article', { name: 'あなたの問い' })).toContainText('相手に何を聞けばいい？');
  await expect(ai).toContainText('AI の番');
  await pageDoesNotScroll(page);
  await nothingCutOff(page);

  // ベル：AI から（きょうの報告）
  await page.getByRole('button', { name: /^お知らせ/ }).click();
  const bell = page.getByRole('dialog', { name: 'お知らせ' });
  await expect(bell.getByRole('region', { name: 'AI から' })).toContainText('Backlog から 2 件取り込み');
  await bell.getByRole('button', { name: '閉じる' }).click();

  // ボード：答えていない問いのある論点・スレッドの無い論点は「AI の番」。カードから論点を開き、← でボードへ
  await page.getByRole('group', { name: '論点の見せ方' }).getByRole('button', { name: 'ボード' }).click();
  const board = page.getByRole('region', { name: '論点のボード' });
  const aiLane = board.getByRole('region', { name: /^AI の番/ });
  await expect(aiLane).toContainText('予約の連絡手段');
  await expect(aiLane).toContainText('データ移行');
  await board.getByRole('button', { name: /データ移行/ }).click();
  await expect(issue.getByRole('heading', { level: 2 })).toHaveText('データ移行');
  await page.getByRole('button', { name: 'ボードへ戻る' }).click();
  await expect(board).toBeVisible();
  await page.getByRole('group', { name: '論点の見せ方' }).getByRole('button', { name: '一覧' }).click();
  await page.setViewportSize({ width: 1280, height: 720 });

  // まとめ：図（論点と章の点）と、要件の表と結論
  await nav.getByRole('button', { name: 'まとめ' }).click();
  await page.getByRole('group', { name: 'まとめの見せ方' }).getByRole('button', { name: '図' }).click();
  await expect(page.getByRole('group', { name: /^論点のつながりの図：論点 2・章 2・関連 1/ })).toBeVisible();
  await page.getByRole('group', { name: 'まとめの見せ方' }).getByRole('button', { name: '一覧' }).click();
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

  // 狭い幅・広い幅：ページはスクロールせず、はみ出さない
  for (const width of [390, 320, 1440, 2560]) {
    await page.setViewportSize({ width, height: width > 1000 ? 1000 : 760 });
    for (const name of ['きょう', '論点', '資料', 'まとめ', '人']) {
      await nav.getByRole('button', { name, exact: false }).first().click();
      await pageDoesNotScroll(page);
      await nothingCutOff(page);
    }
  }
});

test('資料：論点の欄から開くと、図（Mermaid）が SVG に・数式が KaTeX になる。直すと AI が読み直す番になる', async ({
  page,
}) => {
  ronten(
    root,
    ['apply'],
    JSON.stringify({
      ops: [
        { op: 'add_issue', ref: 'notice', title: '予約の連絡手段', chapter: '予約' },
        {
          op: 'add_material',
          ref: 'map',
          title: '予約の流れ図',
          issues: ['@notice'],
          from: { note: '中村さんからメールで受け取った draw.io の図' },
          text: [
            '# 予約の流れ図',
            '',
            '```drawio',
            '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>',
            '<mxCell id="a" value="予約を受ける" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="48" as="geometry"/></mxCell>',
            '<mxCell id="b" value="確保の知らせ" style="rounded=1;fillColor=#dae8fc;" vertex="1" parent="1"><mxGeometry x="200" y="0" width="140" height="48" as="geometry"/></mxCell>',
            '<mxCell id="e" style="endArrow=classic;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>',
            '</root></mxGraphModel>',
            '```',
            '',
          ].join('\n'),
        },
        {
          op: 'add_material',
          ref: 'flow',
          title: '予約の知らせの流れ',
          issues: ['@notice'],
          from: { path: 'docs/打合せ.md' },
          text: [
            '# 予約の知らせの流れ',
            '',
            '```mermaid',
            'flowchart LR',
            '  A[予約] --> B{在庫}',
            '  B -- あり --> C[確保の知らせ]',
            '  B -- なし --> D[順番待ち]',
            '```',
            '',
            '| 手段 | 今回 |',
            '|--|--|',
            '| メール | 対応 |',
            '',
            '費用は $c = 3n$ 円。',
            '',
          ].join('\n'),
        },
      ],
      message: '資料を足した',
    }),
  );
  const { url } = ronten<{ url: string }>(root, ['open', '--no-open']);
  await page.goto(url);
  await page.getByRole('navigation', { name: '画面' }).getByRole('button', { name: '論点' }).click();
  await page
    .getByRole('navigation', { name: '論点の一覧' })
    .getByRole('button', { name: /予約の連絡手段/ })
    .click();
  const issue = page.getByRole('region', { name: '論点', exact: true });
  await issue
    .getByRole('region', { name: '資料' })
    .getByRole('button', { name: /予約の知らせの流れ/ })
    .click();

  const reader = page.getByRole('region', { name: '資料を読む' });
  await expect(reader.getByRole('heading', { level: 2 })).toHaveText('予約の知らせの流れ');
  await expect(reader.getByRole('table')).toContainText('メール');
  const figure = reader.getByRole('figure', { name: '図' });
  await expect(figure).toHaveAttribute('data-state', 'ok');
  await expect(figure.locator('.md-diagram-svg svg')).toBeVisible();
  await expect(figure).toContainText('確保の知らせ');
  // 拡大：全画面のダイアログに図の写し。Esc で閉じる
  await figure.getByRole('button', { name: '図を拡大' }).click();
  // 拡大の題は、図の直前の見出し（ここでは資料の頭の見出し）
  const zoom = page.getByRole('dialog', { name: '予約の知らせの流れ' });
  await expect(zoom.locator('.zoom-stage svg')).toBeVisible();
  await zoom.getByRole('button', { name: '拡大', exact: true }).click();
  await expect(zoom).toContainText('%');
  await page.keyboard.press('Escape');
  await expect(zoom).toHaveCount(0);
  await expect(reader.locator('.md-math[data-state="ok"] .katex')).toBeVisible();
  await pageDoesNotScroll(page);
  await nothingCutOff(page);

  // 直す：エディタと並んだプレビュー（1100px は 2 列）で確かめて保存 → AI の digest に「人が直した資料」
  await reader.getByRole('button', { name: '直す' }).click();
  const editor = page.getByRole('region', { name: '資料を直す' });
  await editor
    .getByRole('textbox', { name: '本文（Markdown）' })
    .fill('# 予約の知らせの流れ\n\n- 確保したらメールで知らせる\n');
  await expect(editor.getByRole('region', { name: 'プレビュー' }).getByRole('listitem')).toHaveText(
    '確保したらメールで知らせる',
  );
  await nothingCutOff(page);
  await editor.getByRole('button', { name: '保存' }).click();
  await expect(reader.getByRole('listitem')).toHaveText('確保したらメールで知らせる');
  await expect(reader).toContainText('あなたが直した');

  // ← 論点で戻る
  await reader.getByRole('button', { name: '論点', exact: true }).click();
  await expect(issue.getByRole('heading', { level: 2 })).toHaveText('予約の連絡手段');

  // draw.io の写し：```drawio が SVG になる（chunk は /assets/drawioChunk.js）。拡大では draw.io のソース
  await issue
    .getByRole('region', { name: '資料' })
    .getByRole('button', { name: /予約の流れ図/ })
    .click();
  const drawio = reader.getByRole('figure', { name: '図' });
  await expect(drawio).toHaveAttribute('data-lang', 'drawio');
  await expect(drawio).toHaveAttribute('data-state', 'ok');
  await expect(drawio.locator('.md-diagram-svg svg')).toBeVisible();
  await expect(drawio).toContainText('確保の知らせ');
  await drawio.getByRole('button', { name: '図を拡大' }).click();
  const drawioZoom = page.getByRole('dialog', { name: '予約の流れ図' });
  await drawioZoom.getByRole('button', { name: 'draw.io のソースを見る' }).click();
  await expect(drawioZoom.getByRole('region', { name: 'draw.io のソース' })).toContainText('<mxGraphModel>');
  await page.keyboard.press('Escape');
  await expect(drawioZoom).toHaveCount(0);
  await pageDoesNotScroll(page);
  await nothingCutOff(page);

  const pulled = ronten<{ digest: string }>(root, ['pull']);
  expect(pulled.digest).toContain('予約の知らせの流れ');
});

test('場所を指して開く：open <ID> でその発言が出る → 戻る・再読み込み・合言葉の無いリンクでも同じ場所', async ({
  page,
}) => {
  const lines = Array.from({ length: 40 }, (_, i) => ({ key: `c${i}`, by: '山田', text: `${i + 1} 件目の連絡です。` }));
  ronten(
    root,
    ['apply'],
    JSON.stringify({
      ops: [
        { op: 'add_issue', ref: 'notice', title: '予約の連絡手段' },
        { op: 'add_issue', title: 'データ移行' },
        {
          op: 'ingest',
          thread: {
            key: 'backlog:LIB-12',
            issue: '@notice',
            channel: 'backlog',
            label: 'LIB-12',
            about: '予約の知らせ',
          },
          messages: lines,
        },
      ],
      message: '取り込み',
    }),
  );
  const { url } = ronten<{ url: string }>(root, ['open', 'M-0003', '--no-open']);
  await page.goto(url);
  const said = page.locator('[data-message="M-0003"]');
  // 合言葉は URL に残らず、場所だけが残る。長いスレッドの上の方の発言まで送る
  await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/#\/M-0003$/);
  await expect(said).toBeInViewport();
  await expect(said).toHaveAttribute('data-focus', '');

  await page.getByRole('navigation', { name: '画面' }).getByRole('button', { name: 'まとめ' }).click();
  await expect(page).toHaveURL(/#\/report$/);
  await page.goBack();
  await expect(said).toBeInViewport();
  await page.reload();
  await expect(said).toBeInViewport();

  // 無いもののリンク：スマホ幅の一覧でも、知らせが隠れない
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(page.url().replace(/#.*/, '#/S-099'));
  const notice = page.getByRole('alert');
  await expect(notice).toContainText('S-099 は開けません');
  await expect(page).toHaveURL(/#\/issues$/);
  await notice.getByRole('button', { name: '閉じる' }).click({ timeout: 3000 });
  await expect(notice).toHaveCount(0);

  // find が返す URL（合言葉なし）：画面を 1 度開いたブラウザなら、新しいタブで開ける
  const found = ronten<{ hits: { id: string; url: string }[] }>(root, ['find', 'データ移行']);
  const link = found.hits.find((h) => h.id === 'I-002')?.url ?? '';
  expect(link).not.toContain('t=');
  const tab = await page.context().newPage();
  await tab.goto(link);
  await expect(tab.getByRole('region', { name: '論点', exact: true }).getByRole('heading', { level: 2 })).toHaveText(
    'データ移行',
  );
});
