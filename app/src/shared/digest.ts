// AI が読む要約（Markdown）。節の順は docs/design.md「digest」どおり（節ごとに 1 つの関数）。
// 導くもの（スレッドの状態・置き換え済み・見直し・あなたの確認）は view から読む（導き方を 2 か所に書かない）。
import { byId } from './ids';
import {
  CONCLUSION_STATE_LABELS,
  clip,
  issueLabel,
  LINT_KIND_LABELS,
  materialFromLabel,
  materialLabel,
  personTitle,
  sourceLabel,
  speakerTitle,
  threadLabel,
} from './labels';
import { plainOf } from './markdown';
import {
  type Config,
  LINK_LABELS,
  type LintKind,
  MATERIAL_KIND_LABELS,
  PERSON_SIDE_LABELS,
  type RoundRecord,
  type State,
  THREAD_STATE_LABELS,
  type View,
  type ViewLint,
  type ViewMaterial,
  type ViewMessage,
  type ViewPerson,
  type ViewThread,
} from './model';
import { DATA_NOTICE } from './notice';
import type { MaterialReader } from './ops/context';
import { buildView, isUnread } from './view';

export interface DigestOptions {
  readonly now: string;
  /** `pull` で受け取る、人の新しい往復 */
  readonly rounds?: readonly RoundRecord[];
  /** 資料の本文のファイル（外での直し・無いファイルを見つける） */
  readonly materials: MaterialReader;
}

/** digest の各節が読むもの */
interface DigestInput {
  readonly state: State;
  readonly config: Config;
  readonly view: View;
  readonly people: ReadonlyMap<string, ViewPerson>;
  readonly threads: ReadonlyMap<string, ViewThread>;
  readonly rounds: readonly RoundRecord[];
}

const list = (lines: readonly string[]): string[] => (lines.length ? [...lines] : ['（なし）']);

/** メッセージの場所（資料についての問いと答え・スレッド・論点・案件の全体） */
function placeOf(input: DigestInput, m: Pick<ViewMessage, 'thread' | 'issue' | 'material'>): string {
  const material = m.material === null ? undefined : input.state.materials[m.material];
  if (material) return `資料 ${materialLabel(material)}について`;
  const thread = m.thread === null ? undefined : input.threads.get(m.thread);
  if (thread) return threadLabel(thread);
  const issue = m.issue === null ? undefined : input.state.issues[m.issue];
  return issue ? issueLabel(issue) : '案件の全体';
}

/** AI が読んでいないメッセージの数（reviewedAt より後に入った、隠していない発言・問い） */
const unreadCount = (t: ViewThread): number => t.messages.filter((m) => isUnread(m, t.reviewedAt)).length;

function header(input: DigestInput): string[] {
  const { config, view, state } = input;
  const notes = config.notes.trim();
  return [
    '# ronten の要約（digest）',
    '',
    `> ${DATA_NOTICE}`,
    '',
    `案件：${view.project || '（名前なし）'}・生成：${view.generatedAt}・往復：${state.seq.round}`,
    ...(notes ? ['', '## 案件の注意（設定の notes）', '', notes] : []),
  ];
}

function newRounds(input: DigestInput): string[] {
  const lines = input.rounds
    .filter((r) => r.by === 'human')
    .flatMap((r) => [
      `- 往復 ${r.n}（${r.at}）${r.message ? `：一言「${r.message}」` : ''}`,
      ...r.changes.map((c, i) => {
        const by = r.hostBy?.[i];
        return `  - ${c}${by ? `（${by}・ホストで）` : ''}`;
      }),
    ]);
  return ['## 1. 人の新しい往復', '', ...list(lines)];
}

function asks(input: DigestInput): string[] {
  const all = [...input.view.asks, ...input.view.threads.flatMap((t) => t.messages)];
  const open = all.filter((m) => m.kind === 'ask' && !m.hidden && !m.answered).sort(byId);
  return [
    '## 2. 人からの問い（最優先。note の replyTo で答える）',
    '',
    ...list(
      open.map((m) => {
        // 発言についての問いは、対象の発言を原文で添える（長ければ切る）
        const about = m.about === null ? undefined : input.state.messages[m.about];
        const quote = about
          ? `\n  - 対象の発言 ${about.id}（${speakerTitle(about, input.people)}・${about.at ?? about.created}）：「${clip(about.text, 200)}」`
          : '';
        return `- ${m.id}（${placeOf(input, m)}）：${m.text}${quote}`;
      }),
    ),
  ];
}

