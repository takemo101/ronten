// 論点の op：足す・直す（AI と人）、まとめる（AI）。
// まとめると、まとめた論点のスレッド・決定・スレッドの外のメッセージ・資料の論点は先の論点へ移り、まとめた論点は閉じる（消さない）。
import { issueId, type MaterialId } from '../ids';
import type { Issue, State } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText } from './changes';
import { moveLinks } from './link';
import { moveMaterials } from './material';
import { defineRef, findIssue } from './refs';
import type { AiSteps, HumanSteps, Step } from './run';
import { moveThread } from './thread';

function addIssue(s: State, title: string, chapter: string | null, now: string): Issue {
  s.seq.issue += 1;
  const issue: Issue = {
    id: issueId(s.seq.issue),
    title,
    chapter,
    status: 'open',
    mergedInto: null,
    conclusion: null,
    links: [],
    deleted: null,
    created: now,
    updated: now,
  };
  s.issues[issue.id] = issue;
  return issue;
}

/** 題・章を直す（章は null で外す。省いた欄はそのまま） */
function updateIssue(issue: Issue, patch: { title?: string; chapter?: string | null }, now: string): void {
  if (patch.title !== undefined) issue.title = patch.title;
  if (patch.chapter !== undefined) issue.chapter = patch.chapter;
  issue.updated = now;
}

const chapterText = (chapter: string | null | undefined): string =>
  chapter === undefined ? '' : chapter === null ? '（章を外した）' : `（章「${chapter}」）`;

/**
 * from の中身（関連・資料の論点も）を into へ移し、from を閉じる。into に結論が無ければ from の結論を移す。
 * 論点が変わった資料は、front matter を書き直す（writes）
 */
function mergeInto(s: State, from: Issue, into: Issue, now: string, writes: Map<MaterialId, string | null>): void {
  for (const t of Object.values(s.threads)) if (t.issue === from.id) moveThread(s, t, into.id, now);
  for (const m of Object.values(s.messages)) if (m.thread === null && m.issue === from.id) m.issue = into.id;
  for (const d of Object.values(s.decisions)) if (d.issue === from.id) d.issue = into.id;
  for (const id of moveMaterials(s, from, into)) if (!writes.has(id)) writes.set(id, null);
  if (into.conclusion === null && from.conclusion !== null) {
    into.conclusion = from.conclusion;
    from.conclusion = null;
  }
  moveLinks(s, from, into);
  from.status = 'closed';
  from.mergedInto = into.id;
  from.updated = now;
  into.updated = now;
}

export const issueAiSteps: Pick<AiSteps, 'add_issue' | 'update_issue' | 'merge_issues'> = {
  add_issue(run, op): Step {
    const issue = addIssue(run.s, op.title, op.chapter ?? null, run.ctx.now);
    const ref = defineRef(run.refs, op.ref, issue.id);
    return ref.ok ? ok([`論点 ${issueText(run.s, issue.id)}を足した${chapterText(op.chapter)}`]) : ref;
  },
  update_issue(run, op): Step {
    const issue = findIssue(run.s, op.issue, run.refs);
    if (!issue.ok) return issue;
    updateIssue(issue.value, op, run.ctx.now);
    return ok([`${issueText(run.s, issue.value.id)}を直した${chapterText(op.chapter)}`]);
  },
  merge_issues(run, op): Step {
    const into = findIssue(run.s, op.into, run.refs);
    if (!into.ok) return into;
    const froms: Result<Issue, string>[] = op.from.map((id) =>
      id === into.value.id ? fail(`${id} を自分自身にはまとめられません`) : findIssue(run.s, id),
    );
    const errors = froms.flatMap((r) => (r.ok ? [] : r.errors));
    if (errors.length) return fail(...errors);
    const changes: string[] = [];
    for (const r of froms) {
      if (!r.ok) continue;
      mergeInto(run.s, r.value, into.value, run.ctx.now, run.writes);
      changes.push(`${issueText(run.s, r.value.id)}を ${issueText(run.s, into.value.id)}にまとめた`);
    }
    return ok(changes);
  },
};

export const issueHumanSteps: Pick<HumanSteps, 'add_issue' | 'update_issue'> = {
  add_issue: {
    apply: (run, op) => {
      addIssue(run.s, op.title, op.chapter, run.ctx.now);
      return ok(null);
    },
    // 変更の文は適用した直後に作る（足した論点は、いちばん新しい ID）
    describe: (s, op) => `論点 ${issueText(s, issueId(s.seq.issue))}を足した${chapterText(op.chapter)}`,
    // 受信箱を送るときには、あとの op で採番が進んでいるので、足した時刻と題で探す
    issues: (s, op, at) => [Object.values(s.issues).find((i) => i.created === at && i.title === op.title)?.id ?? null],
  },
  update_issue: {
    apply: (run, op) => {
      const issue = findIssue(run.s, op.issue);
      if (!issue.ok) return issue;
      updateIssue(issue.value, op, run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}を直した${chapterText(op.chapter)}`,
    issues: (_s, op) => [op.issue],
  },
};
