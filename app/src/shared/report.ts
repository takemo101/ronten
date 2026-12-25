// 案件のまとめ（要件定義書）：view から読み手ごとに組む（純粋。画面も使う）。Markdown の描き方は reportMarkdown.ts。
// 客先に出す版（client）は、客先の合意がある決定だけ・相手が客先のスレッドの出どころだけ・客先とあなたの名前だけを入れる。
// 結論は、その論点の有効な決定がすべて客先に出せるときだけ載せる。
import { byId } from './ids';
import { personTitle, sourceLabel } from './labels';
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
import { renderReport } from './reportMarkdown';
import { zonedDay } from './timezone';
import { buildView } from './view';

/** 章の無い論点を入れる章 */
const OTHER_CHAPTER = 'その他';
/** 論点の章に載る区分（ほかは「次期・対象外」） */
const IN_SCOPE: ReadonlySet<string> = new Set(DECISION_KINDS.slice(0, 2));

/** 読み手ごとの、出してよいものの判定（客先に出す版で何を外すかは、ここだけで決める） */
interface Disclosure {
  readonly people: ReadonlyMap<string, ViewPerson>;
  readonly threads: ReadonlyMap<string, ViewThread>;
  /** 確定日を切る、案件のタイムゾーン */
  readonly timezone: string;
  /** 決定を出すか：客先に出す版は、客先の合意がある決定だけ */
  readonly decision: (d: ViewDecision) => boolean;
  /** スレッドの出どころ・返事待ちを出すか：客先に出す版は、相手に客先がいるスレッドだけ */
  readonly thread: (t: ViewThread) => boolean;
  /** 名前を出す人（関係者の表・合意した人）：客先に出す版は、客先とあなた */
  readonly named: (p: ViewPerson) => boolean;
  /** 返事待ちの相手に名前を出す人：客先に出す版は、客先だけ */
  readonly counterpart: (p: ViewPerson) => boolean;
}

function disclosureOf(view: View, audience: ReportAudience): Disclosure {
  const people = new Map<string, ViewPerson>(view.people.map((p) => [p.id, p]));
  const threads = new Map<string, ViewThread>(view.threads.map((t) => [t.id, t]));
  if (audience !== 'client')
    return {
      people,
      threads,
      timezone: view.timezone,
      decision: () => true,
      thread: () => true,
      named: () => true,
      counterpart: () => true,
    };
  const isClient = (id: string): boolean => people.get(id)?.side === 'client';
  return {
    people,
    threads,
    timezone: view.timezone,
    decision: (d) => d.agreed.some(isClient),
    thread: (t) => t.with.some(isClient),
    named: (p) => p.side === 'client' || p.side === 'me',
    counterpart: (p) => p.side === 'client',
  };
}

/** 要件の行：合意した人は名前を出せる人だけ、出どころは出せるスレッドだけ */
function requirementOf(rule: Disclosure, d: ViewDecision): ReportRequirement {
  const thread = d.thread === null ? undefined : rule.threads.get(d.thread);
  return {
    decision: d.id,
    label: d.label ?? '',
    text: d.text,
    kind: d.kind,
    agreed: d.agreed.flatMap((id) => {
      const p = rule.people.get(id);
      return p && rule.named(p) ? [personTitle(p)] : [];
    }),
    at: d.decidedAt === null ? null : zonedDay(d.decidedAt, rule.timezone),
    source: thread && rule.thread(thread) ? sourceLabel(thread) : null,
  };
}