function aiTurn(input: DigestInput): string[] {
  const { view } = input;
  const unclassified = view.threads.filter((t) => t.issue === null);
  const unread = view.threads.flatMap((t) => {
    const n = unreadCount(t);
    return n ? [`- ${threadLabel(t)}：${n} 件（読んだら reviewed）`] : [];
  });
  const speakers = view.unknownSpeakers.map(
    (u) =>
      `- 「${u.name}」${u.count} 件（${u.threads.join('・')}）：名簿の人なら update_person の別名に、いなければ add_person`,
  );
  const conclusions = view.issues.flatMap((i) => {
    const c = i.conclusion;
    if (c === null && i.counts.active > 0) return [`- ${issueLabel(i)}：有効な決定 ${i.counts.active} 件・結論がまだ`];
    if (c?.state === 'rejected')
      return [`- ${issueLabel(i)}：結論の案が却下された${c.reason ? `（理由：${c.reason}）` : ''}`];
    if (c?.review) return [`- ${issueLabel(i)}：確定のあとに決定が変わった（見直し）`];
    return [];
  });
  const edited = view.materials
    .filter((m) => m.edited && !m.hidden)
    .map(
      (m) => `- ${materialLabel(m)}${m.missing ? '（本文のファイルが無い）' : ''}：show ${m.id} で読んで read_material`,
    );
  const rejected = view.decisions
    .filter((d) => d.state === 'rejected')
    .map(
      (d) =>
        `- ${d.id}（${placeOf(input, { thread: null, issue: d.issue, material: null })}）「${clip(d.text, 60)}」${d.reason ? `：理由「${d.reason}」` : ''}`,
    );
  return [
    '## 3. AI の番',
    '',
    '### 未分類のスレッド（論点に振り分ける：update_thread の issue）',
    '',
    ...list(unclassified.map((t) => `- ${threadLabel(t)}（${sourceLabel(t)}・${t.messages.length} 件）`)),
    '',
    '### AI が読んでいないメッセージのあるスレッド',
    '',
    ...list(unread),
    '',
    '### だれか分からない発言者',
    '',
    ...list(speakers),
    '',
    '### 結論の案が要る論点',
    '',
    ...list(conclusions),
    '',
    '### 人が直した資料（読んで read_material）',
    '',
    ...list(edited),
    '',
    '### 「決定ではない」とされた決定の案（同じ文を出し直さない）',
    '',
    ...list(rejected),
    '',
    ...lint(input),
  ];
}

/** 点検の項目ごとに AI がすること（references/lint.md） */
const LINT_ACTIONS: Readonly<Record<LintKind, string>> = {
  'stale-summary': 'show で本文ともとにしたものを読み直し、update_material（もとにしたものも今のものに）',
  'changed-copy':
    '元を next --path で読み直して update_material（無くなったなら from を直す）。読み終えたら元の資料を mark_read',
  'no-issue': 'update_material の issues で論点を付ける。論点にしないなら、その理由を「点検：」の note で',
  'hidden-basis': '決めるのは人。確かめることを「点検：」の note で人に聞く（AI は取り消さない）',
};

/** 点検の対象（資料は `A-001「題」`、決定は `D-0001「文の頭」`） */
function lintTarget(input: DigestInput, item: ViewLint): string {
  const material = input.state.materials[item.target];
  if (material) return materialLabel(material);
  const decision = input.state.decisions[item.target];
  return decision ? `${decision.id}「${clip(decision.text, 30)}」` : item.target;
}

function lint(input: DigestInput): string[] {
  return [
    '### 点検（機械で見つけたもの。直せば消える。references/lint.md）',
    '',
    ...list(
      input.view.lint.map(
        (item) =>
          `- ${LINT_KIND_LABELS[item.kind]} ${lintTarget(input, item)}：${item.reasons.join('・')} → ${LINT_ACTIONS[item.kind]}`,
      ),
    ),
  ];
}

function humanTurn(input: DigestInput): string[] {
  const count = (kind: string): number => input.view.todo.filter((t) => t.kind === kind).length;
  return [
    '## 4. あなたの確認待ち（人が決める。AI は決めない）',
    '',
    `- 結論の案 ${count('conclusion')} 件・決定の案 ${count('decision')} 件・だれか分からない発言者 ${count('speaker')} 人`,
  ];
}

function withText(input: DigestInput, ids: readonly string[]): string {
  const names = ids.map((id) => {
    const p = input.people.get(id);
    return p ? `${p.id} ${personTitle(p)}` : id;
  });
  return names.length ? names.join('・') : '相手なし';
}

function threadLine(input: DigestInput, t: ViewThread): string {
  const marks = [THREAD_STATE_LABELS[t.state], ...(t.late ? ['遅れ'] : []), ...(t.unread ? ['AI が読んでいない'] : [])];
  return `- ${threadLabel(t)}（${sourceLabel(t)}・${withText(input, t.with)}）：${marks.join('・')}`;
}

