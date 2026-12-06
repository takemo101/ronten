// 画面に渡す形（View）。閉じた論点は含めない（保留は含める）。
// 段階・だれの番・次の一手・機械の札は progress.ts、送る状態は sending.ts の規則を当てる。関連・あなたの番・タグの件数もここで集める。

import { answerIndex, isWithdrawnAnswer, liveItems, unexplored } from './answers';
import { inboxChanges, inboxIssues } from './apply';
import { buildExport } from './export';
import { conflictSides, conflictStageOf, openConflicts, viewFacts } from './facts';
import { byId, type IssueId } from './ids';
import { type RelatedFacts, relatedFactsFinder } from './knowledge/recall';
import { clip } from './labels';
import { linkIndex } from './links';
import { plainOf } from './markdown';
import type {
  Answer,
  Config,
  Issue,
  Item,
  RoundRecord,
  State,
  View,
  ViewConflict,
  ViewIssue,
  ViewItem,
  ViewTodo,
} from './model';
import { partyNames } from './party';
import { aiFlagsOf, DAY_MS, issueFlags, itemAutoFlags, progressOf } from './progress';
import { isNotSent, isPending, unsentFor } from './sending';
import { countSources } from './sources';
import { countTags } from './tags';
import { buildTimeline } from './timeline';
import { answerPath, intakePath } from './virtual';

export interface ViewOptions {
  readonly mode: View['mode'];
  /** ISO 8601。放置（stale）の計算と generatedAt */
  readonly now: string;
  /** 往復の記録（最近の変化に、新しい順に 30 まで並べる） */
  readonly rounds?: readonly RoundRecord[];
  /** エージェントが `pull --wait` で待っているか（store が `.ronten/ai-waiting` から決める） */
  readonly aiLive?: boolean;
}

/** 画面の「最近の変化」に出す往復の数 */
export const RECENT_ROUNDS = 30;

/** 関係する決まりは、未決（open・asking）の質問にだけ添える。回答には、取り消した返事の印を付ける */
function toViewItem(
  state: State,
  item: Item,
  answers: readonly Answer[],
  autoFlags: ViewItem['autoFlags'],
  related: RelatedFacts,
): ViewItem {
  const { created: _created, withdrawn: _withdrawn, ...rest } = item;
  return {
    ...rest,
    autoFlags,
    answers: answers.map((a) => ({ ...a, withdrawn: isWithdrawnAnswer(state, a) })),
    relatedFacts: isPending(item.status) ? related(item.text, item.tags) : [],
  };
}

/** 取り消した返事を指す根拠のパス：取り消した取り込みと、それを引いた回答（ID の順） */
function withdrawnPaths(state: State): string[] {
  return [
    ...Object.values(state.intakes)
      .filter((t) => t.withdrawn !== null)
      .sort(byId)
      .map((t) => intakePath(t.id)),
    ...Object.values(state.answers)
      .filter((a) => isWithdrawnAnswer(state, a))
      .sort(byId)
      .map((a) => answerPath(a.id)),
  ];
}

/**
 * 論点の、決着していない食い違い（人が決めるものを先に。無ければ新しい方を採って結論を待つもの）：古い方の決まりと新しい方
 * （ぶつけた回答は、原文とどの質問への回答かを添える）
 */
function viewConflict(state: State, issue: Issue): ViewConflict | null {
  const open = openConflicts(issue);
  const conflict = open.find((c) => conflictStageOf(issue, c) === 'pending') ?? open[0];
  if (conflict === undefined) return null;
  const sides = conflictSides(conflict);
  const answer = conflict.answer === null ? undefined : state.answers[conflict.answer];
  const item = answer ? state.items[answer.item] : undefined;
  return {
    stage: conflict.resolved ? 'taking' : 'pending',
    note: conflict.note,
    evidence: conflict.evidence,
    facts: sides.old,
    answer:
      answer && item
        ? {
            id: answer.id,
            item: item.id,
            about: item.text,
            issue: item.issue,
            text: answer.text,
            from: answer.from,
            via: answer.via,
            withdrawn: isWithdrawnAnswer(state, answer),
          }
        : null,
    fact: sides.fact,
  };
}

