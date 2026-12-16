// op が書いた参照の引き方：既存の ID と、同じ op の列の `@ref`（人・論点・スレッド・メッセージ・決定・資料で 1 つの名前空間）。
// 人の参照（personRef）は、P-…・@ref・名前か別名（名簿との照らし合わせは people.ts）。
import {
  type DecisionId,
  ID_KINDS,
  type IdKind,
  type IssueId,
  idPattern,
  type MaterialId,
  type MessageId,
  type PersonId,
  type ThreadId,
} from '../ids';
import type { Decision, Issue, Material, Message, Person, State, Thread } from '../model';
import { personByName } from '../people';
import { fail, invariant, ok, type Result } from '../result';
import { type MessageGone, whyGone } from '../trash';

const NO_REFS: ReadonlyMap<string, string> = new Map();
const REF = /^@[\w-]+$/u;

/** `@ref` を、この op の列で採番した ID にする（既存の ID はそのまま）。種類の違う ID はエラー */
function realId(id: string, refs: ReadonlyMap<string, string>, kind: IdKind): Result<string, string> {
  const what = ID_KINDS[kind].label;
  if (id.startsWith('@')) {
    const real = refs.get(id.slice(1));
    if (real === undefined) return fail(`${id} は、この op の列のどこにも ref がありません`);
    return idPattern(kind).test(real) ? ok(real) : fail(`${id} は${what}ではありません（${real}）`);
  }
  return idPattern(kind).test(id) ? ok(id) : fail(`${id} は${what}の ID ではありません`);
}

/** `ref` を、この op の列の中で使えるようにする */
export function defineRef(refs: Map<string, string>, ref: string | undefined, id: string): Result<null, string> {
  if (ref === undefined) return ok(null);
  if (refs.has(ref)) return fail(`ref「${ref}」が、この op の列で 2 度使われています`);
  refs.set(ref, id);
  return ok(null);
}

// 削除したもの（ゴミ箱）は、新しい op から指せない（戻す op だけ。findDeleted）。
// 削除したスレッドの中・削除した論点のスレッドの外のメッセージも、一緒に削除されたものとして扱う。

const deletedText = (what: string, op: string): string => `${what}は削除されています（戻すなら ${op}）`;

/** 論点を引く。まとめて閉じた論点・削除した論点はエラー（まとめた先・戻し方を案内する） */
export function findIssue(s: State, id: string, refs: ReadonlyMap<string, string> = NO_REFS): Result<Issue, string> {
  const real = realId(id, refs, 'issue');
  if (!real.ok) return real;
  const issue = s.issues[real.value];
  if (!issue) return fail(`論点 ${real.value} がありません`);
  if (issue.status === 'closed')
    return fail(`論点 ${issue.id} は${issue.mergedInto ? ` ${issue.mergedInto} にまとめられて` : ''}閉じています`);
  if (issue.deleted) return fail(deletedText(`論点 ${issue.id} `, 'restore_issue'));
  return ok(issue);
}

export function findThread(s: State, id: string, refs: ReadonlyMap<string, string> = NO_REFS): Result<Thread, string> {
  const real = realId(id, refs, 'thread');
  if (!real.ok) return real;
  const thread = s.threads[real.value];
  if (!thread) return fail(`スレッド ${real.value} がありません`);
  return thread.deleted ? fail(deletedText(`スレッド ${thread.id} `, 'restore_thread')) : ok(thread);
}

/** メッセージが見えない理由の、何が削除されたかと、その戻し方 */
function restoreOf(m: Message, gone: MessageGone): { readonly what: string; readonly op: string } {
  switch (gone.by) {
    case 'thread':
      return { what: `${m.id} のスレッド ${gone.thread} ごと`, op: `restore_thread ${gone.thread}` };
    case 'issue':
      return { what: `${m.id} の論点 ${gone.issue} ごと`, op: `restore_issue ${gone.issue}` };
    case 'message':
      return { what: `メッセージ ${m.id} `, op: 'restore_message' };
  }
}

