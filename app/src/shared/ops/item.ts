// 確認事項の op：足す・直す・移す・質問の案・確認先・状態。

import { answersOf, latestAnswer } from '../answers';
import { byId, itemId } from '../ids';
import { STATUS_LABELS } from '../labels';
import type { Item } from '../model';
import { fail, ok } from '../result';
import { isNotSent, isOutside, isPending, unsentFor } from '../sending';
import { answerPath, wholeTextEvidence } from '../virtual';
import { issueText, placeLabel, quoted } from './changes';
import { defineRef, findAnswer, findIssue, findItem, issueOfItem, itemIssueId, mustItem } from './refs';
import {
  type AiSteps,
  type HumanSteps,
  moveItem,
  partyOf,
  replaceTags,
  resolveAll,
  touch,
  touchByHuman,
  touchItem,
} from './run';

export const itemAiSteps: Pick<AiSteps, 'add_item' | 'update_item' | 'move_item' | 'draft'> = {
  add_item: (run, op) => {
    const { s, ctx } = run;
    const issue = op.issue == null ? ok(null) : findIssue(s, op.issue, true, run.refs);
    if (!issue.ok) return issue;
    const party = partyOf(op.party, ctx);
    if (!party.ok) return party;
    const from = op.from === undefined ? ok(null) : findAnswer(s, op.from, run.refs);
    if (!from.ok) return from;
    const evidence = resolveAll(run, op.evidence);
    if (!evidence.ok) return evidence;
    const id = itemId(s.seq.item + 1);
    const ref = defineRef(run.refs, op.ref, id);
    if (!ref.ok) return ref;
    s.seq.item += 1;
    s.items[id] = {
      id,
      issue: issue.value ? issue.value.id : null,
      text: op.text,
      background: op.background ?? '',
      party: party.value ?? null,
      kind: op.kind ?? 'question',
      status: 'open',
      tags: replaceTags(s, op.tags ?? []),
      evidence: evidence.value,
      origin: { type: 'extracted', ref: null },
      // 派生した確認事項は、元の回答の相手の道具の参照を引き継ぐ（相手の同じスレッドへ返せる）
      ext: from.value ? from.value.ext : null,
      from: from.value ? from.value.id : null,
      draft: null,
      askedAt: null,
      letter: null,
      hidden: false,
      created: ctx.now,
      updated: ctx.now,
    };
    // 派生を出した回答は、深掘り済み
    if (from.value) from.value.explored = true;
    const change = `${id}${quoted(op.text, 40)}を${placeLabel(issue.value)}に足した${from.value ? `（${from.value.id} から）` : ''}`;
    if (issue.value) touch(run, issue.value, change);
    return ok([change]);
  },

  update_item: (run, op) => {
    const found = findItem(run.s, op.id, run.refs);
    if (!found.ok) return found;
    const party = partyOf(op.party, run.ctx);
    if (!party.ok) return party;
    const evidence = op.evidence ? resolveAll(run, op.evidence) : ok(undefined);
    if (!evidence.ok) return evidence;
    const item = found.value;
    const what: string[] = [];
    if (op.text !== undefined) {
      item.text = op.text;
      what.push('文');
    }
    if (op.background !== undefined) {
      item.background = op.background;
      what.push('背景');
    }
    if (party.value !== undefined) {
      item.party = party.value;
      what.push('確認先');
    }
    if (op.kind !== undefined) {
      item.kind = op.kind;
      what.push('種類');
    }
    if (op.tags !== undefined) {
      item.tags = replaceTags(run.s, op.tags);
      what.push('タグ');
    }
    if (evidence.value !== undefined) {
      item.evidence = evidence.value;
      what.push('根拠');
    }
    if (what.length === 0) return fail('直す欄がありません');
    const change = `${item.id} の${what.join('・')}を直した`;
    touchItem(run, item, change);
    return ok([change]);
  },

  move_item: (run, op) => {
    const found = findItem(run.s, op.id, run.refs);
    if (!found.ok) return found;
    const to = op.issue === null ? ok(null) : findIssue(run.s, op.issue, true, run.refs);
    if (!to.ok) return to;
    const change = `${found.value.id} を${placeLabel(to.value)}へ移した`;
    const from = issueOfItem(run.s, found.value);
    moveItem(run.s, found.value, to.value, run.ctx.now);
    if (from) touch(run, from, change);
    if (to.value) touch(run, to.value, change);
    return ok([change]);
  },

  draft: (run, op) => {
    const found = findItem(run.s, op.item, run.refs);
    if (!found.ok) return found;
    const item = found.value;
    item.draft = { text: op.text, state: 'proposed', by: 'ai' };
    const change = `${item.id} の質問の案を書いた：${quoted(op.text, 40)}`;
    touchItem(run, item, change);
    return ok([change]);
  },
};

