// 見本の view（作り物の案件。画面のテストと、開発（pnpm dev）の見るだけの画面で使う。vite.config.ts の alias `ronten-dev-sample`）。
// 形は View の型で確かめる。中身は画面で確かめたいものを 1 つずつ含む：
//   人 4 人（あなた・社内・客先 2 人（決裁者 1 人））／論点 3 つ（結論の案・確定・無し）／スレッド 5 つ（未分類 1 つ・返事が遅れている 1 つ）／
//   決定（確定・案・次期）／送る文の下書き／全体の問いと答え／だれか分からない発言者／
//   論点の関連 2 つ（予約の連絡手段 → データ移行：前提、延滞の扱い → 予約の連絡手段：関連。相手の側には入る向きで）／
//   資料 3 つ（図・表・数式・脚注・コードを含む打合せ資料、人が直した試算、削除した古い画面案（削除したもの）。本文は SAMPLE_MATERIAL_TEXTS）。
// 純粋なモジュールのテストは、作り物の最小の view（emptyView に message・thread・decision・material・issue で要るものだけ）を使う。
import { decisionId, issueId, materialId, messageId, personId, threadId } from '../../src/shared/ids';
import type {
  Channel,
  DecisionKind,
  MessageKind,
  PersonSide,
  View,
  ViewDecision,
  ViewIssue,
  ViewMaterial,
  ViewMessage,
  ViewPerson,
  ViewThread,
} from '../../src/shared/model';

export const SAMPLE_PROJECT = '見本市の貸出予約システム更新';

const AT = '2026-12-01T09:00:00.000Z';

export const ME = personId(1);
export const SUZUKI = personId(2);
export const YAMADA = personId(3);
export const SATO = personId(4);

export const I_NOTICE = issueId(1);
export const I_LATE_FEE = issueId(2);
export const I_MIGRATION = issueId(3);

export const S_BACKLOG = threadId(1);
export const S_QA = threadId(2);
export const S_SLACK = threadId(3);
export const S_MAIL = threadId(4);
export const S_UNSORTED = threadId(5);

export const D_MAIL_OK = decisionId(1);
export const D_SMS = decisionId(2);
export const D_LATE_NEXT = decisionId(3);

/** 関連の「なぜ」 */
const NOTE_SAME_CHANNEL = '延滞の知らせも、予約の知らせと同じ手段で送る。';
const NOTE_CONTACTS = '知らせを送るには、利用者の連絡先を旧システムから移す必要がある。';

/** 送る文の下書き・全体の問いと答え・だれか分からない発言者のメッセージ */
export const M_DRAFT = messageId(4);
export const M_ASK = messageId(10);
export const M_ANSWER = messageId(11);

/**
 * 資料：打合せ資料（図・表・数式・脚注・コード）・人が直した試算（Slack の発言に添付）・削除した古い画面案（削除したものに入る）・
 * AI がまとめた整理（draw.io の図。もとにした発言・決定・資料つき）
 */
export const A_FLOW = materialId(1);
export const A_FEE = materialId(2);
export const A_OLD = materialId(3);
export const A_SUMMARY = materialId(4);

/** 試算が添付された発言（Slack の #lib-dev） */
export const M_FEE_SAID = messageId(5);

/** 見本の draw.io の図（圧縮しない mxGraphModel） */
export const SAMPLE_DRAWIO = [
  '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>',
  '<mxCell id="a" value="予約を受ける" style="rounded=1;whiteSpace=wrap;" vertex="1" parent="1"><mxGeometry x="0" y="40" width="120" height="48" as="geometry"/></mxCell>',
  '<mxCell id="b" value="確保の知らせ（メール）" style="rounded=1;whiteSpace=wrap;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="180" y="40" width="160" height="48" as="geometry"/></mxCell>',
  '<mxCell id="c" value="SMS（次期）" style="rounded=1;dashed=1;whiteSpace=wrap;" vertex="1" parent="1"><mxGeometry x="180" y="130" width="160" height="48" as="geometry"/></mxCell>',
  '<mxCell id="e1" style="endArrow=classic;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>',
  '<mxCell id="e2" value="次期" style="endArrow=classic;dashed=1;" edge="1" parent="1" source="a" target="c"><mxGeometry relative="1" as="geometry"/></mxCell>',
  '</root></mxGraphModel>',
].join('\n');

