// 資料（A-001。AI が Markdown にした写し）の op：足す・直す・取り下げる・読んだ（AI）、本文を直す・隠す・戻す（人）。
// 本文は状態に入れず、run.writes に積む（store が排他の中で、検査がすべて通ったあとに `.ronten/materials/<ID>.md` に書く）。
// 資料は考えの材料・参考で、決定の根拠にはしない（根拠は発言と、元の資料の照合だけ）。
import { type IssueId, type MaterialId, materialId } from '../ids';
import type { Issue, Material, State } from '../model';
import { fail, ok, type Result } from '../result';
import { issueText, materialText, quotedPlain } from './changes';
import type { AiApplyContext } from './context';
import { defineRef, findIssue, findMaterial, mustMaterial } from './refs';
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
function issuesOf(s: State, list: readonly string[], refs: ReadonlyMap<string, string>): Result<IssueId[], string> {
  const out: IssueId[] = [];
  const errors: string[] = [];
  for (const id of list) {
    const r = findIssue(s, id, refs);
    if (!r.ok) errors.push(...r.errors);
    else if (!out.includes(r.value.id)) out.push(r.value.id);
  }
  return errors.length ? fail(...errors) : ok(out);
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

/** 隠す・戻す（人の op） */
function setHidden(s: State, id: string, hidden: boolean): Result<null, string> {
  const m = findMaterial(s, id);
  if (!m.ok) return m;
  if (m.value.hidden === hidden) return fail(`${m.value.id} は${hidden ? '、もう隠れています' : '隠れていません'}`);
  m.value.hidden = hidden;
  if (!hidden) m.value.reason = null;
  return ok(null);
}

export const materialAiSteps: Pick<
  AiSteps,
  'add_material' | 'update_material' | 'withdraw_material' | 'read_material'
> = {
  add_material(run, op): Step {
    const { s, ctx } = run;
    const issues = issuesOf(s, op.issues, run.refs);
    const from = fromOf(ctx, op.from);
    if (!issues.ok || !from.ok) return fail(...errorsOf(issues, from));
    s.seq.material += 1;
    const m: Material = {
      id: materialId(s.seq.material),
      title: op.title,
      issues: issues.value,
      from: from.value,
      by: 'ai',
      hash: ctx.hash(op.text),
      aiRead: ctx.now,
      hidden: false,
      reason: null,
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
    if (op.title === undefined && op.issues === undefined && op.from === undefined && op.text === undefined)
      return fail(`${m.id} の直すもの（title・issues・from・text）がありません`);
    const issues = op.issues === undefined ? ok(undefined) : issuesOf(s, op.issues, run.refs);
    const from = op.from === undefined ? ok(undefined) : fromOf(ctx, op.from);
    if (!issues.ok || !from.ok) return fail(...errorsOf(issues, from));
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
  withdraw_material(run, op): Step {
    const found = findMaterial(run.s, op.material);
    if (!found.ok) return found;
    const m = found.value;
    if (m.hidden) return fail(`${m.id} は、もう隠れています`);
    m.hidden = true;
    m.reason = op.reason;
    return ok([`${materialText(run.s, m.id)}を取り下げた（理由：${op.reason}）`]);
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
      const body = ctx.materialBody(m.id);
      if (body === null) {
        errors.push(`${m.id} の本文のファイル（.ronten/materials/${m.id}.md）がありません`);
        continue;
      }
      m.hash = body.hash;
      m.aiRead = ctx.now;
      read.push(m.id);
    }
    if (errors.length) return fail(...errors);
    return ok([`${read.map((id) => materialText(s, id)).join('・')}を読んだ`]);
  },
};

export const materialHumanSteps: Pick<HumanSteps, 'edit_material' | 'hide_material' | 'unhide_material'> = {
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
  hide_material: {
    apply: (run, op) => setHidden(run.s, op.material, true),
    describe: (s, op) => `${materialText(s, op.material)}を隠した`,
    issues: (s, op) => mustMaterial(s, op.material).issues,
  },
  unhide_material: {
    apply: (run, op) => setHidden(run.s, op.material, false),
    describe: (s, op) => `${materialText(s, op.material)}を戻した`,
    issues: (s, op) => mustMaterial(s, op.material).issues,
  },
};
