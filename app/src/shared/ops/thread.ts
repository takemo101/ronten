// スレッドと取り込みの op：取り込み（ingest）・スレッドを直す・AI が読んだ（AI）、足す・直す・論点を移す・決着（人）。
// 取り込みはスレッドを key で探し、メッセージを key（無ければ発言者・日時・本文）で重ねずに足す（何度流しても増えない）。
import { type IssueId, messageId, threadId } from '../ids';
import type { AiOp, IngestMessage, Message, State, Thread } from '../model';
import { nameKey } from '../people';
import { fail, ok, type Result } from '../result';
import { issueText, movedText, threadText } from './changes';
import { defineRef, findIssue, findPerson, findThread, lookupPerson, mustIssue, mustThread, peopleOf } from './refs';
import type { AiRun, AiSteps, HumanSteps, Step } from './run';

/** スレッドを論点に移す（null は未分類）。スレッドの中のメッセージの論点もそろえる。決定は論点に残る */
export function moveThread(s: State, thread: Thread, issue: IssueId | null, now: string): void {
  for (const id of [thread.issue, issue]) {
    const touched = id === null ? undefined : s.issues[id];
    if (touched) touched.updated = now;
  }
  thread.issue = issue;
  thread.updated = now;
  for (const m of Object.values(s.messages)) if (m.thread === thread.id) m.issue = issue;
}

/** op の論点（`@ref`・null・省略）を引く。省略は undefined */
function issueRefOf(run: AiRun, ref: string | null | undefined): Result<IssueId | null | undefined, string> {
  if (ref === undefined || ref === null) return ok(ref);
  const issue = findIssue(run.s, ref, run.refs);
  return issue.ok ? ok(issue.value.id) : issue;
}

type IngestThread = Extract<AiOp, { op: 'ingest' }>['thread'];

/** key でスレッドを探し、無ければ作る。あれば書いた欄だけ直す。作ったか */
function upsertThread(run: AiRun, t: IngestThread): Result<{ thread: Thread; created: boolean }, string> {
  const { s, ctx } = run;
  const issue = issueRefOf(run, t.issue);
  const people = t.with === undefined ? ok(undefined) : peopleOf(s, t.with, run.refs);
  if (!issue.ok || !people.ok) return fail(...(issue.ok ? [] : issue.errors), ...(people.ok ? [] : people.errors));
  const found = Object.values(s.threads).find((x) => x.key === t.key);
  if (found?.deleted)
    return fail(`key「${t.key}」のスレッド ${found.id} は削除されています（取り込まない。戻すなら restore_thread）`);
  if (found) {
    if (issue.value !== undefined && issue.value !== found.issue) moveThread(s, found, issue.value, ctx.now);
    Object.assign(found, {
      label: t.label,
      about: t.about,
      with: people.value ?? found.with,
      url: t.url === undefined ? found.url : t.url,
      path: t.path === undefined ? found.path : t.path,
    });
    const ref = defineRef(run.refs, t.ref, found.id);
    return ref.ok ? ok({ thread: found, created: false }) : ref;
  }
  s.seq.thread += 1;
  const thread: Thread = {
    id: threadId(s.seq.thread),
    key: t.key,
    issue: issue.value ?? null,
    channel: t.channel,
    label: t.label,
    about: t.about,
    with: people.value ?? [],
    url: t.url ?? null,
    path: t.path ?? null,
    settled: false,
    reviewedAt: null,
    deleted: null,
    created: ctx.now,
    updated: ctx.now,
  };
  s.threads[thread.id] = thread;
  if (thread.issue !== null) mustIssue(s, thread.issue).updated = ctx.now;
  const ref = defineRef(run.refs, t.ref, thread.id);
  return ref.ok ? ok({ thread, created: true }) : ref;
}

/** 同じスレッドに、もう取り込んだメッセージか（key が同じ。key が無ければ発言者・日時・本文が同じ） */
function alreadyIn(s: State, thread: Thread, m: IngestMessage, speaker: Pick<Message, 'by' | 'name'>): boolean {
  return Object.values(s.messages).some((x) => {
    if (x.thread !== thread.id) return false;
    if (m.key !== undefined) return x.key === m.key;
    const sameSpeaker =
      speaker.by !== null
        ? x.by === speaker.by
        : x.by === null && x.name !== null && nameKey(x.name) === nameKey(speaker.name ?? '');
    return sameSpeaker && x.at === (m.at ?? null) && x.text === m.text;
  });
}

