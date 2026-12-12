// 資料（A-001。AI が Markdown にした写し・人が書いた資料）の op：足す・直す・読んだ（AI）、書く・題と論点を直す・本文を直す・
// 添付する（人）。削除と戻すは trash.ts。
// 本文は状態に入れず、run.writes に積む（store が排他の中で、検査がすべて通ったあとに `.ronten/materials/<ID>.md` に書く）。
// 資料は考えの材料・参考で、決定の根拠にはしない（根拠は発言と、元の資料の照合だけ）。
import { type IssueId, type MaterialId, type MessageId, materialId } from '../ids';
import type { Issue, Material, State } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText, materialText, quotedPlain } from './changes';
import type { AiApplyContext } from './context';
import {
  defineRef,
  findDecision,
  findIssue,
  findMaterial,
  findMessage,
  mustMaterial,
  mustMessage,
  mustThread,
} from './refs';
import type { AiSteps, HumanSteps, Step } from './run';

/** ronten の置き場（元の資料にしない） */
const RONTEN_DIR = '.ronten';

/** 元の資料のパスの形の誤り：root からの相対で `/` 区切り。`.`・`..`・空の区切り・`\`・`.ronten/` の中は不可 */
function fromPathError(p: string): string | null {
  if (p.includes('\\') || p.startsWith('/') || /^[A-Za-z]:/u.test(p))
    return `元の資料のパス ${p} は、root からの相対パス（/ 区切り）で書いてください`;
  const parts = p.split('/');
  if (parts.some((x) => x === '' || x === '.' || x === '..'))
    return `元の資料のパス ${p} に空・.・.. の区切りがあります（root の中の相対パスで書いてください）`;
  if (parts[0] === RONTEN_DIR)
    return `元の資料のパス ${p} は ${RONTEN_DIR}/ の中です（ronten の置き場は元の資料にしません）`;
  return null;
}

/** 元の資料：path は root の中の在るファイル */
function fromOf(ctx: AiApplyContext, from: { path?: string; note?: string }): Result<Material['from'], string> {
  if (from.path !== undefined) {
    const e = fromPathError(from.path);
    if (e !== null) return fail(e);
    if (!ctx.isFile(from.path))
      return fail(`元の資料 ${from.path} がありません（root の中の在るファイルを書いてください）`);
  }
  return ok({ path: from.path ?? null, note: from.note ?? null });
}