/** 資料の本文（live はサーバーの GET /api/material/:id・static は起動データの materialTexts が返すもの） */
export const SAMPLE_MATERIAL_TEXTS: Readonly<Record<string, string>> = {
  [A_FLOW]: [
    '# 予約の知らせの流れ',
    '',
    '打合せ資料（11/28）を Markdown にした写し。**元の資料に忠実**に写した[^1]。',
    '',
    '## 流れ',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[予約を受ける] --> B{在庫あり}',
    '  B -- はい --> C[確保の知らせ]',
    '  B -- いいえ --> D[順番待ち]',
    '```',
    '',
    '## 知らせの手段',
    '',
    '| 手段 | 今回 | 費用（月） |',
    '|:--|:--:|--:|',
    '| メール | 対応 | 0 円 |',
    '| SMS | 次期 | 約 3 万円 |',
    '',
    '> [!NOTE]',
    '> SMS の費用は、送る通数 $n$ に比例する：$$c = 3n$$',
    '',
    '## まだ確かめること',
    '',
    '- [x] メールの文面の案',
    '- [ ] 迷惑メールに入らないか',
    '',
    '```ts',
    "const notice = { kind: 'mail', retry: 3 }; // 再送は 3 回",
    '```',
    '',
    '[^1]: 読めなかった手書きの欄は「（読めない）」と書いた。',
    '',
  ].join('\n'),
  [A_FEE]: [
    '# 延滞料の試算',
    '',
    '山田さんのメールの表。',
    '',
    '| 日数 | 金額 |',
    '|--:|--:|',
    '| 1〜7 日 | 0 円 |',
    '| 8 日〜 | 10 円／日 |',
    '',
    '$$',
    'fee = 10 \\times (d - 7)',
    '$$',
    '',
  ].join('\n'),
  [A_OLD]: '# 古い画面案\n\n予約の画面の古い案。\n',
  [A_SUMMARY]: [
    '# 予約の知らせの整理',
    '',
    '「予約の連絡手段」の発言・決定・打合せ資料から、AI がまとめた。',
    '',
    '```drawio',
    SAMPLE_DRAWIO,
    '```',
    '',
    '| 手段 | 扱い | もとにした決定 |',
    '|:--|:--|:--|',
    '| メール | 今回 | R-001 |',
    '| SMS | 次期（案） | 決定の案 |',
    '',
  ].join('\n'),
};

function person(
  n: number,
  name: string,
  side: PersonSide,
  extra: Partial<Pick<ViewPerson, 'org' | 'role' | 'decider' | 'aliases' | 'threads' | 'agreed'>> = {},
): ViewPerson {
  return {
    id: personId(n),
    name,
    org: '',
    role: '',
    side,
    decider: false,
    aliases: [],
    created: AT,
    updated: AT,
    threads: 0,
    agreed: 0,
    ...extra,
  };
}

export function message(
  n: number,
  thread: ViewThread['id'] | null,
  issue: ViewIssue['id'] | null,
  kind: MessageKind,
  text: string,
  extra: Partial<ViewMessage> = {},
): ViewMessage {
  return {
    id: messageId(n),
    thread,
    issue,
    kind,
    by: null,
    name: null,
    at: null,
    text,
    key: null,
    url: null,
    evidence: null,
    replyTo: null,
    about: null,
    draft: null,
    material: null,
    author: 'ai',
    deleted: null,
    created: AT,
    answered: false,
    done: false,
    cleared: false,
    ...extra,
  };
}

export function thread(
  n: number,
  issue: ViewIssue['id'] | null,
  channel: Channel,
  label: string,
  about: string,
  messages: readonly ViewMessage[],
  extra: Partial<ViewThread> = {},
): ViewThread {
  const said = messages.filter((m) => m.kind === 'said');
  const last = said.at(-1);
  return {
    id: threadId(n),
    key: `${channel}:${label}`,
    issue,
    channel,
    label,
    about,
    with: [],
    url: null,
    path: null,
    settled: false,
    reviewedAt: AT,
    deleted: null,
    created: AT,
    updated: AT,
    state: 'open',
    waitingSince: null,
    late: false,
    unread: false,
    messages,
    decisions: [],
    last: last ? { by: last.by, name: last.name, text: last.text, at: last.at } : null,
    activity: AT,
    ...extra,
  };
}

