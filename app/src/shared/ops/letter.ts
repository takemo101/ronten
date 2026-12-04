// 相手に出す文（L-…）の op：人が質問の案から選ぶ → AI が相手に自然に聞く 1 通の文を書く → 人が確かめて送る。
// 返事は文に対して来る（人が書くと取り込みになり、AI がどの質問の答えかを引用で振り分ける）。
import { intakeId, letterId } from '../ids';
import type { Letter, State } from '../model';
import { fail, invariant, ok, type Result } from '../result';
import { issueText, quoted } from './changes';
import { findIssue, mustIssue, mustItem, mustLetter } from './refs';
import { type AiSteps, type HumanSteps, touch, touchByHuman } from './run';

function findLetter(s: State, id: string): Result<Letter, string> {
  const letter = s.letters[id];
  return letter ? ok(letter) : fail(`相手に出す文 ${id} がありません`);
}

const pointsOf = (letter: Letter): string => `${letter.items.length} 点（${letter.items.join('・')}）`;

export const letterAiSteps: Pick<AiSteps, 'write_letter'> = {
  write_letter: (run, op) => {
    const found = findLetter(run.s, op.letter);
    if (!found.ok) return found;
    const letter = found.value;
    if (letter.state === 'sent' || letter.state === 'approved')
      return fail(
        `${letter.id} はもう${letter.state === 'sent' ? '送っています' : '人が OK しています'}（書き直さない）`,
      );
    letter.text = op.text;
    letter.state = 'proposed';
    letter.by = 'ai';
    letter.reason = null;
    letter.updated = run.ctx.now;
    const change = `${letter.party}に出す文 ${letter.id}（${pointsOf(letter)}）を書いた：${quoted(op.text)}`;
    touch(run, mustIssue(run.s, letter.issue), change);
    return ok([change]);
  },
};

/** 送る前の文（まだ相手に届いていない）だけを直せる */
const editable = (l: Letter): boolean => l.state !== 'sent';

export const letterHumanSteps: Pick<
  HumanSteps,
  | 'choose_drafts'
  | 'approve_letter'
  | 'edit_letter'
  | 'redraft_letter'
  | 'mark_letter_sent'
  | 'unmark_letter_sent'
  | 'reply_letter'
