// 削除（ゴミ箱）と戻す op：論点・スレッド・メッセージ・資料（AI と人。AI は人のものも削除できるが、理由が必須）。
// 削除は印（deleted）を付けるだけで、記録は消さない（ID も再利用しない）。論点の削除は中のスレッドを未分類へ戻し、
// 印に記録する（戻すとき、まだ未分類のものを論点へ戻す）。スレッドの削除は中のメッセージも一緒に隠す（個々の印は付けない）。
import { byId, type MaterialId, type ThreadId } from '../ids';
import type { Actor, Deletion, Issue, Material, Message, State, Thread } from '../model';
import { ok } from '../result';
import { issueText, materialText, messageText, threadText } from './changes';
import {
  findDeleted,
  findIssue,
  findMaterial,
  findMessage,
  findThread,
  mustIssue,
  mustMessage,
  mustThread,
} from './refs';
import type { AiSteps, HumanSteps, Step } from './run';
import { moveThread } from './thread';

const deletion = (by: Actor, reason: string | null, at: string): Deletion => ({ at, by, reason });

const reasonText = (reason: string | null): string => (reason ? `（理由：${reason}）` : '');

// ---------- 適用（AI と人で共通。対象は引いたあと） ----------

/** 論点を削除する：中のスレッドを未分類へ（ID の順に印へ記録する）。未分類に戻したスレッドの数 */
function deleteIssue(s: State, issue: Issue, by: Actor, reason: string | null, now: string): number {
  const threads = Object.values(s.threads)
    .filter((t) => t.issue === issue.id)
    .sort(byId);
  for (const t of threads) moveThread(s, t, null, now);
  issue.deleted = { ...deletion(by, reason, now), threads: threads.map((t) => t.id) };
  issue.updated = now;
  return threads.length;
}

/** 論点を戻す：削除で未分類に戻したスレッドのうち、まだ未分類のものを論点へ戻す。戻したスレッド */
function restoreIssue(s: State, issue: Issue, now: string): ThreadId[] {
  const back: ThreadId[] = [];
  for (const id of issue.deleted?.threads ?? []) if (s.threads[id]?.issue === null) back.push(id);
  issue.deleted = null;
  for (const id of back) moveThread(s, mustThread(s, id), issue.id, now);
  issue.updated = now;
  return back;
}

/** スレッド・メッセージ・資料の印を付ける・外す。触ったスレッド・論点の更新時刻も進める */
function mark(record: Thread | Material, d: Deletion | null, now: string): void {
  record.deleted = d;
  record.updated = now;
}

function markMessage(s: State, m: Message, d: Deletion | null, now: string): void {
  m.deleted = d;
  const thread = m.thread === null ? undefined : s.threads[m.thread];
  if (thread) thread.updated = now;
}

/** 資料の印は front matter にも書く（本文はファイルのまま） */
function markMaterial(writes: Map<MaterialId, string | null>, m: Material, d: Deletion | null, now: string): void {
  mark(m, d, now);
  if (!writes.has(m.id)) writes.set(m.id, null);
}

// ---------- 変更の文（適用した直後の状態で作る） ----------

const issueDeletedText = (s: State, id: string, reason: string | null): string => {
  const n = mustIssue(s, id).deleted?.threads.length ?? 0;
  return `${issueText(s, id)}を削除した${n ? `（中のスレッド ${n} 件は未分類に戻した）` : ''}${reasonText(reason)}`;
};

const issueRestoredText = (s: State, id: string, back: number): string =>
  `${issueText(s, id)}を戻した${back ? `（未分類のスレッド ${back} 件を論点へ戻した）` : ''}`;

const messageDoneText = (s: State, id: string, done: string, reason: string | null): string => {
  const m = mustMessage(s, id);
  const place = m.thread !== null ? threadText(s, m.thread) : m.issue !== null ? issueText(s, m.issue) : null;
  const what = `${m.kind === 'memo' ? 'メモ ' : ''}${messageText(s, m)}`;
  return `${place === null ? what : `${place}の${m.kind === 'memo' ? '' : ' '}${what}`}を${done}${reasonText(reason)}`;
};

// ---------- AI の op ----------

export const trashAiSteps: Pick<
  AiSteps,
  | 'delete_issue'
  | 'restore_issue'
  | 'delete_thread'
  | 'restore_thread'
  | 'delete_message'
  | 'restore_message'
  | 'delete_material'
  | 'restore_material'