export function decision(
  n: number,
  issue: ViewIssue['id'],
  text: string,
  kind: DecisionKind,
  extra: Partial<ViewDecision> = {},
): ViewDecision {
  return {
    id: decisionId(n),
    issue,
    thread: null,
    message: null,
    quote: null,
    text,
    kind,
    agreed: [YAMADA],
    status: 'active',
    number: null,
    replaces: [],
    by: 'ai',
    reason: null,
    created: AT,
    updated: AT,
    decidedAt: null,
    state: 'active',
    supersededBy: null,
    label: null,
    ...extra,
  };
}

export function material(
  n: number,
  title: string,
  issues: readonly ViewIssue['id'][],
  extra: Partial<ViewMaterial> = {},
): ViewMaterial {
  const text = SAMPLE_MATERIAL_TEXTS[materialId(n)] ?? '';
  return {
    id: materialId(n),
    title,
    issues: [...issues],
    kind: 'copy',
    from: { path: null, note: null },
    basis: { messages: [], decisions: [], materials: [] },
    attached: [],
    by: 'ai',
    hash: `sample-${n}`,
    aiRead: AT,
    deleted: null,
    created: AT,
    updated: AT,
    edited: false,
    missing: false,
    lines: text.split('\n').length,
    conversationBasis: 0,
    ...extra,
  };
}

function counts(extra: Partial<ViewIssue['counts']> = {}): ViewIssue['counts'] {
  return { threads: 0, active: 0, pending: 0, waiting: 0, late: 0, unread: 0, ...extra };
}

/** 論点（純粋なモジュールのテストの、作り物の最小の view の部品） */
export function issue(n: number, title: string, extra: Partial<ViewIssue> = {}): ViewIssue {
  return {
    id: issueId(n),
    title,
    chapter: null,
    status: 'open',
    mergedInto: null,
    conclusion: null,
    threads: [],
    decisions: [],
    links: [],
    counts: counts(),
    deleted: null,
    created: AT,
    updated: AT,
    activity: AT,
    ...extra,
  };
}

/** 中身の無い view（純粋なモジュールのテストは、これに要るものだけを足す） */
export function emptyView(extra: Partial<View> = {}): View {
  return {
    mode: 'live',
    project: SAMPLE_PROJECT,
    generatedAt: AT,
    me: null,
    people: [],
    unknownSpeakers: [],
    issues: [],
    threads: [],
    decisions: [],
    materials: [],
    asks: [],
    aiCleared: {},
    trash: [],
    todo: [],
    lint: [],
    overview: null,
    brief: null,
    sources: { total: 0, unread: 0, changed: 0, missing: 0 },
    ai: { live: false },
    recent: [],
    inbox: { count: 0, changes: [], issues: [] },
    replyDays: 7,
    timezone: 'Asia/Tokyo',
    ...extra,
  };
}