/** 章：名前の順、章の無い論点は最後の「その他」。結論も要件も無い論点は載せない */
function chaptersOf(
  view: View,
  rule: Disclosure,
  effective: readonly ViewDecision[],
): { readonly name: string; readonly issues: readonly ReportIssue[] }[] {
  const chapters = new Map<string | null, ReportIssue[]>();
  for (const issue of view.issues) {
    // 結論は、その論点の有効な決定がすべて出せるときだけ（客先に出す版に、社内だけの決定を含む結論は出さない）
    const approved = issue.conclusion?.state === 'approved' ? issue.conclusion.text : null;
    const conclusion =
      approved !== null && view.decisions.every((d) => d.issue !== issue.id || d.state !== 'active' || rule.decision(d))
        ? approved
        : null;
    const requirements = effective
      .filter((d) => d.issue === issue.id && IN_SCOPE.has(d.kind))
      .map((d) => requirementOf(rule, d));
    if (conclusion === null && requirements.length === 0) continue;
    const list = chapters.get(issue.chapter) ?? [];
    list.push({ issue: issue.id, title: issue.title, conclusion, requirements });
    chapters.set(issue.chapter, list);
  }
  const names = [...chapters.keys()].flatMap((k) => (k === null ? [] : [k])).sort((a, b) => a.localeCompare(b, 'ja'));
  const other = chapters.get(null);
  return [
    ...names.map((name) => ({ name, issues: chapters.get(name) ?? [] })),
    ...(other ? [{ name: OTHER_CHAPTER, issues: other }] : []),
  ];
}

/** 未決事項：確定した結論の無い（か見直しの）論点と、出せる返事待ちのスレッド */
function openOf(view: View, rule: Disclosure): ReportOpen[] {
  return view.issues.flatMap((issue): ReportOpen[] => {
    const c = issue.conclusion;
    const state = c?.review ? 'review' : c?.state === 'approved' ? null : c?.state === 'proposed' ? 'proposed' : 'none';
    if (state === null) return [];
    const waiting = issue.threads.flatMap((id) => {
      const t = rule.threads.get(id);
      if (t?.state !== 'waiting' || !rule.thread(t)) return [];
      return [
        {
          thread: t.id,
          source: sourceLabel(t),
          with: t.with.flatMap((p) => {
            const person = rule.people.get(p);
            return person && rule.counterpart(person) ? [personTitle(person)] : [];
          }),
          asked: t.last?.text ?? '',
          since: t.waitingSince === null ? null : zonedDay(t.waitingSince, view.timezone),
        },
      ];
    });
    return [{ issue: issue.id, title: issue.title, state, waiting }];
  });
}

/** 変更の記録：出せる有効な決定が置き換えた、出せる決定（古い → 新しい） */
function changesOf(view: View, rule: Disclosure): RequirementsDoc['changes'][number][] {
  const decisionMap = new Map(view.decisions.map((d) => [d.id, d]));
  return view.decisions
    .filter((d) => d.status === 'active' && rule.decision(d))
    .flatMap((d) =>
      d.replaces.flatMap((id) => {
        const old = decisionMap.get(id);
        return old && rule.decision(old) ? [{ from: requirementOf(rule, old), to: requirementOf(rule, d) }] : [];
      }),
    );
}

export function requirementsDoc(view: View, audience: ReportAudience): RequirementsDoc {
  const rule = disclosureOf(view, audience);
  const byNumber = (a: ViewDecision, b: ViewDecision): number => (a.number ?? 0) - (b.number ?? 0) || byId(a, b);
  const effective = view.decisions.filter((d) => d.state === 'active' && rule.decision(d)).sort(byNumber);
  return {
    audience,
    title: view.project || '案件',
    generatedAt: view.generatedAt,
    overview: view.overview?.text ?? null,
    people: view.people.filter(rule.named).map((p) => ({ name: p.name, org: p.org, role: p.role, decider: p.decider })),
    chapters: chaptersOf(view, rule, effective),
    later: effective.filter((d) => !IN_SCOPE.has(d.kind)).map((d) => requirementOf(rule, d)),
    open: openOf(view, rule),
    changes: changesOf(view, rule),
  };
}

/** 状態から要件定義書の Markdown を作る（CLI の report・ホストの MCP） */
export function buildReport(state: State, config: Config, opts: { now: string; audience: ReportAudience }): string {
  return renderReport(requirementsDoc(buildView(state, config, { mode: 'static', now: opts.now }), opts.audience));
}
