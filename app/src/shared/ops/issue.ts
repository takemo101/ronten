// 論点の op：足す・直す・まとめる・札・わかっていること・経緯・期限・保留。
import { issueId } from '../ids';
import { clip, issueLabel } from '../labels';
import { FLAG_LABELS, type Issue, type Link } from '../model';
import { fail, ok, type Result } from '../result';
import { knownTags, mergeTags } from '../tags';
import { issueText, quoted, quotedPlain } from './changes';
import { defineRef, findAnswer, findIssue } from './refs';
import { type AiRun, type AiSteps, type HumanSteps, moveItem, replaceTags, resolveAll, touch } from './run';

/** 論点を採番して足す（add_issue・raise_conflict）。ref はこの op の列で使える名前 */
export function addIssue(
  run: AiRun,
  ref: string | undefined,
  fields: Pick<Issue, 'title' | 'gist' | 'tags' | 'due' | 'from' | 'conflicts'>,
): Result<Issue, string> {
  const { s, ctx } = run;
  const id = issueId(s.seq.issue + 1);
  const defined = defineRef(run.refs, ref, id);
  if (!defined.ok) return defined;
  s.seq.issue += 1;
  const issue: Issue = {
    id,
    ...fields,
    status: 'open',
    mergedInto: null,
    decided: [],
    conclusion: null,
    wantConclusion: null,
    links: [],
    withdrawn: { decided: [], links: [] },
    flags: [],
    memos: [],
    log: [],
    created: ctx.now,
    updated: ctx.now,
  };
  s.issues[id] = issue;
  return ok(issue);
}

/**
 * わかっていることを文で引く（ID が無いので、論点の中で文が完全に一致する 1 件）。0 件なら今ある文を、2 件以上なら件数をエラーに出す
 */
function decidedByText(issue: Issue, text: string): Result<Issue['decided'][number], string> {
  const hits = issue.decided.filter((d) => d.text === text);
  const [hit] = hits;
  if (hit !== undefined && hits.length === 1) return ok(hit);
  if (hits.length > 1)
    return fail(`${issue.id} のわかっていることに、文が同じものが ${hits.length} 件あり、1 件に決められません`);
  const texts = issue.decided.map((d) => JSON.stringify(d.text)).join('・');
  return fail(
    `${issue.id} のわかっていることに、文が完全に一致するものがありません（${texts ? `今ある文：${texts}。text はこのまま写す` : 'わかっていることは、まだありません'}）`,
  );
}

export const issueAiSteps: Pick<
  AiSteps,
  | 'add_issue'
  | 'update_issue'
  | 'merge_issues'
  | 'flag'
  | 'unflag'
  | 'decide'
  | 'move_decided'
  | 'withdraw_decided'
  | 'log'
