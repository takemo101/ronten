// メッセージの op：AI の注記・送る文の下書き・取り下げ（AI）、AI に聞く・メモを残す・発言を足す・隠す（人）。
// スレッドの中のメッセージの論点は、スレッドの論点にそろえる（スレッドを移すと一緒に移る）。
import { type IssueId, messageId, type ThreadId } from '../ids';
import type { Message, State } from '../model';
import { meOf } from '../people';
import { fail, ok, type Result } from '../result';
import { issueText, materialText, personText, quoted, quotedPlain, threadText } from './changes';
import { defineRef, findIssue, findMaterial, findMessage, findPerson, findThread, mustMessage } from './refs';
import type { AiSteps, HumanSteps, Step } from './run';

type NewMessage = Pick<Message, 'thread' | 'issue' | 'kind' | 'by' | 'text' | 'author'> &
  Partial<Pick<Message, 'replyTo' | 'at' | 'material'>>;

function addMessage(s: State, m: NewMessage, now: string): Message {
  s.seq.message += 1;
  const message: Message = {
    id: messageId(s.seq.message),
    name: null,
    at: null,
    key: null,
    url: null,
    evidence: null,
    replyTo: null,
    material: null,
    hidden: false,
    reason: null,
    created: now,
    ...m,
  };
  s.messages[message.id] = message;
  const thread = message.thread === null ? undefined : s.threads[message.thread];
  if (thread) thread.updated = now;
  const issue = message.issue === null ? undefined : s.issues[message.issue];
  if (issue) issue.updated = now;
  return message;
}

/** メッセージの場所の文（スレッド・論点・案件の全体） */
const placeText = (s: State, m: Pick<Message, 'thread' | 'issue'>): string =>
  m.thread !== null ? threadText(s, m.thread) : m.issue !== null ? issueText(s, m.issue) : '案件の全体';

/** 場所（スレッドか論点か、どちらも無ければ案件の全体）。スレッドを書けば、論点はスレッドの論点 */
function placeOf(
  s: State,
  thread: string | null | undefined,
  issue: string | null | undefined,
  refs?: ReadonlyMap<string, string>,
): Result<{ thread: ThreadId | null; issue: IssueId | null }, string> {
  if (thread !== undefined && thread !== null) {
    const t = findThread(s, thread, refs);
    return t.ok ? ok({ thread: t.value.id, issue: t.value.issue }) : t;
  }
  if (issue !== undefined && issue !== null) {
    const i = findIssue(s, issue, refs);
    return i.ok ? ok({ thread: null, issue: i.value.id }) : i;
  }
  return ok({ thread: null, issue: null });
}

export const messageAiSteps: Pick<AiSteps, 'note' | 'draft' | 'withdraw_message'> = {
  note(run, op): Step {
    const { s } = run;
    let place: Result<{ thread: ThreadId | null; issue: IssueId | null }, string>;
    let replyTo: Message | null = null;
    if (op.replyTo !== undefined) {
      // 問いへの答えは、問いと同じ場所に置く
      const ask = findMessage(s, op.replyTo, run.refs);
      if (!ask.ok) return ask;
      if (ask.value.kind !== 'ask')
        return fail(`${ask.value.id} は人の問い（ask）ではありません（replyTo は問いにだけ）`);
      replyTo = ask.value;
      place = ok({ thread: ask.value.thread, issue: ask.value.issue });
    } else place = placeOf(s, op.thread, op.issue, run.refs);
    if (!place.ok) return place;
    const m = addMessage(
      s,
      {
        ...place.value,
        kind: 'note',
        by: null,
        text: op.text,
        author: 'ai',
        replyTo: replyTo?.id ?? null,
        // 資料についての問いへの答えは、同じ資料についての答え
        material: replyTo?.material ?? null,
      },
      run.ctx.now,
    );
    const ref = defineRef(run.refs, op.ref, m.id);
    if (!ref.ok) return ref;
    return ok([
      replyTo
        ? `${placeText(s, m)}の問い${quoted(replyTo.text)}に答えた`
        : `${placeText(s, m)}に注記${quotedPlain(op.text)}を書いた`,
    ]);
  },
  draft(run, op): Step {
    const thread = findThread(run.s, op.thread, run.refs);
    if (!thread.ok) return thread;
    const m = addMessage(
      run.s,
      { thread: thread.value.id, issue: thread.value.issue, kind: 'draft', by: null, text: op.text, author: 'ai' },
      run.ctx.now,
    );
    const ref = defineRef(run.refs, op.ref, m.id);
    return ref.ok ? ok([`${threadText(run.s, thread.value.id)}に送る文の下書き${quoted(op.text)}を書いた`]) : ref;
  },
  withdraw_message(run, op): Step {
    const m = findMessage(run.s, op.message);
    if (!m.ok) return m;
    const msg = m.value;
    if (msg.kind === 'memo') return fail(`${msg.id} は人のメモです（AI はメモを取り下げません。隠すのは人）`);
    if (msg.author !== 'ai' || (msg.kind !== 'note' && msg.kind !== 'draft'))
      return fail(`${msg.id} は AI が書いた注記・下書きではありません（取り下げられるのは AI の注記・下書きだけ）`);
    if (msg.hidden) return fail(`${msg.id} は、もう隠れています`);
    msg.hidden = true;
    msg.reason = op.reason;
    return ok([
      `${placeText(run.s, msg)}の${msg.kind === 'draft' ? '下書き' : '注記'}${quotedPlain(msg.text)}を取り下げた`,
    ]);
  },
};