/** 関わる論点（開いている論点。`@ref` も。重ねない） */
function issuesOf(s: State, list: readonly string[], refs?: ReadonlyMap<string, string>): Result<IssueId[], string> {
  const out: IssueId[] = [];
  const errors: string[] = [];
  for (const id of list) {
    const r = findIssue(s, id, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (!out.includes(r.value.id)) out.push(r.value.id);
  }
  return errors.length ? fail(...errors) : ok(out);
}

/** もとにしたもの（在る発言・決定・資料。`@ref` も。自分自身の資料は不可。重ねない） */
function basisOf(
  s: State,
  basis: { messages: readonly string[]; decisions: readonly string[]; materials: readonly string[] },
  refs: ReadonlyMap<string, string>,
  self: MaterialId,
): Result<Material['basis'], string> {
  const out: Material['basis'] = { messages: [], decisions: [], materials: [] };
  const errors: string[] = [];
  for (const id of basis.messages) {
    const r = findMessage(s, id, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (!out.messages.includes(r.value.id)) out.messages.push(r.value.id);
  }
  for (const id of basis.decisions) {
    const r = findDecision(s, id, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (!out.decisions.includes(r.value.id)) out.decisions.push(r.value.id);
  }
  for (const id of basis.materials) {
    const r = findMaterial(s, id, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (r.value.id === self) errors.push(`もとにしたものに、その資料自身（${self}）は書けません`);
    else if (!out.materials.includes(r.value.id)) out.materials.push(r.value.id);
  }
  return errors.length ? fail(...errors) : ok(out);
}

const basisSize = (b: Material['basis']): number => b.messages.length + b.decisions.length + b.materials.length;

/** 添付できるメッセージ（在る発言 said だけ） */
function attachable(s: State, id: string, refs?: ReadonlyMap<string, string>): Result<MessageId, string> {
  const r = findMessage(s, id, refs);
  if (!r.ok) return r;
  if (r.value.kind !== 'said')
    return fail(
      `${r.value.id} は発言ではありません（資料は発言にだけ添付できます。AI の文・問い・メモには付けません）`,
    );
  return ok(r.value.id);
}

function attachOf(s: State, list: readonly string[], refs: ReadonlyMap<string, string>): Result<MessageId[], string> {
  const out: MessageId[] = [];
  const errors: string[] = [];
  for (const id of list) {
    const r = attachable(s, id, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (!out.includes(r.value)) out.push(r.value);
  }
  return errors.length ? fail(...errors) : ok(out);
}

/** メッセージの論点（スレッドの論点か、メッセージの論点） */
function messageIssue(s: State, id: string): IssueId | null {
  const m = mustMessage(s, id);
  return m.thread !== null ? mustThread(s, m.thread).issue : m.issue;
}

const errorsOf = (...rs: readonly Result<unknown, string>[]): string[] => rs.flatMap((r) => (r.ok ? [] : r.errors));

/** 変更の文に添える論点（`（論点 I-001「…」・I-002「…」）`） */
const issuesSuffix = (s: State, ids: readonly string[]): string =>
  ids.length ? `（論点 ${ids.map((id) => issueText(s, id)).join('・')}）` : '';

/** 論点をまとめたとき：from を関わる論点に持つ資料を into に移す（重ねない）。front matter を書き直す資料を返す */
export function moveMaterials(s: State, from: Issue, into: Issue): MaterialId[] {
  const moved: MaterialId[] = [];
  for (const m of Object.values(s.materials)) {
    if (!m.issues.includes(from.id)) continue;
    m.issues = m.issues.includes(into.id)
      ? m.issues.filter((id) => id !== from.id)
      : m.issues.map((id) => (id === from.id ? into.id : id));
    moved.push(m.id);
  }
  return moved;
}

export const materialAiSteps: Pick<AiSteps, 'add_material' | 'update_material' | 'read_material'> = {
  add_material(run, op): Step {
    const { s, ctx } = run;
    const issues = issuesOf(s, op.issues, run.refs);
    const from = fromOf(ctx, op.from);
    const id = materialId(s.seq.material + 1);
    const basis = basisOf(s, op.basis ?? { messages: [], decisions: [], materials: [] }, run.refs, id);
    const attached = attachOf(s, op.attach, run.refs);
    if (!issues.ok || !from.ok || !basis.ok || !attached.ok) return fail(...errorsOf(issues, from, basis, attached));
    if (op.kind === 'summary' && basisSize(basis.value) === 0)
      return fail(
        'AI がまとめた資料（kind: summary）には、もとにしたもの（basis の発言・決定・資料）が 1 つ以上要ります',
      );
    s.seq.material += 1;
    const m: Material = {
      id,
      title: op.title,
      kind: op.kind,
      issues: issues.value,
      from: from.value,
      basis: basis.value,
      attached: attached.value,
      by: 'ai',
      hash: ctx.hash(op.text),
      aiRead: ctx.now,
      deleted: null,
      created: ctx.now,
      updated: ctx.now,
    };
    s.materials[m.id] = m;
    run.writes.set(m.id, op.text);
    const ref = defineRef(run.refs, op.ref, m.id);
    return ref.ok ? ok([`${materialText(s, m.id)}を足した${issuesSuffix(s, m.issues)}`]) : ref;
  },
  update_material(run, op): Step {
    const { s, ctx } = run;
    const found = findMaterial(s, op.material, run.refs);
    if (!found.ok) return found;
    const m = found.value;
    if (
      op.title === undefined &&
      op.issues === undefined &&
      op.from === undefined &&
      op.basis === undefined &&
      op.attach === undefined &&
      op.text === undefined
    )
      return fail(`${m.id} の直すもの（title・issues・from・basis・attach・text）がありません`);
    const issues = op.issues === undefined ? ok(undefined) : issuesOf(s, op.issues, run.refs);
    const from = op.from === undefined ? ok(undefined) : fromOf(ctx, op.from);
    const basis = op.basis === undefined ? ok(undefined) : basisOf(s, op.basis, run.refs, m.id);
    const attached = op.attach === undefined ? ok(undefined) : attachOf(s, op.attach, run.refs);
    if (!issues.ok || !from.ok || !basis.ok || !attached.ok) return fail(...errorsOf(issues, from, basis, attached));
    if (m.kind === 'summary' && basis.value !== undefined && basisSize(basis.value) === 0)
      return fail(`${m.id} は AI がまとめた資料です。もとにしたもの（basis）を空にはできません`);
    // 本文を読んだあとの直し（題・論点・元だけ）は、読んだままにする
    const upToDate = m.aiRead !== null && m.aiRead >= m.updated;
    const parts: string[] = [];
    if (op.title !== undefined) {
      m.title = op.title;
      parts.push('題');
    }
    if (issues.value !== undefined) {
      m.issues = issues.value;
      parts.push('論点');
    }
    if (from.value !== undefined) {
      m.from = from.value;
      parts.push('元');
    }
    if (basis.value !== undefined) {
      m.basis = basis.value;
      parts.push('もとにしたもの');
    }
    if (attached.value !== undefined) {
      m.attached = attached.value;
      parts.push('添付');
    }
    m.updated = ctx.now;
    if (op.text !== undefined) {
      m.by = 'ai';
      m.hash = ctx.hash(op.text);
      m.aiRead = ctx.now;
      run.writes.set(m.id, op.text);
      parts.push('本文');
    } else {
      if (upToDate) m.aiRead = ctx.now;
      if (!run.writes.has(m.id)) run.writes.set(m.id, null);
    }
    return ok([`${materialText(s, m.id)}を直した（${parts.join('・')}）`]);
  },
  read_material(run, op): Step {
    const { s, ctx } = run;
    const read: MaterialId[] = [];
    const errors: string[] = [];
    for (const id of op.materials) {
      const found = findMaterial(s, id);
      if (!found.ok) {
        errors.push(...found.errors);
        continue;
      }
      const m = found.value;
      if (read.includes(m.id)) continue;
      // 同じ列で本文を書く予定なら、その本文を読んだことにする（ファイルはまだ古い本文）
      const pending = run.writes.get(m.id);
      if (typeof pending === 'string') m.hash = ctx.hash(pending);
      else {
        const body = ctx.materialBody(m.id);
        if (body === null) {
          errors.push(`${m.id} の本文のファイル（.ronten/materials/${m.id}.md）がありません`);
          continue;
        }
        m.hash = body.hash;
      }
      m.aiRead = ctx.now;
      read.push(m.id);
    }
    if (errors.length) return fail(...errors);
    return ok([`${read.map((id) => materialText(s, id)).join('・')}を読んだ`]);
  },
};

/** 資料と添付先の論点（重ねない） */
const attachIssues = (s: State, material: string, message: string): IssueId[] => {
  const ids = [...mustMaterial(s, material).issues];
  const issue = messageIssue(s, message);
  if (issue !== null && !ids.includes(issue)) ids.push(issue);
  return ids;
};

const messageHead = (s: State, id: string): string => quotedPlain(mustMessage(s, id).text, 20);

export const materialHumanSteps: Pick<
  HumanSteps,
  'add_material' | 'update_material' | 'edit_material' | 'attach_material' | 'detach_material'
> = {
  add_material: {
    apply: (run, op) => {
      const { s, ctx } = run;
      const issues = issuesOf(s, op.issues);
      if (!issues.ok) return issues;
      s.seq.material += 1;
      const m: Material = {
        id: materialId(s.seq.material),
        title: op.title,
        kind: 'written',
        issues: issues.value,
        from: { path: null, note: null },
        basis: { messages: [], decisions: [], materials: [] },
        attached: [],
        by: 'human',
        hash: ctx.hash(op.text),
        // 人が書いた本文は、AI がまだ読んでいない（digest の「人が直した資料」に出る）
        aiRead: null,
        deleted: null,
        created: ctx.now,
        updated: ctx.now,
      };
      s.materials[m.id] = m;
      run.writes.set(m.id, op.text);
      return ok(null);
    },
    // 変更の文は適用した直後に作る（足した資料は、いちばん新しい ID）
    describe: (s, op) => {
      const id = materialId(s.seq.material);
      return `${materialText(s, id)}を書いた${issuesSuffix(s, op.issues)}`;
    },
    issues: (_s, op) => op.issues,
  },
  update_material: {
    apply: (run, op) => {
      const found = findMaterial(run.s, op.material);
      if (!found.ok) return found;
      const m = found.value;
      if (op.title === undefined && op.issues === undefined)
        return fail(`${m.id} の直すもの（title・issues）がありません`);
      const issues = op.issues === undefined ? ok(undefined) : issuesOf(run.s, op.issues);
      if (!issues.ok) return issues;
      // 題・論点の直しは本文を変えない（AI が本文を読んだかは、そのまま）
      const upToDate = m.aiRead !== null && m.aiRead >= m.updated;
      m.title = op.title ?? m.title;
      m.issues = issues.value ?? m.issues;
      m.updated = run.ctx.now;
      if (upToDate) m.aiRead = run.ctx.now;
      run.writes.set(m.id, null);
      return ok(null);
    },
    describe: (s, op) =>
      `${materialText(s, op.material)}の${[...(op.title === undefined ? [] : ['題']), ...(op.issues === undefined ? [] : ['論点'])].join('・')}を直した`,
    issues: (s, op) => [...new Set([...(op.issues ?? []), ...mustMaterial(s, op.material).issues])],
  },
  attach_material: {
    apply: (run, op) => {
      const found = findMaterial(run.s, op.material);
      if (!found.ok) return found;
      const m = found.value;
      const msg = attachable(run.s, op.message);
      if (!msg.ok) return msg;
      if (m.attached.includes(msg.value)) return fail(`${m.id} は、もう ${msg.value} に添付されています`);
      m.attached.push(msg.value);
      run.writes.set(m.id, null);
      return ok(null);
    },
    describe: (s, op) => `${materialText(s, op.material)}を発言${messageHead(s, op.message)}に添付した`,
    issues: (s, op) => attachIssues(s, op.material, op.message),
  },
  detach_material: {
    apply: (run, op) => {
      const found = findMaterial(run.s, op.material);
      if (!found.ok) return found;
      const m = found.value;
      if (!m.attached.includes(op.message)) return fail(`${m.id} は ${op.message} に添付されていません`);
      m.attached = m.attached.filter((id) => id !== op.message);
      run.writes.set(m.id, null);
      return ok(null);
    },
    describe: (s, op) => `${materialText(s, op.material)}を発言${messageHead(s, op.message)}から外した`,
    issues: (s, op) => attachIssues(s, op.material, op.message),
  },
  edit_material: {
    apply: (run, op) => {
      const found = findMaterial(run.s, op.material);
      if (!found.ok) return found;
      const m = found.value;
      m.by = 'human';
      m.hash = run.ctx.hash(op.text);
      m.updated = run.ctx.now;
      run.writes.set(m.id, op.text);
      return ok(null);
    },
    describe: (s, op) => `${materialText(s, op.material)}の本文を直した${quotedPlain(op.text)}`,
    issues: (s, op) => mustMaterial(s, op.material).issues,
  },
};