/** 取り込むメッセージ 1 件：発言者を名簿で引き（無ければ名前のまま）、資料のスレッドなら原文を照合する。足したか */
function ingestMessage(run: AiRun, thread: Thread, m: IngestMessage): Result<boolean, string> {
  const { s, ctx } = run;
  const found = lookupPerson(s, m.by, run.refs);
  if (!found.ok) return found;
  const speaker = found.value ? { by: found.value.id, name: null } : { by: null, name: m.by };
  if (alreadyIn(s, thread, m, speaker)) return ok(false);
  let evidence: Message['evidence'] = null;
  if (thread.path !== null) {
    const r = ctx.resolveEvidence({ path: thread.path, lines: m.lines, quote: m.text });
    if (!r.ok) return r;
    evidence = r.value;
  }
  s.seq.message += 1;
  const message: Message = {
    id: messageId(s.seq.message),
    thread: thread.id,
    issue: thread.issue,
    kind: 'said',
    ...speaker,
    at: m.at ?? null,
    text: m.text,
    key: m.key ?? null,
    url: m.url ?? null,
    evidence,
    replyTo: null,
    about: null,
    draft: null,
    material: null,
    author: 'ai',
    deleted: null,
    created: ctx.now,
  };
  s.messages[message.id] = message;
  return ok(true);
}

export const threadAiSteps: Pick<AiSteps, 'ingest' | 'update_thread' | 'reviewed'> = {
  ingest(run, op): Step {
    const up = upsertThread(run, op.thread);
    if (!up.ok) return up;
    const { thread, created } = up.value;
    const errors: string[] = [];
    let added = 0;
    op.messages.forEach((m, i) => {
      const r = ingestMessage(run, thread, m);
      if (!r.ok) errors.push(...r.errors.map((e) => `messages[${i}]：${e}`));
      else if (r.value) added += 1;
    });
    if (errors.length) return fail(...errors);
    thread.updated = run.ctx.now;
    const skipped = op.messages.length - added;
    const skippedText = skipped ? `（${skipped} 件は取り込み済みで飛ばした）` : '';
    const place = thread.issue === null ? '' : `（${issueText(run.s, thread.issue)}）`;
    return ok([
      created
        ? `新しいスレッド ${threadText(run.s, thread.id)}${place}に ${added} 件取り込んだ${skippedText}`
        : `${threadText(run.s, thread.id)}に ${added} 件取り込んだ${skippedText}`,
    ]);
  },
  update_thread(run, op): Step {
    const { s, ctx } = run;
    const thread = findThread(s, op.thread, run.refs);
    const issue = issueRefOf(run, op.issue);
    const people = op.with === undefined ? ok(undefined) : peopleOf(s, op.with, run.refs);
    if (!thread.ok || !issue.ok || !people.ok)
      return fail(
        ...(thread.ok ? [] : thread.errors),
        ...(issue.ok ? [] : issue.errors),
        ...(people.ok ? [] : people.errors),
      );
    const t = thread.value;
    const changes: string[] = [];
    if (issue.value !== undefined && issue.value !== t.issue) {
      moveThread(s, t, issue.value, ctx.now);
      changes.push(movedText(s, t.id, issue.value));
    }
    if (op.settled !== undefined && op.settled !== t.settled)
      changes.push(`${threadText(s, t.id)}を${op.settled ? '決着にした' : 'やり取り中に戻した'}`);
    Object.assign(t, {
      label: op.label ?? t.label,
      about: op.about ?? t.about,
      with: people.value ?? t.with,
      url: op.url === undefined ? t.url : op.url,
      settled: op.settled ?? t.settled,
      updated: ctx.now,
    });
    const edited = op.label !== undefined || op.about !== undefined || op.with !== undefined || op.url !== undefined;
    if (edited || changes.length === 0) changes.push(`${threadText(s, t.id)}を直した`);
    return ok(changes);
  },
  reviewed(run, op): Step {
    const errors: string[] = [];
    const read: string[] = [];
    for (const ref of op.threads) {
      const thread = findThread(run.s, ref, run.refs);
      if (!thread.ok) errors.push(...thread.errors);
      else {
        thread.value.reviewedAt = run.ctx.now;
        read.push(threadText(run.s, thread.value.id));
      }
    }
    return errors.length ? fail(...errors) : ok([`${read.join('・')}を読んだ`]);
  },
};