/** 隠す・戻すの文 */
const hideText = (s: State, id: string, hidden: boolean): string => {
  const m = mustMessage(s, id);
  return `${placeText(s, m)}の${m.kind === 'memo' ? 'メモ' : ''}${quotedPlain(m.text)}を${hidden ? '隠した' : '戻した'}`;
};

export const messageHumanSteps: Pick<HumanSteps, 'ask_ai' | 'memo' | 'say' | 'hide_message' | 'unhide_message'> = {
  ask_ai: {
    apply: (run, op) => {
      const place = placeOf(run.s, op.thread, op.issue);
      const material = op.material === null ? ok(null) : findMaterial(run.s, op.material);
      if (!place.ok || !material.ok)
        return fail(...(place.ok ? [] : place.errors), ...(material.ok ? [] : material.errors));
      const me = meOf(run.s);
      addMessage(
        run.s,
        {
          ...place.value,
          kind: 'ask',
          by: me?.id ?? null,
          text: op.text,
          author: 'human',
          material: material.value?.id ?? null,
        },
        run.ctx.now,
      );
      return ok(null);
    },
    describe: (s, op) => {
      if (op.material !== null) return `${materialText(s, op.material)}について AI に聞いた${quoted(op.text)}`;
      const place = placeOf(s, op.thread, op.issue);
      return `${place.ok ? placeText(s, place.value) : '案件の全体'}について AI に聞いた${quoted(op.text)}`;
    },
    issues: (s, op) => [
      op.thread === null ? op.issue : (s.threads[op.thread]?.issue ?? null),
      ...(op.material === null ? [] : (s.materials[op.material]?.issues ?? [])),
    ],
  },
  memo: {
    apply: (run, op) => {
      const place = placeOf(run.s, op.thread, op.issue);
      if (!place.ok) return place;
      if (place.value.thread === null && place.value.issue === null)
        return fail('メモはスレッドか論点に残します（thread か issue が要ります）');
      const me = meOf(run.s);
      addMessage(
        run.s,
        { ...place.value, kind: 'memo', by: me?.id ?? null, text: op.text, author: 'human', at: run.ctx.now },
        run.ctx.now,
      );
      return ok(null);
    },
    describe: (s, op) => {
      const place = placeOf(s, op.thread, op.issue);
      return `${place.ok ? placeText(s, place.value) : '案件の全体'}にメモを残した${quoted(op.text)}`;
    },
    issues: (s, op) => [op.thread === null ? op.issue : (s.threads[op.thread]?.issue ?? null)],
  },
  say: {
    apply: (run, op) => {
      const thread = findThread(run.s, op.thread);
      const person = findPerson(run.s, op.by);
      if (!thread.ok || !person.ok)
        return fail(...(thread.ok ? [] : thread.errors), ...(person.ok ? [] : person.errors));
      addMessage(
        run.s,
        {
          thread: thread.value.id,
          issue: thread.value.issue,
          kind: 'said',
          by: person.value.id,
          text: op.text,
          author: 'human',
          at: op.at ?? null,
        },
        run.ctx.now,
      );
      return ok(null);
    },
    describe: (s, op) => `${threadText(s, op.thread)}に ${personText(s, op.by)}の発言${quoted(op.text)}を足した`,
    issues: (s, op) => [s.threads[op.thread]?.issue ?? null],
  },
  hide_message: {
    apply: (run, op) => {
      const m = findMessage(run.s, op.message);
      if (!m.ok) return m;
      if (m.value.hidden) return fail(`${m.value.id} は、もう隠れています`);
      m.value.hidden = true;
      return ok(null);
    },
    describe: (s, op) => hideText(s, op.message, true),
    issues: (s, op) => [mustMessage(s, op.message).issue],
  },
  unhide_message: {
    apply: (run, op) => {
      const m = findMessage(run.s, op.message);
      if (!m.ok) return m;
      if (!m.value.hidden) return fail(`${m.value.id} は隠れていません`);
      m.value.hidden = false;
      m.value.reason = null;
      return ok(null);
    },
    describe: (s, op) => hideText(s, op.message, false),
    issues: (s, op) => [mustMessage(s, op.message).issue],
  },
};