export function findMessage(
  s: State,
  id: string,
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<Message, string> {
  const real = realId(id, refs, 'message');
  if (!real.ok) return real;
  const message = s.messages[real.value];
  if (!message) return fail(`メッセージ ${real.value} がありません`);
  const gone = whyGone(s, message);
  if (gone === null) return ok(message);
  const restore = restoreOf(message, gone);
  return fail(deletedText(restore.what, restore.op));
}

/** 決定を引く。削除した論点の決定はエラー（論点と一緒にゴミ箱） */
export function findDecision(
  s: State,
  id: string,
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<Decision, string> {
  const real = realId(id, refs, 'decision');
  if (!real.ok) return real;
  const decision = s.decisions[real.value];
  if (!decision) return fail(`決定 ${real.value} がありません`);
  if (s.issues[decision.issue]?.deleted)
    return fail(deletedText(`${decision.id} の論点 ${decision.issue} ごと`, `restore_issue ${decision.issue}`));
  return ok(decision);
}

export function findMaterial(
  s: State,
  id: string,
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<Material, string> {
  const real = realId(id, refs, 'material');
  if (!real.ok) return real;
  const material = s.materials[real.value];
  if (!material) return fail(`資料 ${real.value} がありません`);
  return material.deleted ? fail(deletedText(`資料 ${material.id} `, 'restore_material')) : ok(material);
}

/** 戻す op の対象：在る・削除した記録（戻せるのは削除したものだけ） */
export function findDeleted<K extends 'issue' | 'thread' | 'message' | 'material'>(
  s: State,
  kind: K,
  id: string,
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<TrashRecord[K], string> {
  const real = realId(id, refs, kind);
  if (!real.ok) return real;
  const what = ID_KINDS[kind].label;
  const record = (s[TRASH_TABLES[kind]] as Readonly<Record<string, TrashRecord[K]>>)[real.value];
  if (!record) return fail(`${what} ${real.value} がありません`);
  if (record.deleted === null) return fail(`${what} ${record.id} は削除されていません`);
  if (kind === 'message') {
    // 入れたもの（スレッド・論点）ごと削除されたなら、先にそれを戻す
    const message = record as Message;
    const gone = whyGone(s, message);
    if (gone !== null && gone.by !== 'message') {
      const restore = restoreOf(message, gone);
      return fail(`${restore.what}削除されています（先に ${restore.op} で戻す）`);
    }
  }
  return ok(record);
}

interface TrashRecord {
  readonly issue: Issue;
  readonly thread: Thread;
  readonly message: Message;
  readonly material: Material;
}

const TRASH_TABLES = { issue: 'issues', thread: 'threads', message: 'messages', material: 'materials' } as const;

export function findPerson(s: State, id: string): Result<Person, string> {
  const person = s.people[id];
  return person ? ok(person) : fail(`人 ${id} が名簿にありません`);
}

/**
 * 人の参照を引く：P-… は名簿の ID、`@ref` は同じ列で足した人、ほかは名前か別名。
 * 当たらなければ null（取り込みの発言者は名前のまま残すため。ほかの op は personOf でエラーにする）
 */
export function lookupPerson(
  s: State,
  ref: string,
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<Person | null, string> {
  if (idPattern('person').test(ref)) return findPerson(s, ref);
  // `@yamada` のような表示名もあるので、列の ref に無ければ名前として引く
  if (REF.test(ref) && refs.has(ref.slice(1))) {
    const real = realId(ref, refs, 'person');
    return real.ok ? findPerson(s, real.value) : real;
  }
  return personByName(s, ref);
}

/** 人の参照を引く。名簿に無い名前はエラー */
export function personOf(s: State, ref: string, refs: ReadonlyMap<string, string> = NO_REFS): Result<Person, string> {
  const r = lookupPerson(s, ref, refs);
  if (!r.ok) return r;
  return r.value ? ok(r.value) : fail(`「${ref}」は名簿にいません（先に add_person で足す）`);
}

/** 人の参照の列を ID の列にする（重ねない）。名簿に無い名前はエラー */
export function peopleOf(
  s: State,
  list: readonly string[],
  refs: ReadonlyMap<string, string> = NO_REFS,
): Result<PersonId[], string> {
  const out: PersonId[] = [];
  const errors: string[] = [];
  for (const ref of list) {
    const r = personOf(s, ref, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (!out.includes(r.value.id)) out.push(r.value.id);
  }
  return errors.length ? fail(...errors) : ok(out);
}

// ---------- あるはずの参照（どれも消さない＝設計原則 D。無いのは契約違反で、止める） ----------

export function mustIssue(s: State, id: IssueId | string): Issue {
  const issue = s.issues[id];
  invariant(issue, `論点 ${id} がありません（状態の参照が壊れています）`);
  return issue;
}

export function mustThread(s: State, id: ThreadId | string): Thread {
  const thread = s.threads[id];
  invariant(thread, `スレッド ${id} がありません（状態の参照が壊れています）`);
  return thread;
}

export function mustMessage(s: State, id: MessageId | string): Message {
  const message = s.messages[id];
  invariant(message, `メッセージ ${id} がありません（状態の参照が壊れています）`);
  return message;
}

export function mustDecision(s: State, id: DecisionId | string): Decision {
  const decision = s.decisions[id];
  invariant(decision, `決定 ${id} がありません（状態の参照が壊れています）`);
  return decision;
}

export function mustMaterial(s: State, id: MaterialId | string): Material {
  const material = s.materials[id];
  invariant(material, `資料 ${id} がありません（状態の参照が壊れています）`);
  return material;
}

export function mustPerson(s: State, id: PersonId | string): Person {
  const person = s.people[id];
  invariant(person, `人 ${id} がありません（状態の参照が壊れています）`);
  return person;
}
