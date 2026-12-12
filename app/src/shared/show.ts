// CLI の `show <ID>`：論点・スレッド・人・決定・資料の 1 件を、全部 Markdown で（AI が読む。ID つき・先頭にデータの注意）。
// 導くもの（状態・置き換え済み・見直し）は view から読む。
import { DECISION_ID, ISSUE_ID, MATERIAL_ID, PERSON_ID, THREAD_ID } from './ids';
import {
  CONCLUSION_STATE_LABELS,
  clip,
  DECISION_STATE_LABELS,
  issueLabel,
  MESSAGE_KIND_LABELS,
  materialFromLabel,
  materialLabel,
  personTitle,
  sourceLabel,
  speakerTitle,
  threadLabel,
} from './labels';
import {
  type Config,
  type Issue,
  LINK_LABELS,
  MATERIAL_KIND_LABELS,
  PERSON_SIDE_LABELS,
  type State,
  THREAD_STATE_LABELS,
  type View,
  type ViewDecision,
  type ViewMaterial,
  type ViewMessage,
  type ViewPerson,
  type ViewThread,
} from './model';
import { DATA_NOTICE } from './notice';
import { quotedPlain } from './ops/changes';
import type { MaterialReader } from './ops/context';
import { fail, ok, type Result } from './result';
import { buildView } from './view';

interface ShowInput {
  readonly state: State;
  readonly view: View;
  readonly materials: MaterialReader;
  readonly people: ReadonlyMap<string, ViewPerson>;
  readonly threads: ReadonlyMap<string, ViewThread>;
  readonly decisions: ReadonlyMap<string, ViewDecision>;
}

const indent = (text: string): string => text.replace(/\n/gu, '\n  ');

function peopleText(input: ShowInput, ids: readonly string[]): string {
  if (ids.length === 0) return '（なし）';
  return ids
    .map((id) => {
      const p = input.people.get(id);
      return p ? `${id} ${personTitle(p)}` : id;
    })
    .join('・');
}

function messageLine(input: ShowInput, m: ViewMessage): string {
  const marks = [
    ...(m.hidden ? [`隠した${m.reason ? `：${m.reason}` : ''}`] : []),
    ...(m.kind === 'ask' ? [m.answered ? '答えた' : 'まだ答えていない'] : []),
    ...(m.kind === 'draft' && m.done ? ['送ったとみなす'] : []),
    ...(m.replyTo ? [`${m.replyTo} への答え`] : []),
    ...(m.draft ? [`下書き ${m.draft} を送った`] : []),
    ...(m.material ? [`資料 ${m.material} について`] : []),
    ...(m.evidence ? [`資料 ${m.evidence.path}${m.evidence.outdated ? '（資料が変わった）' : ''}`] : []),
  ];
  const head = `${m.id} ${MESSAGE_KIND_LABELS[m.kind]}・${speakerTitle(m, input.people)}・${m.at ?? m.created}`;
  const attached = input.view.materials
    .filter((a) => a.attached.includes(m.id))
    .map(
      (a) => `\n  - 添付の資料：${materialLabel(a)}（${MATERIAL_KIND_LABELS[a.kind]}${a.hidden ? '・隠した' : ''}）`,
    );
  // 発言についての問いは、対象の発言を原文で添える（長ければ切る）
  const about = m.about === null ? undefined : input.state.messages[m.about];
  const quote = about
    ? `\n  - 対象の発言 ${about.id}（${speakerTitle(about, input.people)}）：「${clip(about.text, 200)}」`
    : '';
  return `- ${head}${marks.length ? `（${marks.join('・')}）` : ''}\n  ${indent(m.text)}${quote}${attached.join('')}`;
}

function decisionLine(d: ViewDecision): string {
  return `- ${d.id}${d.label ? ` ${d.label}` : ''}（${DECISION_STATE_LABELS[d.state]}・${d.kind}）：${d.text}`;
}

