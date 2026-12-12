// 案件のまとめ（要件定義書）：view から組む（純粋。画面も使う）、Markdown に描く、状態から一度に作る。
// 客先に出す版（client）は、客先の合意がある決定だけ・相手が客先のスレッドの出どころだけ・客先とあなたの名前だけを入れる。
// 結論は、その論点の有効な決定がすべて客先に出せるときだけ載せる。
import { byId } from './ids';
import { personTitle, sourceLabel } from './labels';
import { nestHeadings } from './markdown';
import {
  type Config,
  DECISION_KINDS,
  type ReportAudience,
  type ReportIssue,
  type ReportOpen,
  type ReportRequirement,
  type RequirementsDoc,
  type State,
  type View,
  type ViewDecision,
  type ViewPerson,
  type ViewThread,
} from './model';
import { DATA_NOTICE } from './notice';
import { buildView } from './view';

/** 章の無い論点を入れる章 */
const OTHER_CHAPTER = 'その他';
/** 論点の章に載る区分（ほかは「次期・対象外」） */
const IN_SCOPE: ReadonlySet<string> = new Set(DECISION_KINDS.slice(0, 2));

const AUDIENCE_LABELS: Readonly<Record<ReportAudience, string>> = {
  team: '社内向け',
  client: '客先提出版',
  ai: '社内向け',
};

export function requirementsDoc(view: View, audience: ReportAudience): RequirementsDoc {
  const client = audience === 'client';
  const people = new Map<string, ViewPerson>(view.people.map((p) => [p.id, p]));
  const threads = new Map<string, ViewThread>(view.threads.map((t) => [t.id, t]));
  const isClient = (id: string): boolean => people.get(id)?.side === 'client';
  const withClient = (t: ViewThread): boolean => t.with.some(isClient);
  /** 客先に出す版は、客先の合意がある決定だけ */
  const shown = (d: ViewDecision): boolean => !client || d.agreed.some(isClient);
  /** 客先に出す版に名前を出す人：関係者の表と同じ規則（客先とあなた） */
  const named = (p: ViewPerson): boolean => !client || p.side === 'client' || p.side === 'me';

  const requirement = (d: ViewDecision): ReportRequirement => {
    const thread = d.thread === null ? undefined : threads.get(d.thread);
    return {
      decision: d.id,
      label: d.label ?? '',
      text: d.text,
      kind: d.kind,
      agreed: d.agreed.flatMap((id) => {
        const p = people.get(id);
        return p && named(p) ? [personTitle(p)] : [];
      }),
      at: d.decidedAt?.slice(0, 10) ?? null,
      source: thread && (!client || withClient(thread)) ? sourceLabel(thread) : null,
    };
  };
  const byNumber = (a: ViewDecision, b: ViewDecision): number => (a.number ?? 0) - (b.number ?? 0) || byId(a, b);
  const effective = view.decisions.filter((d) => d.state === 'active' && shown(d)).sort(byNumber);

  // 章：名前の順、章の無い論点は最後の「その他」
  const chapters = new Map<string | null, ReportIssue[]>();
  for (const issue of view.issues) {
    // 客先に出す版の結論は、その論点の有効な決定がすべて客先に出せるときだけ（社内だけの決定を含む結論は出さない）
    const approved = issue.conclusion?.state === 'approved' ? issue.conclusion.text : null;
    const conclusion =
      approved !== null &&
      (!client || view.decisions.every((d) => d.issue !== issue.id || d.state !== 'active' || shown(d)))
        ? approved
        : null;
    const requirements = effective.filter((d) => d.issue === issue.id && IN_SCOPE.has(d.kind)).map(requirement);
    if (conclusion === null && requirements.length === 0) continue;
    const list = chapters.get(issue.chapter) ?? [];
    list.push({ issue: issue.id, title: issue.title, conclusion, requirements });
    chapters.set(issue.chapter, list);
  }
  const names = [...chapters.keys()].flatMap((k) => (k === null ? [] : [k])).sort((a, b) => a.localeCompare(b, 'ja'));
  const other = chapters.get(null);

  const open: ReportOpen[] = view.issues.flatMap((issue): ReportOpen[] => {
    const c = issue.conclusion;
    const state = c?.review ? 'review' : c?.state === 'approved' ? null : c?.state === 'proposed' ? 'proposed' : 'none';
    if (state === null) return [];
    const waiting = issue.threads.flatMap((id) => {
      const t = threads.get(id);
      if (t?.state !== 'waiting' || (client && !withClient(t))) return [];
      return [
        {
          thread: t.id,
          source: sourceLabel(t),
          with: t.with.flatMap((p) => {
            const person = people.get(p);
            return person && (!client || person.side === 'client') ? [personTitle(person)] : [];
          }),
          asked: t.last?.text ?? '',
          since: t.waitingSince,
        },
      ];
    });
    return [{ issue: issue.id, title: issue.title, state, waiting }];
  });

  const decisionMap = new Map(view.decisions.map((d) => [d.id, d]));
  const changes = view.decisions
    .filter((d) => d.status === 'active' && shown(d))
    .flatMap((d) =>
      d.replaces.flatMap((id) => {
        const old = decisionMap.get(id);
        return old && shown(old) ? [{ from: requirement(old), to: requirement(d) }] : [];
      }),
    );

  return {
    audience,
    title: view.project || '案件',
    generatedAt: view.generatedAt,
    overview: view.overview?.text ?? null,
    people: view.people.filter(named).map((p) => ({ name: p.name, org: p.org, role: p.role, decider: p.decider })),
    chapters: [
      ...names.map((name) => ({ name, issues: chapters.get(name) ?? [] })),
      ...(other ? [{ name: OTHER_CHAPTER, issues: other }] : []),
    ],
    later: effective.filter((d) => !IN_SCOPE.has(d.kind)).map(requirement),
    open,
    changes,
  };
}