> = {
  delete_issue(run, op): Step {
    const issue = findIssue(run.s, op.issue, run.refs);
    if (!issue.ok) return issue;
    deleteIssue(run.s, issue.value, 'ai', op.reason, run.ctx.now);
    return ok([issueDeletedText(run.s, issue.value.id, op.reason)]);
  },
  restore_issue(run, op): Step {
    const issue = findDeleted(run.s, 'issue', op.issue, run.refs);
    if (!issue.ok) return issue;
    const back = restoreIssue(run.s, issue.value, run.ctx.now);
    return ok([issueRestoredText(run.s, issue.value.id, back.length)]);
  },
  delete_thread(run, op): Step {
    const thread = findThread(run.s, op.thread, run.refs);
    if (!thread.ok) return thread;
    mark(thread.value, deletion('ai', op.reason, run.ctx.now), run.ctx.now);
    return ok([`${threadText(run.s, thread.value.id)}を削除した${reasonText(op.reason)}`]);
  },
  restore_thread(run, op): Step {
    const thread = findDeleted(run.s, 'thread', op.thread, run.refs);
    if (!thread.ok) return thread;
    mark(thread.value, null, run.ctx.now);
    return ok([`${threadText(run.s, thread.value.id)}を戻した`]);
  },
  delete_message(run, op): Step {
    const m = findMessage(run.s, op.message, run.refs);
    if (!m.ok) return m;
    markMessage(run.s, m.value, deletion('ai', op.reason, run.ctx.now), run.ctx.now);
    return ok([messageDoneText(run.s, m.value.id, '削除した', op.reason)]);
  },
  restore_message(run, op): Step {
    const m = findDeleted(run.s, 'message', op.message, run.refs);
    if (!m.ok) return m;
    markMessage(run.s, m.value, null, run.ctx.now);
    return ok([messageDoneText(run.s, m.value.id, '戻した', null)]);
  },
  delete_material(run, op): Step {
    const m = findMaterial(run.s, op.material, run.refs);
    if (!m.ok) return m;
    markMaterial(run.writes, m.value, deletion('ai', op.reason, run.ctx.now), run.ctx.now);
    return ok([`${materialText(run.s, m.value.id)}を削除した${reasonText(op.reason)}`]);
  },
  restore_material(run, op): Step {
    const m = findDeleted(run.s, 'material', op.material, run.refs);
    if (!m.ok) return m;
    markMaterial(run.writes, m.value, null, run.ctx.now);
    return ok([`${materialText(run.s, m.value.id)}を戻した`]);
  },
};

// ---------- 人の op ----------

/** メッセージの論点（スレッドの論点か、スレッドの外のメッセージの論点） */
const messageIssue = (s: State, id: string): string | null => {
  const m = mustMessage(s, id);
  return m.thread !== null ? mustThread(s, m.thread).issue : m.issue;
};

export const trashHumanSteps: Pick<
  HumanSteps,
  | 'delete_issue'
  | 'restore_issue'
  | 'delete_thread'
  | 'restore_thread'
  | 'delete_message'
  | 'restore_message'
  | 'delete_material'
  | 'restore_material'
> = {
  delete_issue: {
    apply: (run, op) => {
      const issue = findIssue(run.s, op.issue);
      if (!issue.ok) return issue;
      deleteIssue(run.s, issue.value, 'human', op.reason, run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => issueDeletedText(s, op.issue, op.reason),
    issues: (_s, op) => [op.issue],
  },
  restore_issue: {
    apply: (run, op) => {
      const issue = findDeleted(run.s, 'issue', op.issue);
      if (!issue.ok) return issue;
      restoreIssue(run.s, issue.value, run.ctx.now);
      return ok(null);
    },
    // 適用した直後に作る：戻したスレッドは、その時刻に論点へ移ったもの
    describe: (s, op, at) =>
      issueRestoredText(
        s,
        op.issue,
        Object.values(s.threads).filter((t) => t.issue === op.issue && t.updated === at).length,
      ),
    issues: (_s, op) => [op.issue],
  },
  delete_thread: {
    apply: (run, op) => {
      const thread = findThread(run.s, op.thread);
      if (!thread.ok) return thread;
      mark(thread.value, deletion('human', op.reason, run.ctx.now), run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => `${threadText(s, op.thread)}を削除した${reasonText(op.reason)}`,
    issues: (s, op) => [mustThread(s, op.thread).issue],
  },
  restore_thread: {
    apply: (run, op) => {
      const thread = findDeleted(run.s, 'thread', op.thread);
      if (!thread.ok) return thread;
      mark(thread.value, null, run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => `${threadText(s, op.thread)}を戻した`,
    issues: (s, op) => [mustThread(s, op.thread).issue],
  },
  delete_message: {
    apply: (run, op) => {
      const m = findMessage(run.s, op.message);
      if (!m.ok) return m;
      markMessage(run.s, m.value, deletion('human', op.reason, run.ctx.now), run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => messageDoneText(s, op.message, '削除した', op.reason),
    issues: (s, op) => [messageIssue(s, op.message)],
  },
  restore_message: {
    apply: (run, op) => {
      const m = findDeleted(run.s, 'message', op.message);
      if (!m.ok) return m;
      markMessage(run.s, m.value, null, run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => messageDoneText(s, op.message, '戻した', null),
    issues: (s, op) => [messageIssue(s, op.message)],
  },
  delete_material: {
    apply: (run, op) => {
      const m = findMaterial(run.s, op.material);
      if (!m.ok) return m;
      markMaterial(run.writes, m.value, deletion('human', op.reason, run.ctx.now), run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => `${materialText(s, op.material)}を削除した${reasonText(op.reason)}`,
    issues: (s, op) => s.materials[op.material]?.issues ?? [],
  },
  restore_material: {
    apply: (run, op) => {
      const m = findDeleted(run.s, 'material', op.material);
      if (!m.ok) return m;
      markMaterial(run.writes, m.value, null, run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => `${materialText(s, op.material)}を戻した`,
    issues: (s, op) => s.materials[op.material]?.issues ?? [],
  },
};