function showDecision(input: ShowInput, d: ViewDecision): string[] {
  const issue = input.state.issues[d.issue];
  const thread = d.thread === null ? undefined : input.threads.get(d.thread);
  const message = d.message === null ? undefined : input.state.messages[d.message];
  return [
    `# 決定 ${d.id}${d.label ? `（${d.label}）` : ''}`,
    '',
    `- 状態：${DECISION_STATE_LABELS[d.state]}${d.supersededBy ? `（${d.supersededBy} に置き換えられた）` : ''}`,
    `- 区分：${d.kind}`,
    `- 論点：${issue ? issueLabel(issue) : d.issue}`,
    `- スレッド：${thread ? `${threadLabel(thread)}（${sourceLabel(thread)}）` : 'なし'}`,
    `- 合意：${peopleText(input, d.agreed)}`,
    `- 書いた：${d.by === 'ai' ? 'AI の案' : '人'}・確定：${d.decidedAt ?? 'まだ'}`,
    ...(d.replaces.length ? [`- 置き換えた決定：${d.replaces.join('・')}`] : []),
    ...(d.reason ? [`- 理由：${d.reason}`] : []),
    '',
    '## 文',
    '',
    d.text,
    ...(message ? ['', `## 根拠の発言 ${message.id}（${speakerTitle(message, input.people)}）`, '', message.text] : []),
    ...(d.quote ? ['', '## 引用', '', `> ${indent(d.quote)}`] : []),
  ];
}

function showThread(input: ShowInput, t: ViewThread): string[] {
  const issue = t.issue === null ? undefined : input.state.issues[t.issue];
  return [
    `# スレッド ${t.id}「${t.about}」`,
    '',
    `- 経路：${sourceLabel(t)}（key：${t.key}）`,
    `- 論点：${issue ? issueLabel(issue) : '未分類'}`,
    `- 相手：${peopleText(input, t.with)}`,
    `- 状態：${THREAD_STATE_LABELS[t.state]}${t.late ? '・遅れ' : ''}${t.waitingSince ? `（${t.waitingSince} から）` : ''}`,
    `- AI が読んだ：${t.reviewedAt ?? 'まだ'}${t.unread ? '（読んでいないメッセージがある）' : ''}`,
    ...(t.url ? [`- URL：${t.url}`] : []),
    ...(t.path ? [`- 資料：${t.path}`] : []),
    '',
    '## メッセージ',
    '',
    ...(t.messages.length ? t.messages.map((m) => messageLine(input, m)) : ['（なし）']),
    '',
    '## 決定',
    '',
    ...(t.decisions.length
      ? t.decisions.flatMap((id) => {
          const d = input.decisions.get(id);
          return d ? [decisionLine(d)] : [];
        })
      : ['（なし）']),
  ];
}

