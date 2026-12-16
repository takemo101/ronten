// view の zod の形（画面が受け取る境界で parse する）：状態から作った本物の view が通り、壊れた view は場所つきで落ちる。内容はすべて作り物。
import { describe, expect, test } from 'vitest';
import { buildView, type RoundRecord, type State } from '../../src/shared';
import { bootSchema, viewSchema } from '../../src/shared/model/viewSchema';
import { ai, human, LATER, memoryCtx, memoryMaterials, NOW, seeded, testConfig } from './support';

const BODY = '# 見積の条件\n\n- 予約の通知はメールだけ\n';

/**
 * 見本（seeded）に：論点 2 つ目と関連・決定（確定して R-001）・結論の案・AI の解説と下書き・資料 2 つ（1 つは削除）・
 * 概要ときょうの報告・人の問いと、削除したメモ・名簿に無い発言者
 */
function project(): State {
  let s = ai(
    seeded(),
    [
      { op: 'add_issue', ref: 'fee', title: '延滞の扱い', chapter: '貸出' },
      { op: 'link', issue: '@fee', to: 'I-001', type: 'premise', note: '連絡手段が決まってから延滞の知らせを決める' },
      {
        op: 'ingest',
        thread: {
          key: 'slack:C01/1',
          issue: 'I-001',
          channel: 'slack',
          label: '#lib-dev',
          about: '予約の連絡はメールか',
        },
        messages: [{ key: 'ts2', by: '中央館の鈴木', at: '2026-03-31T10:00', text: '窓口でも知らせたいです。' }],
      },
      {
        op: 'propose_decision',
        thread: 'S-001',
        message: 'M-0001',
        quote: '予約の連絡はメールで送ってください。',
        text: '予約の連絡はメールで送る',
        agreed: ['山田'],
      },
      { op: 'note', thread: 'S-001', text: 'SMS は課金が要るので、客先は見送りの意向。' },
      { op: 'draft', thread: 'S-001', text: '窓口での知らせは次期でよいか、ご確認ください。' },
      { op: 'add_material', title: '見積の条件', issues: ['I-001'], from: { note: '山田さんのメール' }, text: BODY },
      { op: 'add_material', title: '古い窓口の案', issues: ['I-001'], from: { note: '前の打合せ' }, text: '毎日\n' },
      { op: 'overview', text: '見本図書館の予約システムを作り直す。' },
      { op: 'brief', text: '予約の連絡の決定の案を 1 件出しました。' },
    ],
    memoryCtx({}, LATER),
  );
  s = human(s, { op: 'confirm_decision', decision: 'D-0001' }, LATER);
  s = ai(s, [
    {
      op: 'propose_conclusion',
      issue: 'I-001',
      text: '予約の連絡はメールで送る。',
      agreed: ['山田'],
      decisions: ['D-0001'],
    },
  ]);
  s = human(s, { op: 'ask_ai', thread: null, issue: 'I-001', text: 'SMS を見送る理由は？' }, LATER);
  s = human(s, { op: 'memo', thread: 'S-001', issue: null, text: '窓口の受付は課長に聞く' }, LATER);
  s = human(s, { op: 'delete_message', message: 'M-0006' }, LATER);
  return human(s, { op: 'delete_material', material: 'A-002' }, LATER);
}

const ROUNDS: readonly RoundRecord[] = [
  { n: 1, by: 'ai', at: NOW, ops: [], message: '取り込みました', changes: ['論点を 1 つ足した'] },
];

/** サーバーが送る形（JSON を通す。undefined の欄は落ちる） */
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function projectView() {
  return buildView(project(), testConfig(), {
    mode: 'live',
    now: LATER,
    rounds: ROUNDS,
    materials: memoryMaterials(new Map([['A-001', BODY]])),
  });
}

describe('view の形', () => {
  test('状態から作った view（関連・決定・結論・資料・ゴミ箱・問い・報告・往復を含む）は、そのままの値で通る', () => {
    const view = projectView();
    expect(view.trash.length).toBeGreaterThan(0);
    expect(view.unknownSpeakers.length).toBeGreaterThan(0);
    expect(view.issues[0]?.conclusion).not.toBeNull();
    const sent = wire(view);
    expect(viewSchema.parse(sent)).toEqual(sent);
  });

  test('ホスト型の view（host の欄）も通る', () => {
    const view = {
      ...projectView(),
      mode: 'host',
      host: { publishedAt: LATER, user: 'yamada@example.com', pending: 2 },
    };
    expect(viewSchema.parse(wire(view))).toMatchObject({ mode: 'host', host: { pending: 2 } });
  });

  test('知らない欄があっても通る（出力からは外れる）', () => {
    const sent = wire(projectView()) as { issues: Record<string, unknown>[] };
    const extended = { ...sent, later: 1, issues: sent.issues.map((i) => ({ ...i, later: true })) };
    const r = viewSchema.safeParse(extended);
    expect(r.success).toBe(true);
  });

  test('壊れた view は、最初の問題の場所で落ちる', () => {
    const sent = wire(projectView()) as { issues: Record<string, unknown>[]; threads: Record<string, unknown>[] };
    const badId = viewSchema.safeParse({ ...sent, issues: [{ ...sent.issues[0], id: '論点1' }] });
    expect(badId.success).toBe(false);
    expect(badId.error?.issues[0]?.path).toEqual(['issues', 0, 'id']);
    const { messages: _dropped, ...noMessages } = sent.threads[0] ?? {};
    const missing = viewSchema.safeParse({ ...sent, threads: [noMessages] });
    expect(missing.error?.issues[0]?.path).toEqual(['threads', 0, 'messages']);
    expect(viewSchema.safeParse({ ...sent, mode: 'remote' }).success).toBe(false);
  });
});

describe('起動データの形', () => {
  test('static は view が要る。live・host は view が null でよい（最初の view をサーバーから読む）', () => {
    expect(bootSchema.safeParse({ mode: 'live', view: null }).success).toBe(true);
    expect(bootSchema.safeParse({ mode: 'host', view: null }).success).toBe(true);
    const staticBoot = bootSchema.safeParse({ mode: 'static', view: null });
    expect(staticBoot.error?.issues[0]?.path).toEqual(['view']);
    const view = wire({ ...projectView(), mode: 'static' });
    expect(bootSchema.parse({ mode: 'static', view, materialTexts: { 'A-001': BODY } })).toEqual({
      mode: 'static',
      view,
      materialTexts: { 'A-001': BODY },
    });
  });
});