function issues(input: DigestInput): string[] {
  const { view } = input;
  const blocks = view.issues.flatMap((i) => {
    const c = i.conclusion;
    const conclusion = c
      ? `${c.review ? '見直し' : CONCLUSION_STATE_LABELS[c.state]}「${clip(plainOf(c.text), 60)}」`
      : 'まだ';
    const proposed = view.decisions.filter((d) => d.issue === i.id && d.state === 'proposed').length;
    return [
      '',
      `### ${issueLabel(i)}${i.chapter ? `（章：${i.chapter}）` : ''}`,
      '',
      `- 結論：${conclusion}`,
      `- 決定：有効 ${i.counts.active} 件・案 ${proposed} 件`,
      ...(i.links.length
        ? [
            `- 関連：${i.links
              .map(
                (l) =>
                  `${issueLabel({ id: l.issue, title: l.title })}（${LINK_LABELS[l.type]}${l.dir === 'in' ? '・相手から' : ''}）`,
              )
              .join('・')}`,
          ]
        : []),
      ...i.threads.flatMap((id) => {
        const t = input.threads.get(id);
        return t ? [threadLine(input, t)] : [];
      }),
    ];
  });
  return ['## 5. 論点', ...(blocks.length ? blocks : ['', '（なし）'])];
}

function people(input: DigestInput): string[] {
  return [
    '## 6. 人の名簿',
    '',
    ...input.view.people.map((p) => {
      const parts = [
        PERSON_SIDE_LABELS[p.side],
        p.org,
        p.role,
        ...(p.decider ? ['決裁者'] : []),
        ...(p.aliases.length ? [`別名：${p.aliases.join('・')}`] : []),
      ].filter((s) => s !== '');
      return `- ${p.id} ${p.name}（${parts.join('・')}）`;
    }),
  ];
}

function sources(input: DigestInput): string[] {
  const entries = Object.entries(input.state.sources).sort(([a], [b]) => a.localeCompare(b));
  const pending = entries.filter(([, e]) => e.status === 'unread' || e.status === 'changed');
  const { total, unread, changed, missing } = input.view.sources;
  return [
    '## 7. 資料',
    '',
    `- 全 ${total} 件・未読 ${unread}・変更 ${changed}・無い ${missing}`,
    ...pending.map(([path, e]) => `  - ${path}（${e.status === 'unread' ? '未読' : '変更'}）`),
  ];
}

function materialLine(input: DigestInput, m: ViewMaterial): string {
  const issues = m.issues.map((id) => {
    const issue = input.state.issues[id];
    return issue ? issueLabel(issue) : id;
  });
  const attached = m.attached.map((id) => {
    const msg = input.state.messages[id];
    return msg ? `${id}（${placeOf(input, { thread: msg.thread, issue: msg.issue, material: null })}）` : id;
  });
  const marks = [
    MATERIAL_KIND_LABELS[m.kind],
    ...(attached.length ? [`添付先：${attached.join('・')}`] : []),
    `論点：${issues.length ? issues.join('・') : 'なし'}`,
    `元：${materialFromLabel(m.from)}`,
    `${m.lines} 行`,
    ...(m.edited ? ['人が直した'] : []),
    ...(m.missing ? ['本文のファイルが無い'] : []),
  ];
  return `- ${materialLabel(m)}（${marks.join('・')}）`;
}

function materials(input: DigestInput): string[] {
  const shown = input.view.materials.filter((m) => !m.hidden);
  const hidden = input.view.materials.length - shown.length;
  return [
    '## 8. 資料（写しと AI がまとめた資料。考えの材料で、決定の根拠にはしない。本文は show A-…）',
    '',
    ...list(shown.map((m) => materialLine(input, m))),
    ...(hidden ? [`- 隠した・取り下げた資料 ${hidden} 件`] : []),
  ];
}

function notes(input: DigestInput): string[] {
  const { brief, overview } = input.view;
  return [
    '## 9. きょうの報告・案件の概要',
    '',
    `- きょうの報告：${brief ? `${brief.at}（そのあと ${brief.behind} 往復）` : 'まだ（brief で書く）'}`,
    `- 案件の概要：${overview ? overview.at : 'まだ（overview で書く）'}`,
  ];
}

export function buildDigest(state: State, config: Config, opts: DigestOptions): string {
  const view = buildView(state, config, { mode: 'static', now: opts.now, materials: opts.materials });
  const input: DigestInput = {
    state,
    config,
    view,
    people: new Map(view.people.map((p) => [p.id, p])),
    threads: new Map(view.threads.map((t) => [t.id, t])),
    rounds: opts.rounds ?? [],
  };
  return [header, newRounds, asks, aiTurn, humanTurn, issues, people, sources, materials, notes]
    .map((section) => section(input).join('\n'))
    .join('\n\n')
    .concat('\n');
}