function showIssue(input: ShowInput, issue: Issue): string[] {
  const id = issue.id;
  const vi = input.view.issues.find((i) => i.id === id);
  const c = vi?.conclusion ?? null;
  const outside = input.view.asks.filter((m) => m.issue === id);
  const asks = outside.filter((m) => m.kind !== 'memo');
  const memos = outside.filter((m) => m.kind === 'memo');
  const head = [
    `# 論点 ${issue.id}「${issue.title}」`,
    '',
    `- 章：${issue.chapter ?? 'なし'}`,
    `- 状態：${issue.status === 'open' ? '開いている' : `閉じた${issue.mergedInto ? `（${issue.mergedInto} にまとめた）` : ''}`}`,
  ];
  if (!vi) return head;
  return [
    ...head,
    '',
    '## 結論',
    '',
    ...(c
      ? [
          `- 状態：${c.review ? '見直し（確定のあとに決定が変わった）' : CONCLUSION_STATE_LABELS[c.state]}${c.reason ? `（理由：${c.reason}）` : ''}`,
          `- 合意：${peopleText(input, c.agreed)}`,
          `- もとにした決定：${c.decisions.join('・')}`,
          '',
          c.text,
        ]
      : ['（まだ）']),
    '',
    '## スレッド',
    '',
    ...(vi.threads.length
      ? vi.threads.flatMap((tid) => {
          const t = input.threads.get(tid);
          return t
            ? [
                `- ${threadLabel(t)}（${sourceLabel(t)}・${peopleText(input, t.with)}）：${THREAD_STATE_LABELS[t.state]}`,
              ]
            : [];
        })
      : ['（なし）']),
    '',
    '## 決定',
    '',
    ...(vi.decisions.length
      ? vi.decisions.flatMap((did) => {
          const d = input.decisions.get(did);
          return d ? [decisionLine(d)] : [];
        })
      : ['（なし）']),
    '',
    '## 関係する論点',
    '',
    ...(vi.links.length
      ? vi.links.map(
          (l) =>
            `- ${issueLabel({ id: l.issue, title: l.title })}（${LINK_LABELS[l.type]}・${l.dir === 'out' ? 'この論点から' : '相手から'}）：${l.note}`,
        )
      : ['（なし）']),
    '',
    '## 資料（写しと AI がまとめた資料。本文は show A-…）',
    '',
    ...list(
      input.view.materials
        .filter((m) => m.issues.includes(id))
        .map((m) => `- ${materialLabel(m)}（${materialMarks(m).join('・')}）`),
    ),
    ...(asks.length ? ['', '## AI との問いと答え', '', ...asks.map((m) => messageLine(input, m))] : []),
    ...(memos.length ? ['', '## メモ（人の覚え書き）', '', ...memos.map((m) => messageLine(input, m))] : []),
  ];
}

const list = (lines: readonly string[]): string[] => (lines.length ? [...lines] : ['（なし）']);

/** 資料の印（元・行数・だれが書いたか・人が直した・無い・隠した） */
function materialMarks(m: ViewMaterial): string[] {
  return [
    MATERIAL_KIND_LABELS[m.kind],
    `元：${materialFromLabel(m.from)}`,
    `${m.lines} 行`,
    `最後に書いた：${m.by === 'ai' ? 'AI' : '人'}`,
    ...(m.edited ? ['人が直した（AI はまだ読んでいない）'] : []),
    ...(m.missing ? ['本文のファイルが無い'] : []),
    ...(m.hidden ? [`隠した${m.reason ? `：${m.reason}` : ''}`] : []),
  ];
}

function showMaterial(input: ShowInput, m: ViewMaterial): string[] {
  const body = input.materials(m.id);
  const issues = m.issues.map((id) => {
    const issue = input.state.issues[id];
    return issue ? issueLabel(issue) : id;
  });
  const message = (id: string): string => {
    const msg = input.state.messages[id];
    if (!msg) return `- ${id}（ありません）`;
    const t = msg.thread === null ? undefined : input.state.threads[msg.thread];
    return `- ${id}（${t ? `スレッド ${t.id}「${t.about}」` : 'スレッドなし'}）${quotedPlain(msg.text)}`;
  };
  const decision = (id: string): string => {
    const d = input.decisions.get(id);
    return d ? decisionLine(d) : `- ${id}（ありません）`;
  };
  const other = (id: string): string => {
    const a = input.state.materials[id];
    return `- ${a ? materialLabel(a) : `${id}（ありません）`}`;
  };
  const basis = [...m.basis.messages.map(message), ...m.basis.decisions.map(decision), ...m.basis.materials.map(other)];
  return [
    `# 資料 ${materialLabel(m)}`,
    '',
    m.kind === 'summary'
      ? '- 種類：AI がまとめた資料（案件の発言・決定・資料から作った整理）。決定の根拠にはしない（根拠は発言と、元の資料の照合）'
      : '- 種類：写し（AI が元の資料を Markdown にしたもの。考えの材料）。決定の根拠にはしない（根拠は発言と、元の資料の照合）',
    `- 論点：${issues.length ? issues.join('・') : 'なし'}`,
    `- 元：${materialFromLabel(m.from)}`,
    `- 最後に書いた：${m.by === 'ai' ? 'AI' : '人'}・更新：${m.updated}・AI が読んだ：${m.aiRead ?? 'まだ'}`,
    ...(m.edited ? ['- 人が直した：読んだら read_material'] : []),
    ...(m.hidden ? [`- 隠した${m.reason ? `（理由：${m.reason}）` : ''}`] : []),
    `- ファイル：.ronten/materials/${m.id}.md`,
    '',
    '## もとにしたもの',
    '',
    ...list(basis),
    '',
    '## 添付されたメッセージ',
    '',
    ...list(m.attached.map(message)),
    '',
    '## 本文',
    '',
    body === null ? '（本文のファイルがありません）' : body.text,
  ];
}