export const itemHumanSteps: Pick<
  HumanSteps,
  | 'ask_followup'
  | 'set_item_party'
  | 'set_item_status'
  | 'move_item'
  | 'mark_sent'
  | 'mark_sent_item'
  | 'unmark_sent_item'
  | 'approve_draft'
  | 'ask_redraft'
  | 'edit_draft'
  | 'hide_item'
> = {
  ask_redraft: {
    apply: ({ s, ctx }, op) => {
      const issue = findIssue(s, op.issue, true);
      if (!issue.ok) return issue;
      const targets: Item[] = [];
      for (const id of op.items) {
        const found = findItem(s, id);
        if (!found.ok) return found;
        const item = found.value;
        if (item.issue !== issue.value.id) return fail(`${id} は ${issue.value.id} の確認事項ではありません`);
        if (!isNotSent(item) || !item.draft || item.draft.state === 'rejected')
          return fail(`${id} は、まだ送っていない質問の案ではありません`);
        targets.push(item);
      }
      for (const item of targets) {
        const draft = item.draft;
        if (!draft) continue;
        item.draft = { text: draft.text, state: 'rejected', by: draft.by, reason: op.note };
        item.updated = ctx.now;
      }
      issue.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) =>
      `${issueText(s, op.issue)}で、質問の案（${op.items.join('・')}）の別案を頼んだ：${quoted(op.note, 80)}`,
    issue: (_s, op) => op.issue,
  },
  ask_followup: {
    // 論点のやり取りから、こちらの問いを足す。人が書いた問いは、そのまま相手に出す質問（承認済み）
    apply: ({ s, ctx }, op) => {
      const issue = findIssue(s, op.issue, true);
      if (!issue.ok) return issue;
      const parent = op.item === undefined ? ok(null) : findItem(s, op.item);
      if (!parent.ok) return parent;
      if (parent.value && parent.value.issue !== issue.value.id)
        return fail(`${parent.value.id} は ${issue.value.id} の確認事項ではありません`);
      const party = op.party === undefined ? ok(parent.value?.party ?? null) : partyOf(op.party, ctx);
      if (!party.ok) return party;
      // 返す先の質問の、いちばん新しい返事から生まれた問いにする（根拠はその返事の全文）
      const from = parent.value ? latestAnswer(answersOf(s, parent.value.id)) : undefined;
      s.seq.item += 1;
      const id = itemId(s.seq.item);
      s.items[id] = {
        id,
        issue: issue.value.id,
        text: op.text,
        background: '',
        party: party.value ?? null,
        kind: 'question',
        status: 'open',
        tags: [...(parent.value?.tags ?? [])],
        evidence: from ? [wholeTextEvidence(answerPath(from.id), from.text)] : [],
        origin: { type: 'written', ref: null },
        ext: parent.value?.ext ?? null,
        from: from?.id ?? null,
        draft: { text: op.text, state: 'approved', by: 'human' },
        askedAt: null,
        letter: null,
        hidden: false,
        created: ctx.now,
        updated: ctx.now,
      };
      if (from) from.explored = true;
      issue.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => {
      const added = Object.values(s.items)
        .filter((i) => i.issue === op.issue && i.origin.type === 'written')
        .sort(byId)
        .at(-1);
      return `${issueText(s, op.issue)}で追加で聞く${added ? `（${added.id}）` : ''}：${quoted(op.text)}`;
    },
    issue: (_s, op) => op.issue,
  },
  mark_sent: {
    // 承認しただけでは相手に届いていない。人が相手の道具に貼って送ったら、送った時刻を付けて「質問中」にする
    apply: ({ s, ctx }, op) => {
      const party = ctx.normalizeParty(op.party);
      if (!party.ok) return party;
      if (!isOutside(party.value, ctx.internalParty))
        return fail(`${party.value}の質問は相手に送りません（社内で決める）`);
      // 確認先の OK 済みの「相手に出す文」も、まとめて送ったことにする（入っている質問も返事待ちに）
      const { items, letters } = unsentFor(s, party.value, ctx.internalParty);
      const unsent = [...items];
      if (unsent.length === 0 && letters.length === 0) return fail(`${party.value}に送る、承認済みの質問がありません`);
      for (const l of letters) {
        l.state = 'sent';
        l.askedAt = ctx.now;
        l.updated = ctx.now;
        for (const id of l.items) {
          const item = mustItem(s, id);
          if (item.status === 'open') unsent.push(item);
        }
      }
      for (const item of unsent) {
        item.askedAt = ctx.now;
        item.status = 'asking';
        touchByHuman({ s, ctx }, item.issue, item);
      }
      return ok(null);
    },
    // 適用した時刻（at）に送ったものを引く（確認先の別名で押しても、送った質問を取り違えない）
    describe: (s, op, at) => {
      const sent = Object.values(s.items).filter((i) => i.askedAt === at && i.party !== null);
      const party = sent[0]?.party ?? op.party;
      const ids = sent.filter((i) => i.party === party).map((i) => i.id);
      return `${party}に質問 ${ids.length} 件を送った（${ids.join('・')}）`;
    },
    issue: () => null,
  },
  mark_sent_item: {
    // 論点のルームで、その質問 1 つだけを送った
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      const item = found.value;
      if (item.draft?.state !== 'approved' || !isNotSent(item))
        return fail(`${op.item} は、承認済みでまだ送っていない質問ではありません`);
      if (item.letter !== null) return fail(`${op.item} は相手に出す文 ${item.letter} で送ります`);
      if (!isOutside(item.party, ctx.internalParty))
        return fail(`${op.item} は相手に送る質問ではありません（確認先が${item.party ?? '空'}）`);
      item.askedAt = ctx.now;
      item.status = 'asking';
      touchByHuman({ s, ctx }, item.issue, item);
      return ok(null);
    },
    describe: (s, op) => {
      const item = mustItem(s, op.item);
      return `${item.party ?? '相手'}に ${op.item} を送った：${quoted(item.draft?.text ?? item.text)}`;
    },
    issue: (s, op) => itemIssueId(s, op.item),
  },
  unmark_sent_item: {
    // 送り済みを戻す（押し間違い）。返事が来たあとは戻さない（返事の記録と食い違うため）
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      const item = found.value;
      if (item.askedAt === null || item.status !== 'asking')
        return fail(`${op.item} は、返事待ちの送り済みの質問ではありません`);
      item.askedAt = null;
      item.status = 'open';
      touchByHuman({ s, ctx }, item.issue, item);
      return ok(null);
    },
    describe: (_s, op) => `${op.item} の送り済みを戻した（まだ送っていない）`,
    issue: (s, op) => itemIssueId(s, op.item),
  },
  set_item_party: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      const party = partyOf(op.party, ctx);
      if (!party.ok) return party;
      found.value.party = party.value ?? null;
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (s, op) => {
      const party = mustItem(s, op.item).party;
      return party === null ? `${op.item} の確認先を外した` : `${op.item} の確認先を「${party}」にした`;
    },
    issue: (s, op) => itemIssueId(s, op.item),
  },
  set_item_status: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      found.value.status = op.status;
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (s, op) => `${op.item}${quoted(mustItem(s, op.item).text, 30)}を「${STATUS_LABELS[op.status]}」にした`,
    issue: (s, op) => itemIssueId(s, op.item),
  },
  move_item: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.id);
      if (!found.ok) return found;
      const to = op.issue === null ? ok(null) : findIssue(s, op.issue, true);
      if (!to.ok) return to;
      moveItem(s, found.value, to.value, ctx.now);
      return ok(null);
    },
    describe: (s, op) => `${op.id} を${issueText(s, op.issue)}へ移した`,
    issue: (_s, op) => op.issue,
  },
  approve_draft: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      const draft = found.value.draft;
      if (!draft) return fail(`${op.item} に質問の案がありません`);
      if (draft.state === 'approved') return fail(`${op.item} の質問の案は承認済みです`);
      found.value.draft = { text: draft.text, state: 'approved', by: draft.by };
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (s, op) => `${op.item} の質問の案を承認した：${quoted(mustItem(s, op.item).draft?.text ?? '')}`,
    issue: (s, op) => itemIssueId(s, op.item),
  },
  edit_draft: {
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      found.value.draft = { text: op.text, state: 'approved', by: 'human' };
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (_s, op) => `${op.item} の質問の案を直して承認した：${quoted(op.text)}`,
    issue: (s, op) => itemIssueId(s, op.item),
  },
  hide_item: {
    // 削除は隠すだけ（記録は消さない＝設計原則 D）。未決の質問は取り下げにする（戻すときの状態は画面が set_item_status で送る）
    apply: ({ s, ctx }, op) => {
      const found = findItem(s, op.item);
      if (!found.ok) return found;
      const item = found.value;
      if (item.hidden === op.hidden)
        return fail(`${op.item} は${op.hidden ? 'もう削除しています' : '削除していません'}`);
      item.hidden = op.hidden;
      if (op.hidden && isPending(item.status)) item.status = 'dropped';
      touchByHuman({ s, ctx }, item.issue, item);
      return ok(null);
    },
    describe: (_s, op) => (op.hidden ? `${op.item} を削除した（一覧から隠した）` : `${op.item} を戻した`),
    issue: (s, op) => itemIssueId(s, op.item),
  },
};
