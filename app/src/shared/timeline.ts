// 論点のやり取り（チャットのルーム）：こちらの質問・相手の返事・メモ・わかっていること・結論を、時間順の 1 本にする。
// 保存はしない。状態から毎回つくる（質問は確認事項、返事は回答、追加の問いは派生した確認事項）。

import { answerIndex, isWithdrawnAnswer, itemsOf } from './answers';
import { byId, type IntakeId } from './ids';
import type { Answer, Issue, State, ViewMessage } from './model';
import { isAnswered, wasSent } from './sending';
import { intakePath, parseVirtualPath } from './virtual';

/** 返事がどこから来たか（取り込みの名前・表のパス）と、その取り込み（表・資料からは null） */
function sourceOf(state: State, answer: Answer): { source: string | null; intake: IntakeId | null } {
  const path = answer.evidence?.path;
  if (path === undefined) return { source: null, intake: null };
  const target = parseVirtualPath(path);
  const intake = target?.kind === 'intake' ? state.intakes[target.id] : undefined;
  if (intake) return { source: intake.label, intake: intake.id };
  return { source: path.split('#')[0] ?? path, intake: null };
}

export function buildTimeline(state: State, issue: Issue): ViewMessage[] {
  const out: ViewMessage[] = [];
  const items = itemsOf(state, issue.id);
  const answersByItem = answerIndex(state);
  // 相手に出した文への返事（取り込み）から振り分けた回答は、その返事の下に出す（単独の返事にしない）
  const letterReplyPath = new Set(
    Object.values(state.intakes).flatMap((t) => (t.letter !== null ? [intakePath(t.id)] : [])),
  );
  const fromLetterReply = (a: Answer): boolean => a.evidence !== null && letterReplyPath.has(a.evidence.path);
  for (const item of items) {
    // 文に入れた質問は、文の中に出す（ここには返事だけ）
    if (item.letter === null)
      out.push({
        kind: 'question',
        at: item.created,
        side: 'us',
        item: item.id,
        about: item.text,
        text: item.draft?.text ?? item.text,
        party: item.party,
        state: wasSent(item) ? 'sent' : (item.draft?.state ?? 'todo'),
        by: item.draft?.by ?? 'ai',
        sentAt: item.askedAt,
        ext: item.ext,
        from: item.from,
        itemStatus: item.status,
      });
    for (const a of answersByItem.get(item.id) ?? []) {
      if (fromLetterReply(a)) continue;
      out.push({
        kind: 'reply',
        at: a.recorded,
        side: 'them',
        item: item.id,
        about: item.text,
        answer: a.id,
        text: a.text,
        from: a.from,
        via: a.via,
        ...sourceOf(state, a),
        explored: a.explored,
        withdrawn: isWithdrawnAnswer(state, a),
      });
    }
  }
  for (const m of issue.memos) out.push({ kind: 'memo', at: m.at, side: 'me', memo: m.id, text: m.text });
  for (const d of issue.decided) out.push({ kind: 'decided', at: d.at, side: 'ai', text: d.text });
  const c = issue.conclusion;
  if (c)
    out.push({
      kind: 'conclusion',
      at: c.at,
      side: 'ai',
      state: c.state,
      text: c.text,
      why: c.why,
      risks: c.risks,
      by: c.by,
      reason: c.reason,
      decidedAt: c.decidedAt,
    });
  if (issue.wantConclusion !== null) out.push({ kind: 'want_conclusion', at: issue.wantConclusion, side: 'me' });
  // AI のメッセージのうち、この論点が対象のもの（送る前の注意などを、判断する場所に出す）
  for (const m of state.messages)
    if (m.issue === issue.id) out.push({ kind: 'message', at: m.at, side: 'ai', text: m.text, item: m.item });
  // 相手に出す文と、その返事
  for (const l of Object.values(state.letters).sort(byId)) {
    if (l.issue !== issue.id) continue;
    out.push({
      kind: 'letter',
      at: l.created,
      side: 'us',
      letter: l.id,
      party: l.party,
      text: l.text,
      state: l.state,
      by: l.by,
      reason: l.reason,
      sentAt: l.askedAt,
      points: l.items.map((id) => {
        const item = state.items[id];
        return {
          item: id,
          about: item?.text ?? id,
          itemStatus: item?.status ?? 'open',
          answered: item !== undefined && isAnswered(item.status),
        };
      }),
    });
    for (const t of Object.values(state.intakes).sort(byId)) {
      if (t.letter !== l.id) continue;
      out.push({
        kind: 'letter_reply',
        at: t.at,
        side: 'them',
        letter: l.id,
        intake: t.id,
        from: l.party,
        text: t.text,
        read: t.read,
        withdrawn: t.withdrawn !== null,
        // 答えになっていない回答（settles: false）は、質問が返事待ちのままなので「解決」に入れない。取り消した返事の回答も
        resolved: Object.values(state.answers)
          .filter((a) => {
            const item = state.items[a.item];
            return (
              a.evidence?.path === intakePath(t.id) &&
              item !== undefined &&
              isAnswered(item.status) &&
              !isWithdrawnAnswer(state, a)
            );
          })
          .sort(byId)
          .map((a) => ({ item: a.item, about: state.items[a.item]?.text ?? a.item, answer: a.id })),
      });
    }
  }
  // 同じ時刻は、足した順（質問 → その返事）を保つ
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