// 人の関わるスレッド：show は隠した記録も読む用途なので、隠した発言も数える（view の人の数え方は隠した発言を除く）
function showPerson(input: ShowInput, p: ViewPerson): string[] {
  const threads = input.view.threads.filter(
    (t) => t.with.includes(p.id) || t.messages.some((m) => m.kind === 'said' && m.by === p.id),
  );
  const agreed = input.view.decisions.filter((d) => d.agreed.includes(p.id));
  return [
    `# 人 ${p.id}「${p.name}」`,
    '',
    `- 立場：${PERSON_SIDE_LABELS[p.side]}${p.decider ? '・決裁者' : ''}`,
    `- 所属：${p.org || 'なし'}`,
    `- 役割：${p.role || 'なし'}`,
    `- 別名：${p.aliases.length ? p.aliases.join('・') : 'なし'}`,
    '',
    '## 関わるスレッド',
    '',
    ...(threads.length
      ? threads.map((t) => `- ${threadLabel(t)}（${sourceLabel(t)}）：${THREAD_STATE_LABELS[t.state]}`)
      : ['（なし）']),
    '',
    '## 合意した決定',
    '',
    ...(agreed.length ? agreed.map(decisionLine) : ['（なし）']),
  ];
}

/** ID の 1 件の行（無い ID は undefined） */
function recordLines(input: ShowInput, id: string): string[] | undefined {
  if (ISSUE_ID.test(id)) {
    const issue = input.state.issues[id];
    return issue ? showIssue(input, issue) : undefined;
  }
  if (THREAD_ID.test(id)) {
    const t = input.threads.get(id);
    return t ? showThread(input, t) : undefined;
  }
  if (PERSON_ID.test(id)) {
    const p = input.people.get(id);
    return p ? showPerson(input, p) : undefined;
  }
  if (MATERIAL_ID.test(id)) {
    const m = input.view.materials.find((x) => x.id === id);
    return m ? showMaterial(input, m) : undefined;
  }
  const d = input.decisions.get(id);
  return d ? showDecision(input, d) : undefined;
}

/** 1 件を Markdown で。知らない ID・形の違う ID はエラー。materials は資料の本文のファイル */
export function showRecord(
  state: State,
  config: Config,
  id: string,
  now: string,
  materials: MaterialReader,
): Result<string, string> {
  if (![ISSUE_ID, THREAD_ID, PERSON_ID, DECISION_ID, MATERIAL_ID].some((p) => p.test(id)))
    return fail(`「${id}」は論点（I-…）・スレッド（S-…）・人（P-…）・決定（D-…）・資料（A-…）の ID ではありません`);
  const view = buildView(state, config, { mode: 'static', now, materials });
  const lines = recordLines(
    {
      state,
      view,
      materials,
      people: new Map(view.people.map((p) => [p.id, p])),
      threads: new Map(view.threads.map((t) => [t.id, t])),
      decisions: new Map(view.decisions.map((d) => [d.id, d])),
    },
    id,
  );
  if (lines === undefined) return fail(`${id} はありません`);
  return ok([`> ${DATA_NOTICE}`, '', ...lines].join('\n').concat('\n'));
}
