// 案件の全体にかかる op：あらすじ・読み終えた（資料・取り込み）・メッセージ。
import { MESSAGE_CHANGE } from '../labels';
import { fail, ok } from '../result';
import { parseVirtualPath } from '../virtual';
import { quoted, quotedPlain } from './changes';
import { findIssue, findItem } from './refs';
import type { AiSteps, HumanSteps } from './run';

export const projectAiSteps: Pick<AiSteps, 'write_story' | 'mark_read' | 'message'> = {
  write_story: ({ s, ctx, round }, op) => {
    s.story = { text: op.text, at: ctx.now, round };
    return ok([`あらすじを書き直した：${quoted(op.text)}`]);
  },

  mark_read: ({ s, ctx }, op) => {
    const target = parseVirtualPath(op.path);
    if (target !== undefined) {
      // 中の文は変わらないので、ハッシュはパスそのもの
      const intake = target.kind === 'intake' ? s.intakes[target.id] : undefined;
      if (!intake) return fail(`${op.path} は読み終えにできる取り込みではありません`);
      if (op.hash !== op.path) return fail(`取り込みの hash はパスと同じ文字にしてください（"${op.path}"）`);
      intake.read = true;
      return ok([`取り込み ${intake.id} を読み終えた`]);
    }
    const entry = s.sources[op.path];
    if (!entry || entry.status === 'missing') return fail(`資料 ${op.path} は一覧にありません（scan を先に）`);
    const current = ctx.currentHash(op.path);
    if (current === null) return fail(`資料 ${op.path} が見つかりません`);
    if (current !== op.hash)
      return fail(`資料 ${op.path} は読んだあとに変わっています（hash が今の版と違う）。scan して読み直してください`);
    entry.hash = current;
    entry.readHash = current;
    entry.status = 'read';
    return ok([`資料 ${op.path} を読み終えた`]);
  },

  message: ({ s, ctx, round, refs }, op) => {
    const item = op.item === undefined ? ok(null) : findItem(s, op.item, refs);
    if (!item.ok) return item;
    // 論点を省いて質問だけ書いたら、その質問の論点
    const issueRef = op.issue ?? item.value?.issue ?? undefined;
    const issue = issueRef === undefined ? ok(null) : findIssue(s, issueRef, true, refs);
    if (!issue.ok) return issue;
    if (item.value && issue.value && item.value.issue !== issue.value.id)
      return fail(`${item.value.id} は ${issue.value.id} の確認事項ではありません`);
    s.messages.push({
      at: ctx.now,
      round,
      text: op.text,
      read: false,
      issue: issue.value?.id ?? null,
      item: item.value?.id ?? null,
    });
    return ok([`${MESSAGE_CHANGE}${quotedPlain(op.text)}`]);
  },
};

export const projectHumanSteps: Pick<HumanSteps, 'read_messages'> = {
  read_messages: {
    apply: ({ s }) => {
      for (const m of s.messages) m.read = true;
      return ok(null);
    },
    describe: () => 'メッセージを既読にした',
    issue: () => null,
  },
};