/** 人の op の相手（名簿の人。重ねない） */
function withOf(s: State, ids: readonly string[]): Result<Thread['with'], string> {
  const out: Thread['with'] = [];
  const errors: string[] = [];
  for (const id of ids) {
    const p = findPerson(s, id);
    if (!p.ok) errors.push(...p.errors);
    else if (!out.includes(p.value.id)) out.push(p.value.id);
  }
  return errors.length ? fail(...errors) : ok(out);
}

export const threadHumanSteps: Pick<HumanSteps, 'add_thread' | 'update_thread' | 'move_thread' | 'settle_thread'> = {
  add_thread: {
    apply: (run, op) => {
      const { s, ctx } = run;
      const issue = op.issue === null ? ok(null) : findIssue(s, op.issue);
      const people = withOf(s, op.with);
      if (!issue.ok || !people.ok) return fail(...(issue.ok ? [] : issue.errors), ...(people.ok ? [] : people.errors));
      s.seq.thread += 1;
      const id = threadId(s.seq.thread);
      s.threads[id] = {
        id,
        // 人が足したスレッドの key（取り込みの key とぶつからない形）
        key: `manual:${id}`,
        issue: issue.value?.id ?? null,
        channel: op.channel,
        label: op.label,
        about: op.about,
        with: people.value,
        url: op.url ?? null,
        path: null,
        settled: false,
        reviewedAt: null,
        deleted: null,
        created: ctx.now,
        updated: ctx.now,
      };
      if (issue.value) issue.value.updated = ctx.now;
      return ok(null);
    },
    // 変更の文は適用した直後に作る（足したスレッドは、いちばん新しい ID）
    describe: (s, op) => {
      const id = threadId(s.seq.thread);
      return `スレッド ${threadText(s, id)}を足した（${op.issue === null ? '未分類' : issueText(s, op.issue)}）`;
    },
    issues: (_s, op) => [op.issue],
  },
  update_thread: {
    apply: (run, op) => {
      const thread = findThread(run.s, op.thread);
      const people = op.with === undefined ? ok(undefined) : withOf(run.s, op.with);
      if (!thread.ok || !people.ok)
        return fail(...(thread.ok ? [] : thread.errors), ...(people.ok ? [] : people.errors));
      const t = thread.value;
      if (
        op.label === undefined &&
        op.about === undefined &&
        op.with === undefined &&
        op.channel === undefined &&
        op.url === undefined
      )
        return fail(`${t.id} の直すもの（label・about・with・channel・url）がありません`);
      Object.assign(t, {
        label: op.label ?? t.label,
        about: op.about ?? t.about,
        with: people.value ?? t.with,
        channel: op.channel ?? t.channel,
        url: op.url === undefined ? t.url : op.url,
        updated: run.ctx.now,
      });
      return ok(null);
    },
    describe: (s, op) => `${threadText(s, op.thread)}を直した`,
    issues: (s, op) => [mustThread(s, op.thread).issue],
  },
  move_thread: {
    apply: (run, op) => {
      const thread = findThread(run.s, op.thread);
      if (!thread.ok) return thread;
      if (op.issue !== null) {
        const issue = findIssue(run.s, op.issue);
        if (!issue.ok) return issue;
      }
      if (thread.value.issue === op.issue)
        return fail(`${thread.value.id} は、もう ${issueText(run.s, op.issue)}にあります`);
      moveThread(run.s, thread.value, op.issue, run.ctx.now);
      return ok(null);
    },
    describe: (s, op) => movedText(s, op.thread, op.issue),
    issues: (_s, op) => [op.issue],
  },
  settle_thread: {
    apply: (run, op) => {
      const thread = findThread(run.s, op.thread);
      if (!thread.ok) return thread;
      if (thread.value.settled === op.settled)
        return fail(`${thread.value.id} は、もう${op.settled ? '決着' : 'やり取り中'}です`);
      thread.value.settled = op.settled;
      thread.value.updated = run.ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${threadText(s, op.thread)}を${op.settled ? '決着にした' : 'やり取り中に戻した'}`,
    issues: (s, op) => [mustThread(s, op.thread).issue],
  },
};