/** 表のセル：区切りと改行を外す */
const cell = (s: string): string => s.replace(/\|/gu, '\\|').replace(/\s*\n\s*/gu, ' ');

const OPEN_LABELS: Readonly<Record<ReportOpen['state'], string>> = {
  proposed: '結論の案があり確認待ち',
  none: '結論がまだ',
  review: '確定のあとに決定が変わった（見直し）',
};

function requirementTable(rows: readonly ReportRequirement[], ids: boolean): string[] {
  return [
    '| 番号 | 要件 | 区分 | 合意 | 確定日 | 出どころ |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.label}${ids ? `（${r.decision}）` : ''} | ${cell(r.text)} | ${r.kind} | ${cell(r.agreed.join('、'))} | ${r.at ?? ''} | ${cell(r.source ?? '')} |`,
    ),
  ];
}

/** 要件定義書を Markdown に描く。AI の版は先頭にデータの注意を置き、見出しと行に ID を添える */
export function renderReport(doc: RequirementsDoc): string {
  const ids = doc.audience === 'ai';
  const id = (s: string): string => (ids ? `（${s}）` : '');
  const or = (lines: readonly string[]): string[] => (lines.length ? [...lines] : ['（なし）']);
  const out: string[] = [
    ...(ids ? [`> ${DATA_NOTICE}`, ''] : []),
    `# ${doc.title} 要件定義書（${AUDIENCE_LABELS[doc.audience]}）`,
    '',
    `作成：${doc.generatedAt.slice(0, 10)}`,
    '',
    '## 1. 概要',
    '',
    doc.overview === null ? '（まだありません）' : nestHeadings(doc.overview, 2),
    '',
    '## 2. 関係者',
    '',
    '| 名前 | 所属 | 役割 | 決裁者 |',
    '|---|---|---|---|',
    ...doc.people.map((p) => `| ${cell(p.name)} | ${cell(p.org)} | ${cell(p.role)} | ${p.decider ? '決裁者' : ''} |`),
    '',
    '## 3. 要件',
  ];
  if (doc.chapters.length === 0) out.push('', '（なし）');
  doc.chapters.forEach((chapter, i) => {
    out.push('', `### 3.${i + 1} ${chapter.name}`);
    for (const issue of chapter.issues) {
      out.push('', `#### ${issue.title}${id(issue.issue)}`);
      if (issue.conclusion !== null) out.push('', nestHeadings(issue.conclusion, 4));
      if (issue.requirements.length) out.push('', ...requirementTable(issue.requirements, ids));
    }
  });
  out.push(
    '',
    '## 4. 次期・対象外',
    '',
    ...(doc.later.length ? requirementTable(doc.later, ids) : ['（なし）']),
    '',
    '## 5. 未決事項',
    '',
    ...or(
      doc.open.flatMap((o) => [
        `- ${o.title}${id(o.issue)}：${OPEN_LABELS[o.state]}`,
        ...o.waiting.map(
          (w) =>
            `  - 返事待ち：${w.source}${id(w.thread)}${w.with.length ? `（${w.with.join('、')}）` : ''}${w.since ? ` ${w.since.slice(0, 10)} から` : ''}${w.asked ? `「${cell(w.asked)}」` : ''}`,
        ),
      ]),
    ),
    '',
    '## 6. 変更の記録',
    '',
    ...or(
      doc.changes.map(
        (c) =>
          `- ${c.from.label}${id(c.from.decision)}「${cell(c.from.text)}」→ ${c.to.label}${id(c.to.decision)}「${cell(c.to.text)}」`,
      ),
    ),
  );
  return `${out.join('\n')}\n`;
}

/** 状態から要件定義書の Markdown を作る（CLI の report） */
export function buildReport(state: State, config: Config, opts: { now: string; audience: ReportAudience }): string {
  return renderReport(requirementsDoc(buildView(state, config, { mode: 'static', now: opts.now }), opts.audience));
}
