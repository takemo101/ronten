// 点検（機械で分かるもの）：古いかもしれないまとめた資料・元の資料が変わった写し・論点の無い資料・根拠の発言が削除された有効な決定。
// 状態と view の決定・資料から導く。保存しない（直せば消える）。digest の AI の番に既に出るもの（未分類のスレッド・結論の見直し・
// 人が直した資料）は重ねない。意味の点検（食い違い・関連の抜け）は AI が論点の note（頭に「点検：」）で残す（references/lint.md）。
import { byId, ID_IN_TEXT } from './ids';
import type { LintKind, State, ViewDecision, ViewLint, ViewMaterial } from './model';
import { messageGone } from './trash';

/** AI の点検の note の頭。この note で ID を挙げた論点の無い資料・根拠の削除された決定は、確かめたとして出さない */
export const LINT_NOTE_HEAD = '点検：';

/** 有効でなくなった決定の言い方（もとにした決定の理由に使う） */
const GONE: Readonly<Partial<Record<ViewDecision['state'], string>>> = {
  rejected: '却下された',
  retired: '取り消された',
  withdrawn: '取り下げられた',
};

/** AI の点検の note（削除していない・頭が「点検：」）が挙げた ID */
function acknowledged(state: State): Set<string> {
  const ids = new Set<string>();
  for (const m of Object.values(state.messages)) {
    if (m.kind !== 'note' || !m.text.trimStart().startsWith(LINT_NOTE_HEAD) || messageGone(state, m)) continue;
    for (const hit of m.text.matchAll(ID_IN_TEXT)) ids.add(hit[1] ?? hit[0]);
  }
  return ids;
}

/** まとめた資料が古いかもしれない理由（もとにした決定・発言・資料と、関わる論点のあとから確定した決定） */
function staleReasons(
  state: State,
  m: ViewMaterial,
  decisionMap: ReadonlyMap<string, ViewDecision>,
  decisions: readonly ViewDecision[],
): string[] {
  const reasons: string[] = [];
  for (const id of m.basis.decisions) {
    const d = decisionMap.get(id);
    if (!d) continue;
    if (d.state === 'superseded') reasons.push(`もとにした決定 ${d.id} が ${d.supersededBy} に置き換えられた`);
    else {
      const gone = GONE[d.state];
      if (gone) reasons.push(`もとにした決定 ${d.id} が${gone}`);
    }
  }
  for (const id of m.basis.messages) {
    const basis = state.messages[id];
    if (basis && messageGone(state, basis)) reasons.push(`もとにした発言 ${id} が削除された`);
  }
  for (const id of m.basis.materials) {
    const other = state.materials[id];
    if (other && other.updated > m.updated) reasons.push(`もとにした資料 ${id} が、この資料のあとに直された`);
  }
  for (const issue of m.issues)
    for (const d of decisions)
      if (d.issue === issue && d.state === 'active' && d.decidedAt !== null && d.decidedAt > m.updated)
        reasons.push(`論点 ${issue} で、この資料のあとに決定 ${d.id} が確定した`);
  return reasons;
}

/** 写しの元の資料が変わった・無くなった（scan の状態） */
function sourceReasons(state: State, m: ViewMaterial): string[] {
  const path = m.from.path;
  const status = path === null ? undefined : state.sources[path]?.status;
  if (status === 'changed') return [`元の資料 \`${path}\` が変わった`];
  if (status === 'missing') return [`元の資料 \`${path}\` が無くなった`];
  return [];
}

/**
 * 点検の項目（種類の順。種類の中は対象の ID の順）。資料は人が直したもの（AI の番の「人が直した資料」に出る）を除く。
 * decisions・materials は view のもの（置き換え済み・edited を導いたあと。削除したものは入っていない）
 */
export function lintItems(
  state: State,
  decisions: readonly ViewDecision[],
  materials: readonly ViewMaterial[],
): ViewLint[] {
  const decisionMap = new Map(decisions.map((d) => [d.id, d]));
  const seen = acknowledged(state);
  const items: Record<LintKind, ViewLint[]> = {
    'stale-summary': [],
    'changed-copy': [],
    'no-issue': [],
    'deleted-basis': [],
  };
  const add = (kind: LintKind, target: ViewLint['target'], reasons: readonly string[]): void => {
    if (reasons.length) items[kind].push({ kind, target, reasons });
  };
  for (const m of [...materials].sort(byId)) {
    if (m.edited) continue;
    if (m.kind === 'summary') add('stale-summary', m.id, staleReasons(state, m, decisionMap, decisions));
    else add('changed-copy', m.id, sourceReasons(state, m));
    if (m.issues.length === 0 && !seen.has(m.id)) add('no-issue', m.id, ['関わる論点が無い']);
  }
  for (const d of decisions) {
    if (d.state !== 'active' || d.message === null || seen.has(d.id)) continue;
    const basis = state.messages[d.message];
    if (basis && messageGone(state, basis))
      add('deleted-basis', d.id, [
        basis.deleted !== null || basis.thread === null
          ? `根拠の発言 ${d.message} が削除された`
          : `根拠の発言 ${d.message} のスレッド ${basis.thread} が削除された`,
      ]);
  }
  return [...items['stale-summary'], ...items['changed-copy'], ...items['no-issue'], ...items['deleted-basis']];
}