export function buildView(state: State, config: Config, opts: ViewOptions): View {
  const now = Date.parse(opts.now);
  const answersByItem = answerIndex(state);
  // 論点 → 確認事項とその回答（ID の順。null は未分類）
  const partsByIssue = new Map<string | null, { item: Item; answers: Answer[] }[]>();
  for (const item of liveItems(state).sort(byId)) {
    const list = partsByIssue.get(item.issue) ?? [];
    list.push({ item, answers: answersByItem.get(item.id) ?? [] });
    partsByIssue.set(item.issue, list);
  }
  // 決まり：置き換え済みを導いた全件・今効いているもの（論点ごとの数と、質問に関係する決まり）・候補の数（論点ごと。null は論点なし）
  const facts = viewFacts(state);
  const live = facts.filter((f) => f.state === 'active');
  const related = relatedFactsFinder(live);
  const liveFacts = new Map<IssueId | null, number>();
  for (const f of live) liveFacts.set(f.issue, (liveFacts.get(f.issue) ?? 0) + 1);
  const proposedFacts = new Map<IssueId | null, number>();
  for (const f of facts) if (f.state === 'proposed') proposedFacts.set(f.issue, (proposedFacts.get(f.issue) ?? 0) + 1);
  const links = linkIndex(state);
  const issues: ViewIssue[] = Object.values(state.issues)
    .filter((issue) => issue.status !== 'closed')
    .sort(byId)
    .map((issue) => {
      const {
        created: _created,
        flags: _flags,
        links: _links,
        conflicts: _conflicts,
        withdrawn: _withdrawn,
        ...rest
      } = issue;
      const parts = partsByIssue.get(issue.id) ?? [];
      const progress = progressOf(state, issue, config.internalParty);
      const autoFlags = issueFlags(state, issue, parts, progress, config.staleDays, now);
      const items = parts.map(({ item, answers }) =>
        toViewItem(state, item, answers, autoFlags.items.get(item.id) ?? [], related),
      );
      return {
        ...rest,
        flags: aiFlagsOf(issue).map((f) => ({ type: f.type, note: f.note, items: f.items })),
        autoFlags: autoFlags.issue,
        items,
        phase: progress.phase,
        turn: progress.turn,
        next: progress.next,
        links: links.get(issue.id) ?? [],
        conflict: viewConflict(state, issue),
        counts: {
          unexplored: items.reduce((n, i) => n + unexplored(i.answers.filter((a) => !a.withdrawn)).length, 0),
          facts: liveFacts.get(issue.id) ?? 0,
        },
        timeline: buildTimeline(state, issue),
      };
    });
  const unassigned = (partsByIssue.get(null) ?? []).map(({ item, answers }) =>
    toViewItem(state, item, answers, itemAutoFlags(state, item, answers), related),
  );
  const rules = Object.values(state.rules).sort(byId);
  // 相手に出す質問：承認済みで、まだ送っていない質問か、OK 済みの「相手に出す文」がある確認先ごと（中身は export と同じ関数）
  const outboxParties = new Set([
    ...Object.values(state.items).flatMap((i) => (i.party === null ? [] : [i.party])),
    ...Object.values(state.letters).map((l) => l.party),
  ]);
  const outbox = [...outboxParties].flatMap((party) => {
    const unsent = unsentFor(state, party, config.internalParty);
    if (unsent.items.length === 0 && unsent.letters.length === 0) return [];
    const r = buildExport(state, config, party, 'md');
    return [
      {
        party,
        count: r.count,
        text: r.text,
        items: unsent.items.map((i) => i.id),
        letters: unsent.letters.map((l) => l.id),
      },
    ];
  });
  return {
    mode: opts.mode,
    project: config.name,
    generatedAt: opts.now,
    parties: partyNames(config),
    internalParty: config.internalParty,
    story: state.story,
    storyBehind: state.story === null ? 0 : Math.max(0, state.seq.round - state.story.round),
    sources: countSources(state),
    issues,
    unassigned,
    intakes: Object.values(state.intakes).sort(byId),
    withdrawnPaths: withdrawnPaths(state),
    tags: countTags(state),
    todo: buildTodo({
      issues,
      unassigned,
      proposedRules: rules.filter((r) => r.status === 'proposed').length,
      proposedFacts,
      outbox,
      now,
      replyDays: config.replyDays,
      internalParty: config.internalParty,
    }),
    ai: { live: opts.aiLive ?? false },
    outbox,
    recent: [...(opts.rounds ?? [])]
      .sort((a, b) => b.n - a.n)
      .slice(0, RECENT_ROUNDS)
      .map((r) => ({ n: r.n, by: r.by, at: r.at, message: r.message, changes: r.changes })),
    rules,
    facts,
    factKinds: config.factKinds,
    messages: state.messages,
    requests: Object.values(state.requests).sort(byId),
    inbox: { count: state.inbox.length, changes: inboxChanges(state), issues: inboxIssues(state) },
  };
}

/** 期限の近い論点を先に（`YYYY-MM-DD` の期限だけを比べる。無い・自由な文は後ろ） */
function dueKey(issue: ViewIssue | undefined): number {
  const due = issue?.due ?? '';
  return /^\d{4}-\d{2}-\d{2}$/u.test(due) ? Date.parse(due) : Number.POSITIVE_INFINITY;
}

interface TodoInput {
  readonly issues: readonly ViewIssue[];
  readonly unassigned: readonly ViewItem[];
  readonly proposedRules: number;
  /** 決まりの候補の数（論点ごと。null は論点なし） */
  readonly proposedFacts: ReadonlyMap<IssueId | null, number>;
  readonly outbox: View['outbox'];
  /** ミリ秒 */
  readonly now: number;
  readonly replyDays: number;
  readonly internalParty: string;
}