/** 見本の view（毎回、新しい値） */
export function sampleView(mode: View['mode'] = 'live'): View {
  const people = [
    person(1, '私', 'me', { org: '開発会社', role: 'PM', threads: 3 }),
    person(2, '鈴木', 'us', { org: '開発会社', role: '開発リーダー', aliases: ['suzuki.k'], threads: 1 }),
    person(3, '山田', 'client', {
      org: '発注元・生涯学習課',
      role: '課長',
      decider: true,
      aliases: ['山田 太郎'],
      threads: 2,
      agreed: 2,
    }),
    person(4, '佐藤', 'client', {
      org: '発注元・中央館',
      role: '窓口担当',
      aliases: ['中央館 佐藤'],
      threads: 1,
      agreed: 1,
    }),
  ];

  const backlog = thread(
    1,
    I_NOTICE,
    'backlog',
    'LIB-12',
    '予約の連絡手段',
    [
      message(1, S_BACKLOG, I_NOTICE, 'said', '予約の連絡はメールだけでよいですか。SMS も要りますか。', {
        by: ME,
        at: '2026-11-28',
        key: 'c1',
      }),
      message(2, S_BACKLOG, I_NOTICE, 'said', 'SMS は今回は見送ります。来年度に予算が付けば入れたいです。', {
        by: YAMADA,
        at: '2026-11-30',
        key: 'c2',
      }),
      message(4, S_BACKLOG, I_NOTICE, 'draft', '承知しました。SMS は次期の検討として記録しておきます。'),
    ],
    { with: [YAMADA], url: 'https://example.com/LIB-12', decisions: [D_SMS], activity: '2026-11-30T10:00:00.000Z' },
  );
  const qa = thread(
    2,
    I_NOTICE,
    'qa',
    'No.14',
    '予約の確保の知らせ',
    [
      message(3, S_QA, I_NOTICE, 'said', '確保の知らせはメールで送ってください。', {
        by: SATO,
        at: '2026-11-25',
        key: 'r14',
        evidence: {
          path: 'docs/要件QA.xlsx',
          lines: [14, 14],
          quote: '確保の知らせはメールで送ってください。',
          hash: 'sample-hash',
          verified: true,
          outdated: false,
        },
      }),
    ],
    {
      with: [SATO],
      path: 'docs/要件QA.xlsx',
      settled: true,
      state: 'settled',
      decisions: [D_MAIL_OK],
      activity: '2026-11-25T10:00:00.000Z',
    },
  );
  const slack = thread(
    3,
    I_LATE_FEE,
    'slack',
    '#lib-dev',
    '延滞の扱い',
    [
      message(5, S_SLACK, I_LATE_FEE, 'said', '延滞料は今回は入れない方向で、発注元に確かめます。', {
        by: SUZUKI,
        at: '2026-11-20T15:00',
      }),
      message(6, S_SLACK, I_LATE_FEE, 'said', '発注元に延滞料の扱いを確かめました。返事待ちです。', {
        by: ME,
        at: '2026-11-21T09:30',
      }),
    ],
    {
      with: [SUZUKI],
      state: 'waiting',
      waitingSince: '2026-11-21T09:30',
      late: true,
      decisions: [D_LATE_NEXT],
      activity: '2026-11-21T09:30:00.000Z',
    },
  );
  const mail = thread(
    4,
    I_MIGRATION,
    'mail',
    '11/27 のメール',
    '旧システムのデータ移行',
    [
      message(7, S_MAIL, I_MIGRATION, 'said', '旧システムの貸出履歴は 3 年分を移してください。', {
        name: 'lib-support',
        at: '2026-11-27',
      }),
    ],
    { with: [YAMADA], unread: true, activity: '2026-11-27T10:00:00.000Z' },
  );
  const unsorted = thread(
    5,
    null,
    'slack',
    '#lib-support',
    '休館日の表示',
    [
      message(8, S_UNSORTED, null, 'said', '休館日はトップページにも出したいです。', {
        name: 'lib-support',
        at: '2026-12-01T08:00',
      }),
    ],
    { unread: true, activity: '2026-12-01T08:00:00.000Z' },
  );

  const decisions = [
    decision(1, I_NOTICE, '予約の確保の知らせはメールで送る。', '今回対応', {
      thread: S_QA,
      message: messageId(3),
      quote: '確保の知らせはメールで送ってください。',
      agreed: [SATO, YAMADA],
      number: 1,
      label: 'R-001',
      decidedAt: '2026-11-26T09:00:00.000Z',
    }),
    decision(2, I_NOTICE, 'SMS での知らせは次期に回す。', '次期', {
      thread: S_BACKLOG,
      message: messageId(2),
      quote: 'SMS は今回は見送ります。',
      status: 'proposed',
      state: 'proposed',
    }),
    decision(3, I_LATE_FEE, '延滞料の計算は次期に回す。', '次期', {
      thread: S_SLACK,
      agreed: [YAMADA],
      number: 2,
      label: 'R-002',
      decidedAt: '2026-11-22T09:00:00.000Z',
      by: 'human',
    }),
  ];

  const issues: ViewIssue[] = [
    {
      id: I_NOTICE,
      title: '予約の連絡手段',
      chapter: '予約',
      status: 'open',
      mergedInto: null,
      deleted: null,
      conclusion: {
        text: '予約の知らせはメールで送る。SMS は次期に回す。',
        agreed: [YAMADA, SATO],
        decisions: [D_MAIL_OK, D_SMS],
        state: 'proposed',
        by: 'ai',
        at: AT,
        decidedAt: null,
        reason: null,
        review: false,
      },
      threads: [S_BACKLOG, S_QA],
      decisions: [D_MAIL_OK, D_SMS],
      links: [
        { type: 'relates', dir: 'in', issue: I_LATE_FEE, title: '延滞の扱い', note: NOTE_SAME_CHANNEL },
        { type: 'premise', dir: 'out', issue: I_MIGRATION, title: 'データ移行', note: NOTE_CONTACTS },
      ],
      counts: counts({ threads: 2, active: 1, pending: 2 }),
      created: AT,
      updated: AT,
      activity: '2026-11-30T10:00:00.000Z',
    },
    {
      id: I_LATE_FEE,
      title: '延滞の扱い',
      chapter: '貸出',
      status: 'open',
      mergedInto: null,
      deleted: null,
      conclusion: {
        text: '延滞料は今回は入れない。',
        agreed: [YAMADA],
        decisions: [D_LATE_NEXT],
        state: 'approved',
        by: 'human',
        at: AT,
        decidedAt: '2026-11-23T09:00:00.000Z',
        reason: null,
        review: false,
      },
      threads: [S_SLACK],
      decisions: [D_LATE_NEXT],
      links: [{ type: 'relates', dir: 'out', issue: I_NOTICE, title: '予約の連絡手段', note: NOTE_SAME_CHANNEL }],
      counts: counts({ threads: 1, active: 1, waiting: 1, late: 1 }),
      created: AT,
      updated: AT,
      activity: '2026-11-21T09:30:00.000Z',
    },
    {
      id: I_MIGRATION,
      title: 'データ移行',
      chapter: null,
      status: 'open',
      mergedInto: null,
      deleted: null,
      conclusion: null,
      threads: [S_MAIL],
      decisions: [],
      links: [{ type: 'premise', dir: 'in', issue: I_NOTICE, title: '予約の連絡手段', note: NOTE_CONTACTS }],
      counts: counts({ threads: 1, unread: 1 }),
      created: AT,
      updated: AT,
      activity: '2026-11-27T10:00:00.000Z',
    },
  ];

  return {
    mode,
    project: SAMPLE_PROJECT,
    generatedAt: '2026-12-02T00:00:00.000Z',
    me: ME,
    people,
    unknownSpeakers: [{ name: 'lib-support', count: 2, threads: [S_MAIL, S_UNSORTED] }],
    issues,
    threads: [backlog, qa, slack, mail, unsorted],
    decisions,
    materials: [
      material(1, '予約の知らせの流れ（打合せ資料）', [I_NOTICE], {
        from: { path: 'docs/打合せ資料.pdf', note: null },
        updated: '2026-11-29T09:00:00.000Z',
      }),
      material(2, '延滞料の試算', [I_LATE_FEE, I_NOTICE], {
        from: { path: null, note: '山田さんからメールで受け取った表' },
        attached: [M_FEE_SAID],
        by: 'human',
        edited: true,
        updated: '2026-11-30T09:00:00.000Z',
      }),
      material(4, '予約の知らせの整理', [I_NOTICE], {
        kind: 'summary',
        from: { path: null, note: '私に頼まれて AI がまとめた' },
        basis: { messages: [messageId(3), messageId(2)], decisions: [D_MAIL_OK, D_SMS], materials: [A_FLOW] },
        updated: '2026-12-01T09:00:00.000Z',
      }),
    ],
    asks: [
      message(10, null, null, 'ask', 'まだ決まっていない大きなことは？', {
        by: ME,
        author: 'human',
        answered: true,
      }),
      message(11, null, null, 'note', '**データ移行**の範囲がまだ決まっていません。', { replyTo: M_ASK }),
    ],
    aiCleared: {},
    trash: [
      {
        kind: 'material',
        id: A_OLD,
        title: '古い画面案',
        deleted: { at: '2026-11-28T09:00:00.000Z', by: 'ai', reason: '新しい版に置き換えた' },
        issue: null,
        thread: null,
        threads: 0,
      },
    ],
    todo: [
      { kind: 'conclusion', issue: I_NOTICE, thread: null, decision: null, name: null },
      { kind: 'decision', issue: I_NOTICE, thread: S_BACKLOG, decision: D_SMS, name: null },
      { kind: 'speaker', issue: null, thread: null, decision: null, name: 'lib-support' },
    ],
    lint: [
      {
        kind: 'stale-summary',
        target: A_SUMMARY,
        reasons: [`論点 ${I_NOTICE} で、この資料のあとに決定 ${D_MAIL_OK} が確定した`],
      },
    ],
    overview: { text: '市の図書館の貸出予約システムを更新する。', at: AT, round: 2 },
    brief: {
      text: 'Backlog から 2 件取り込み、決定の案を 1 件出しました。延滞の扱いは返事が遅れています。',
      at: AT,
      round: 3,
      behind: 0,
    },
    sources: { total: 2, unread: 0, changed: 0, missing: 0 },
    ai: { live: false },
    recent: [
      { n: 3, by: 'ai', at: AT, message: '取り込みました', changes: ['S-001「予約の連絡手段」に 2 件取り込んだ'] },
    ],
    inbox: { count: 0, changes: [], issues: [] },
    replyDays: 7,
    timezone: 'Asia/Tokyo',
  };
}