> = {
  add_issue: (run, op) => {
    const from = op.from === undefined ? ok(null) : findAnswer(run.s, op.from, run.refs);
    if (!from.ok) return from;
    const added = addIssue(run, op.ref, {
      title: op.title,
      gist: op.gist?.trim() ?? '',
      tags: replaceTags(run.s, op.tags ?? []),
      due: op.due ?? null,
      from: from.value ? from.value.id : null,
      conflicts: [],
    });
    if (!added.ok) return added;
    const issue = added.value;
    // 派生を出した回答は、深掘り済み
    if (from.value) from.value.explored = true;
    const change = `${issueLabel(issue)}を足した${from.value ? `（${from.value.id} から）` : ''}`;
    touch(run, issue, change);
    return ok([change]);
  },

  update_issue: (run, op) => {
    const found = findIssue(run.s, op.id, true, run.refs);
    if (!found.ok) return found;
    const issue = found.value;
    const what: string[] = [];
    if (op.title !== undefined) {
      issue.title = op.title;
      what.push('題');
    }
    if (op.gist !== undefined) {
      issue.gist = op.gist.trim();
      what.push('ひとこと');
    }
    if (op.tags !== undefined) {
      issue.tags = replaceTags(run.s, op.tags);
      what.push('タグ');
    }
    if (op.due !== undefined) {
      issue.due = op.due;
      what.push('期限');
    }
    if (what.length === 0) return fail('直す欄がありません');
    const change = `${issueLabel(issue)}の${what.join('・')}を直した`;
    touch(run, issue, change);
    return ok([change]);
  },

  merge_issues: (run, op) => {
    const { s } = run;
    const now = run.ctx.now;
    const into = findIssue(s, op.into, true, run.refs);
    if (!into.ok) return into;
    const froms: Issue[] = [];
    for (const id of op.from) {
      const f = findIssue(s, id, true, run.refs);
      if (!f.ok) return f;
      if (f.value.id === into.value.id) return fail(`${id} を自分自身にはまとめられません`);
      if (froms.includes(f.value)) return fail(`from に ${id} が 2 度あります`);
      froms.push(f.value);
    }
    const target = into.value;
    const changes: string[] = [];
    for (const from of froms) {
      for (const item of Object.values(s.items)) if (item.issue === from.id) moveItem(s, item, target, now);
      target.decided.push(...from.decided);
      for (const flag of from.flags) {
        const same = target.flags.find((f) => f.type === flag.type);
        if (same) {
          same.items = [...new Set([...same.items, ...flag.items])];
          if (flag.note && !same.note.includes(flag.note))
            same.note = same.note ? `${same.note} / ${flag.note}` : flag.note;
        } else target.flags.push(flag);
      }
      target.memos = [...target.memos, ...from.memos].sort(
        (a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id),
      );
      target.tags = mergeTags(target.tags, from.tags, knownTags(s));
      // 関連：from から出るもの・from へ入るものを、まとめた先へ付け替える（自分自身へのものと重なりは捨てる）
      const addLink = (owner: Issue, link: Link): void => {
        if (link.to === owner.id) return;
        if (owner.links.some((l) => l.to === link.to && l.type === link.type)) return;
        owner.links.push(link);
      };
      for (const link of from.links) addLink(target, link);
      for (const other of Object.values(s.issues)) {
        if (other === from || !other.links.some((l) => l.to === from.id)) continue;
        const moved = other.links.filter((l) => l.to === from.id).map((l) => ({ ...l, to: target.id }));
        other.links = other.links.filter((l) => l.to !== from.id);
        for (const link of moved) addLink(other, link);
      }
      // 結論：まとめた先に無ければ移す。あれば、まとめた先の結論を残す（残らなかった案の行は、案が外れたので取り下げる）
      if (target.conclusion === null && from.conclusion !== null) {
        target.conclusion = from.conclusion;
        from.conclusion = null;
      } else if (from.conclusion?.state === 'proposed')
        for (const id of from.conclusion.facts ?? []) {
          const fact = s.facts[id];
          if (fact?.status !== 'draft') continue;
          fact.status = 'withdrawn';
          fact.reason = `${target.id} にまとめた（まとめた先の結論を残した）`;
          fact.updated = now;
        }
      // 「結論を出して」の頼みは、まとめた先が引き継ぐ（先に頼まれていれば、その時刻を残す）
      if (target.wantConclusion === null) target.wantConclusion = from.wantConclusion;
      from.wantConclusion = null;
      // 食い違い：まとめた先へ移す（付けた順）
      target.conflicts = [...target.conflicts, ...from.conflicts].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      from.conflicts = [];
      // 相手に出す文・論点が対象のメッセージ・依頼・決まりも、まとめた先へ（閉じた論点に残すと、送れず見えない）
      for (const letter of Object.values(s.letters)) if (letter.issue === from.id) letter.issue = target.id;
      for (const message of s.messages) if (message.issue === from.id) message.issue = target.id;
      for (const request of Object.values(s.requests)) if (request.issue === from.id) request.issue = target.id;
      for (const fact of Object.values(s.facts)) if (fact.issue === from.id) fact.issue = target.id;
      from.decided = [];
      target.withdrawn.decided.push(...from.withdrawn.decided);
      from.withdrawn.decided = [];
      from.flags = [];
      from.memos = [];
      from.links = [];
      from.status = 'closed';
      from.mergedInto = target.id;
      const change = `${issueLabel(from)}を${issueLabel(target)}にまとめた`;
      touch(run, from, change);
      touch(run, target, change);
      changes.push(change);
    }
    return ok(changes);
  },

  flag: (run, op) => {
    const found = findIssue(run.s, op.issue, true, run.refs);
    if (!found.ok) return found;
    for (const id of op.items) if (!run.s.items[id]) return fail(`確認事項 ${id} がありません`);
    const issue = found.value;
    const same = issue.flags.find((f) => f.type === op.type);
    if (same) {
      same.note = op.note;
      same.items = [...op.items];
    } else issue.flags.push({ type: op.type, note: op.note, items: [...op.items] });
    const change = `${issueLabel(issue)}に札「${FLAG_LABELS[op.type]}」を付けた${op.note ? `：${clip(op.note)}` : ''}`;
    touch(run, issue, change);
    return ok([change]);
  },

  unflag: (run, op) => {
    const found = findIssue(run.s, op.issue, false, run.refs);
    if (!found.ok) return found;
    const issue = found.value;
    if (!issue.flags.some((f) => f.type === op.type))
      return fail(`${issue.id} に札「${FLAG_LABELS[op.type]}」はありません`);
    issue.flags = issue.flags.filter((f) => f.type !== op.type);
    const change = `${issueLabel(issue)}の札「${FLAG_LABELS[op.type]}」を外した`;
    touch(run, issue, change);
    return ok([change]);
  },

  decide: (run, op) => {
    const found = findIssue(run.s, op.issue, true, run.refs);
    if (!found.ok) return found;
    const evidence = resolveAll(run, op.evidence);
    if (!evidence.ok) return evidence;
    found.value.decided.push({ text: op.text, evidence: evidence.value, at: run.ctx.now });
    const change = `${issueLabel(found.value)}のわかっていることに足した：${quotedPlain(op.text, 40)}`;
    touch(run, found.value, change);
    return ok([change]);
  },

  // 論点を分けたとき：わかっていることを出し直さずに移す（ID が無いので文で引く。完全に一致する 1 件だけ）。根拠と足した時刻はそのまま
  move_decided: (run, op) => {
    const from = findIssue(run.s, op.from, true, run.refs);
    if (!from.ok) return from;
    const to = findIssue(run.s, op.to, true, run.refs);
    if (!to.ok) return to;
    if (from.value === to.value) return fail(`from と to が同じ論点 ${to.value.id} です`);
    const hit = decidedByText(from.value, op.text);
    if (!hit.ok) return hit;
    from.value.decided = from.value.decided.filter((d) => d !== hit.value);
    // やり取りの時間順を保つ（足した時刻の順）
    to.value.decided = [...to.value.decided, hit.value].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const change = `わかっていること${quotedPlain(op.text, 40)}を${issueLabel(from.value)}から${issueLabel(to.value)}へ移した`;
    touch(run, from.value, change);
    touch(run, to.value, change);
    return ok([change]);
  },

  // 自分の書いたわかっていることを取り下げる（わかっていることを人が作る道は無いので、どれも取り下げてよい）。消さずに印を付けて脇へ
  withdraw_decided: (run, op) => {
    const found = findIssue(run.s, op.issue, true, run.refs);
    if (!found.ok) return found;
    const issue = found.value;
    const hit = decidedByText(issue, op.text);
    if (!hit.ok) return hit;
    issue.decided = issue.decided.filter((d) => d !== hit.value);
    issue.withdrawn.decided.push({ ...hit.value, withdrawn: { at: run.ctx.now, reason: op.reason } });
    const change = `AI が${issueLabel(issue)}のわかっていること${quotedPlain(op.text, 40)}を取り下げた：${clip(op.reason, 80)}`;
    touch(run, issue, change);
    return ok([change]);
  },

  log: (run, op) => {
    const found = findIssue(run.s, op.issue, false, run.refs);
    if (!found.ok) return found;
    touch(run, found.value, op.text);
    return ok([`${issueLabel(found.value)}の経緯：${quoted(op.text, 40)}`]);
  },
};

export const issueHumanSteps: Pick<HumanSteps, 'rename_issue' | 'set_due' | 'park'> = {
  rename_issue: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      found.value.title = op.title;
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (_s, op) => `${op.issue} の題を${quoted(op.title)}にした`,
    issue: (_s, op) => op.issue,
  },
  set_due: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      found.value.due = op.due;
      found.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) =>
      op.due === null
        ? `${issueText(s, op.issue)}の期限を外した`
        : `${issueText(s, op.issue)}の期限を ${op.due} にした`,
    issue: (_s, op) => op.issue,
  },
  park: {
    apply: ({ s, ctx }, op) => {
      const found = findIssue(s, op.issue, true);
      if (!found.ok) return found;
      const issue = found.value;
      if ((issue.status === 'parked') === op.parked)
        return fail(`${issue.id} は${op.parked ? 'もう保留です' : '保留ではありません'}`);
      issue.status = op.parked ? 'parked' : 'open';
      issue.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => `${issueText(s, op.issue)}を${op.parked ? '保留にした' : '保留から戻した'}`,
    issue: (_s, op) => op.issue,
  },
};
