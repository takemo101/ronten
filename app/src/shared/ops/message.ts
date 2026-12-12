// メッセージの op：AI の注記・送る文の下書き・AI の文を直す（AI）、AI に聞く・メモを残す・発言を足す・人の発言とメモを直す（人）。
// 削除と戻すは trash.ts。
// スレッドの中のメッセージの論点は、スレッドの論点にそろえる（スレッドを移すと一緒に移る）。

import { normalizeForMatch } from '../evidence';
import { type IssueId, type MessageId, messageId, type ThreadId } from '../ids';
import type { Message, State } from '../model';
import { meOf } from '../people';
import { fail, ok, type Result } from '../result';
import { issueText, materialText, messageText, personText, quoted, quotedPlain, threadText } from './changes';
import {
  defineRef,
  findIssue,
  findMaterial,
  findMessage,
  findPerson,
  findThread,
  mustMessage,
  mustThread,
} from './refs';
import type { AiSteps, HumanSteps, Step } from './run';

type NewMessage = Pick<Message, 'thread' | 'issue' | 'kind' | 'by' | 'text' | 'author'> &
  Partial<Pick<Message, 'replyTo' | 'at' | 'material' | 'about' | 'draft'>>;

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
    about: null,
    draft: null,
    material: null,
    deleted: null,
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

/**
 * 送った下書き → 送った発言（人が下書きを「送った」にして足した、削除していない発言の draft）。
 * 送った下書きは、並びによらず送ったとみなし（view）、AI は取り下げない（人が送ったものは人のもの）
 */
export function sentDrafts(messages: Iterable<Message>): Map<MessageId, MessageId> {
  const sent = new Map<MessageId, MessageId>();
  for (const m of messages) if (m.kind === 'said' && m.deleted === null && m.draft !== null) sent.set(m.draft, m.id);
  return sent;
}

/** 問いの対象の発言：在る・削除していない・スレッドの発言（said）。thread を書くなら、その発言のスレッドと同じ */
function aboutOf(s: State, id: string, thread: string | null): Result<Message, string> {
  const m = findMessage(s, id);
  if (!m.ok) return m;
  const msg = m.value;
  if (msg.kind !== 'said' || msg.thread === null)
    return fail(`${msg.id} はスレッドの発言ではありません（AI に聞けるのは、スレッドの発言について）`);
  if (thread !== null && thread !== msg.thread) return fail(`${msg.id} は ${thread} ではなく ${msg.thread} の発言です`);
  return ok(msg);
}