> = {
  choose_drafts: {
    apply: ({ s, ctx }, op) => {
      const issue = findIssue(s, op.issue, true);
      if (!issue.ok) return issue;
      if (op.party === null) return fail('だれに聞くか（確認先）を決めてから選んでください');
      const party = ctx.normalizeParty(op.party);
      if (!party.ok) return party;
      if (party.value === ctx.internalParty) return fail('社内の質問は相手に出す文にしません');
      // 選ぶ対象：この論点・この確認先の、未決で案のままの質問
      const proposed = Object.values(s.items).filter(
        (i) =>
          i.issue === issue.value.id &&
          i.party === party.value &&
          i.status === 'open' &&
          i.letter === null &&
          i.draft?.state === 'proposed',
      );
      const ids = new Set(proposed.map((i) => i.id));
      const stray = op.chosen.filter((id) => !ids.has(id));
      if (stray.length) return fail(`${stray.join('・')} は、この論点・確認先の質問の案ではありません`);
      s.seq.letter += 1;
      const id = letterId(s.seq.letter);
      const chosen = new Set(op.chosen);
      // 選ばなかった点には触らない（案のまま残る）
      for (const item of proposed) {
        const draft = item.draft;
        if (!draft || !chosen.has(item.id)) continue;
        item.draft = { text: draft.text, state: 'approved', by: draft.by };
        item.letter = id;
        item.updated = ctx.now;
      }
      // 選んだ点の並びは、質問の ID の順（AI が文を書くときの順）
      s.letters[id] = {
        id,
        issue: issue.value.id,
        party: party.value,
        items: proposed.filter((i) => chosen.has(i.id)).map((i) => i.id),
        text: '',
        state: 'requested',
        by: 'ai',
        reason: null,
        askedAt: null,
        created: ctx.now,
        updated: ctx.now,
      };
      issue.value.updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => {
      // 適用した直後に作るので、この論点のいちばん新しい文が、いま作った文
      const letter = Object.values(s.letters).findLast((l) => l.issue === op.issue);
      invariant(letter, `${op.issue} に相手に出す文がありません`);
      return `${issueText(s, op.issue)}で、相手に聞く質問を ${op.chosen.length} 点選んだ（${op.chosen.join('・')}）。AI が 1 通の文 ${letter.id} にする`;
    },
    issue: (_s, op) => op.issue,
  },
  approve_letter: {
    apply: ({ s, ctx }, op) => {
      const found = findLetter(s, op.letter);
      if (!found.ok) return found;
      if (found.value.state !== 'proposed') return fail(`${op.letter} に確かめる文の案がありません`);
      found.value.state = 'approved';
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (s, op) => `${op.letter}（${mustLetter(s, op.letter).party}に出す文）を OK した`,
    issue: (s, op) => mustLetter(s, op.letter).issue,
  },
  edit_letter: {
    apply: ({ s, ctx }, op) => {
      const found = findLetter(s, op.letter);
      if (!found.ok) return found;
      if (!editable(found.value)) return fail(`${op.letter} はもう送っています`);
      Object.assign(found.value, { text: op.text, state: 'approved', by: 'human', reason: null });
      touchByHuman({ s, ctx }, found.value.issue, found.value);
      return ok(null);
    },
    describe: (_s, op) => `${op.letter} の文を直して OK した：${quoted(op.text)}`,
    issue: (s, op) => mustLetter(s, op.letter).issue,
  },
  redraft_letter: {
    apply: ({ s, ctx }, op) => {
      const found = findLetter(s, op.letter);
      if (!found.ok) return found;
      const l = found.value;
      if (l.state !== 'proposed' && l.state !== 'approved') return fail(`${op.letter} は別案を頼める文ではありません`);
      Object.assign(l, { state: 'rejected', reason: op.note });
      touchByHuman({ s, ctx }, l.issue, l);
      return ok(null);
    },
    describe: (_s, op) => `${op.letter} の文の別案を頼んだ：${quoted(op.note, 80)}`,
    issue: (s, op) => mustLetter(s, op.letter).issue,
  },
  mark_letter_sent: {
    apply: ({ s, ctx }, op) => {
      const found = findLetter(s, op.letter);
      if (!found.ok) return found;
      const l = found.value;
      if (l.state !== 'approved') return fail(`${op.letter} は OK 済みでまだ送っていない文ではありません`);
      l.state = 'sent';
      l.askedAt = ctx.now;
      l.updated = ctx.now;
      for (const id of l.items) {
        const item = mustItem(s, id);
        if (item.status !== 'open') continue;
        item.askedAt = ctx.now;
        item.status = 'asking';
        item.updated = ctx.now;
      }
      mustIssue(s, l.issue).updated = ctx.now;
      return ok(null);
    },
    describe: (s, op) => {
      const l = mustLetter(s, op.letter);
      return `${l.party}に ${l.id}（${pointsOf(l)}）を送った`;
    },
    issue: (s, op) => mustLetter(s, op.letter).issue,
  },
  unmark_letter_sent: {
    // 押し間違いを戻す。返事（文への返事・質問への回答）が来たあとは戻さない
    apply: ({ s, ctx }, op) => {
      const found = findLetter(s, op.letter);
      if (!found.ok) return found;
      const l = found.value;
      if (l.state !== 'sent') return fail(`${op.letter} は送り済みの文ではありません`);
      const replied =
        Object.values(s.intakes).some((t) => t.letter === l.id) ||
        Object.values(s.answers).some((a) => l.items.includes(a.item) && l.askedAt !== null && a.recorded >= l.askedAt);
      if (replied) return fail(`${op.letter} にはもう返事が来ています（戻せません）`);
      l.state = 'approved';
      l.askedAt = null;
      touchByHuman({ s, ctx }, l.issue, l);
      for (const id of l.items) {
        const item = mustItem(s, id);
        if (item.status !== 'asking') continue;
        item.askedAt = null;
        item.status = 'open';
        item.updated = ctx.now;
      }
      return ok(null);
    },
    describe: (_s, op) => `${op.letter} の送り済みを戻した（まだ送っていない）`,
    issue: (s, op) => mustLetter(s, op.letter).issue,
  },
  reply_letter: {
    // 返事は原文のまま取り込みに残す（未読）。どの質問が解決したかは、AI が読んで record_answer で振り分ける
    apply: ({ s, ctx }, op) => {
      const found = findLetter(s, op.letter);
      if (!found.ok) return found;
      const l = found.value;
      if (l.state !== 'sent') return fail(`${op.letter} はまだ送っていない文です（送り済みにしてから返事を書く）`);
      s.seq.intake += 1;
      const id = intakeId(s.seq.intake);
      s.intakes[id] = {
        id,
        label: `${l.id} への返事（${l.party}・画面で書いた）`,
        text: op.text,
        at: ctx.now,
        read: false,
        letter: l.id,
      };
      mustIssue(s, l.issue).updated = ctx.now;
      return ok(null);
    },
    describe: (_s, op) => `${op.letter} への返事を書いた：${quoted(op.text)}`,
    issue: (s, op) => mustLetter(s, op.letter).issue,
  },
};