/**
 * あなたの番（押せば済むものだけ）：食い違い → 結論の案 → 決まりの候補 → 質問の案 → 相手に送る → 返事が来ていない → 社内で決める →
 * 確認先を決める → 提案中のルール。同じ種類の中は、期限の近い論点を先に（論点なしの決まりの候補は、論点のものの後）。保留の論点は出さない。
 * 食い違いを決める前の結論の案・新しい方を採る前に出ていた結論の案は、結論の案に入れない（食い違いを先に決める・AI が出し直す）
 */
function buildTodo(input: TodoInput): ViewTodo[] {
  const { issues, unassigned, proposedRules, proposedFacts, outbox, now, replyDays, internalParty } = input;
  const active = issues.filter((i) => i.status === 'open');
  const byIssue = new Map(active.map((i) => [i.id, i]));
  const byDue = (list: ViewTodo[]): ViewTodo[] =>
    list.sort(
      (a, b) => dueKey(a.issue ? byIssue.get(a.issue) : undefined) - dueKey(b.issue ? byIssue.get(b.issue) : undefined),
    );
  const items = [...active.flatMap((i) => i.items), ...unassigned];
  const todo: ViewTodo[] = [];
  todo.push(
    ...byDue(
      active.flatMap((issue): ViewTodo[] =>
        issue.conflict?.stage === 'pending'
          ? [
              {
                kind: 'conflict',
                issue: issue.id,
                item: null,
                party: null,
                text: `「${issue.title}」の食い違い：どちらを採るか決める（${clip(issue.conflict.note, 60)}）`,
              },
            ]
          : [],
      ),
    ),
  );
  todo.push(
    ...byDue(
      active.flatMap((issue): ViewTodo[] =>
        issue.conclusion?.state === 'proposed' &&
        issue.conflict?.stage !== 'pending' &&
        !(issue.conflict?.stage === 'taking' && issue.turn === 'ai')
          ? [
              {
                kind: 'conclusion',
                issue: issue.id,
                item: null,
                party: null,
                text: `「${issue.title}」の結論を確かめる：「${clip(plainOf(issue.conclusion.text), 60)}」`,
              },
            ]
          : [],
      ),
    ),
  );
  todo.push(
    ...byDue(
      active.flatMap((issue): ViewTodo[] => {
        const n = proposedFacts.get(issue.id) ?? 0;
        return n
          ? [
              {
                kind: 'facts',
                issue: issue.id,
                item: null,
                party: null,
                text: `「${issue.title}」：決まりの候補を確かめる（${n} 件）`,
              },
            ]
          : [];
      }),
    ),
  );
  const looseFacts = proposedFacts.get(null) ?? 0;
  if (looseFacts)
    todo.push({
      kind: 'facts',
      issue: null,
      item: null,
      party: null,
      text: `論点なし：決まりの候補を確かめる（${looseFacts} 件）`,
    });
  todo.push(
    ...byDue(
      items.flatMap((item): ViewTodo[] =>
        isPending(item.status) && item.draft?.state === 'proposed'
          ? [
              {
                kind: 'draft',
                issue: item.issue,
                item: item.id,
                party: null,
                text: `質問を確かめる：「${clip(item.draft.text, 60)}」`,
              },
            ]
          : [],
      ),
    ),
  );
  for (const o of outbox)
    todo.push({ kind: 'send', issue: null, item: null, party: o.party, text: `${o.party}に質問 ${o.count} 件を送る` });
  todo.push(
    ...byDue(
      items.flatMap((item): ViewTodo[] => {
        if (!isPending(item.status) || item.askedAt === null) return [];
        const days = Math.floor((now - Date.parse(item.askedAt)) / DAY_MS);
        if (days < replyDays) return [];
        return [
          {
            kind: 'nudge',
            issue: item.issue,
            item: item.id,
            party: item.party,
            text: `${item.party ?? '相手'}から返事が来ていない（${days} 日）：「${clip(item.draft?.text ?? item.text, 60)}」`,
          },
        ];
      }),
    ),
  );
  // 相手に聞かず、利用者が決めること（社内）と、だれに聞くか決まっていないこと
  todo.push(
    ...byDue(
      items.flatMap((item): ViewTodo[] =>
        isNotSent(item) && item.party === internalParty
          ? [
              {
                kind: 'internal',
                issue: item.issue,
                item: item.id,
                party: internalParty,
                text: `社内で決める：「${clip(item.text, 60)}」`,
              },
            ]
          : [],
      ),
    ),
  );
  todo.push(
    ...byDue(
      items.flatMap((item): ViewTodo[] =>
        isNotSent(item) && item.party === null && item.draft?.state !== 'proposed'
          ? [
              {
                kind: 'assign',
                issue: item.issue,
                item: item.id,
                party: null,
                text: `聞く相手を決める：「${clip(item.text, 60)}」`,
              },
            ]
          : [],
      ),
    ),
  );
  if (proposedRules)
    todo.push({
      kind: 'rule',
      issue: null,
      item: null,
      party: null,
      text: `提案中のルール ${proposedRules} 件を確かめる`,
    });
  return todo;
}