/** 「送った」にする下書き：在る・同じスレッドの、削除していない・まだ送っていない下書き */
function draftOf(s: State, id: string, thread: ThreadId): Result<Message, string> {
  const m = findMessage(s, id);
  if (!m.ok) return m;
  const msg = m.value;
  if (msg.kind !== 'draft') return fail(`${msg.id} は送る文の下書きではありません`);
  if (msg.thread !== thread)
    return fail(`${msg.id} は ${thread} ではなく ${msg.thread ?? 'スレッドの外'} の下書きです`);
  const sent = sentDrafts(Object.values(s.messages)).get(msg.id);
  if (sent !== undefined) return fail(`${msg.id} の下書きは、もう送っています（${sent}）`);
  return ok(msg);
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

/**
 * 文を直せるか：直すと根拠の引用（決定の quote）が文に無くなるなら、直さない（根拠の無い文を作らない）。
 * 却下・取り下げた決定の引用は見ない
 */
function quotesKept(s: State, m: Message, text: string): Result<null, string> {
  const hay = normalizeForMatch(text);
  const lost = Object.values(s.decisions).filter(
    (d) =>
      d.message === m.id &&
      d.quote !== null &&
      (d.status === 'proposed' || d.status === 'active') &&
      !hay.includes(normalizeForMatch(d.quote)),
  );
  return lost.length
    ? fail(`${m.id} は決定 ${lost.map((d) => d.id).join('・')} の根拠です。直す文にも引用の文を残してください`)
    : ok(null);
}

/** 文を直す（スレッドの更新時刻も進める） */
function editText(s: State, m: Message, text: string, now: string): void {
  m.text = text;
  if (m.thread !== null) mustThread(s, m.thread).updated = now;
}

export const messageAiSteps: Pick<AiSteps, 'note' | 'draft' | 'edit_message'> = {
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
  edit_message(run, op): Step {
    const m = findMessage(run.s, op.message, run.refs);
    if (!m.ok) return m;
    const msg = m.value;
    if (msg.author !== 'ai' || (msg.kind !== 'note' && msg.kind !== 'draft'))
      return fail(`${msg.id} は AI が書いた注記・下書きではありません（AI が直せるのは、AI の注記・下書きだけ）`);
    const sent = msg.kind === 'draft' ? sentDrafts(Object.values(run.s.messages)).get(msg.id) : undefined;
    if (sent !== undefined)
      return fail(`${msg.id} の下書きは、人が送りました（${sent} の発言にした）。人が送ったものは直しません`);
    editText(run.s, msg, op.text, run.ctx.now);
    return ok([`${placeText(run.s, msg)}の${msg.kind === 'draft' ? '下書き' : '注記'}を直した${quotedPlain(op.text)}`]);
  },
};

export const messageHumanSteps: Pick<HumanSteps, 'ask_ai' | 'memo' | 'say' | 'edit_message'> = {
  ask_ai: {
    apply: (run, op) => {
      if (op.message !== null && op.material !== null)
        return fail('発言についての問いと資料についての問いは、一緒にできません（message か material のどちらか）');
      // 発言について聞くなら、場所はその発言のスレッド
      const about = op.message === null ? ok(null) : aboutOf(run.s, op.message, op.thread);
      if (!about.ok) return about;
      const place = placeOf(run.s, about.value?.thread ?? op.thread, op.issue);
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
          about: about.value?.id ?? null,
          material: material.value?.id ?? null,
        },
        run.ctx.now,
      );
      return ok(null);
    },
    describe: (s, op) => {
      if (op.material !== null) return `${materialText(s, op.material)}について AI に聞いた${quoted(op.text)}`;
      if (op.message !== null) {
        const about = mustMessage(s, op.message);
        return `${about.thread === null ? '' : `${threadText(s, about.thread)}の `}${messageText(s, about)}について AI に聞いた${quoted(op.text)}`;
      }
      const place = placeOf(s, op.thread, op.issue);
      return `${place.ok ? placeText(s, place.value) : '案件の全体'}について AI に聞いた${quoted(op.text)}`;
    },
    issues: (s, op) => [
      op.message !== null
        ? (s.messages[op.message]?.issue ?? null)
        : op.thread === null
          ? op.issue
          : (s.threads[op.thread]?.issue ?? null),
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
      if (op.draft !== null) {
        // 下書きを「送った」にする：送ったのは自分の側（あなた・社内）の人
        const draft = draftOf(run.s, op.draft, thread.value.id);
        if (!draft.ok) return draft;
        if (person.value.side !== 'me' && person.value.side !== 'us')
          return fail(
            `${person.value.id}「${person.value.name}」は自分の側の人ではありません（下書きを送るのは、あなたか社内の人）`,
          );
      }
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
          draft: op.draft,
        },
        run.ctx.now,
      );
      return ok(null);
    },
    describe: (s, op) => {
      if (op.draft === null)
        return `${threadText(s, op.thread)}に ${personText(s, op.by)}の発言${quoted(op.text)}を足した`;
      const draft = mustMessage(s, op.draft);
      // 直して送ったなら、送った文も引く
      const sent = op.text === draft.text ? '' : quoted(op.text);
      return `${threadText(s, op.thread)}で、下書き${quotedPlain(draft.text)}を送った（${personText(s, op.by)}の発言${sent}にした）`;
    },
    issues: (s, op) => [s.threads[op.thread]?.issue ?? null],
  },
  edit_message: {
    apply: (run, op) => {
      const m = findMessage(run.s, op.message);
      if (!m.ok) return m;
      const msg = m.value;
      if (msg.author !== 'human' || (msg.kind !== 'said' && msg.kind !== 'memo'))
        return fail(
          `${msg.id} は人が入れた発言・メモではありません（直せるのは画面で足した発言とメモだけ。取り込んだ発言・AI の文・問いは直さない）`,
        );
      if (op.at !== undefined && msg.kind !== 'said') return fail(`${msg.id} はメモです（日時を直せるのは発言だけ）`);
      if (op.text === msg.text && (op.at === undefined || op.at === msg.at))
        return fail(`${msg.id} は、もうその文です`);
      const kept = quotesKept(run.s, msg, op.text);
      if (!kept.ok) return kept;
      editText(run.s, msg, op.text, run.ctx.now);
      if (op.at !== undefined) msg.at = op.at;
      return ok(null);
    },
    describe: (s, op) => {
      const m = mustMessage(s, op.message);
      const who = m.kind === 'memo' ? 'メモ' : m.by === null ? '発言' : ` ${personText(s, m.by)}の発言`;
      return `${placeText(s, m)}の${who}を直した${quoted(op.text)}`;
    },
    issues: (s, op) => [mustMessage(s, op.message).issue],
  },
};
