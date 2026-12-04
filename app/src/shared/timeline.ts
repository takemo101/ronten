// 論点のやり取り（チャットのルーム）：こちらの質問・相手の返事・メモ・決まったこと・結論を、時間順の 1 本にする。
// 保存はしない。状態から毎回つくる（質問は確認事項、返事は回答、追加の問いは派生した確認事項）。

import { answerIndex, itemsOf } from './answers';
import { byId } from './ids';
import type { Answer, Issue, State, ViewMessage } from './model';
import { isAwaiting } from './sending';
import { intakePath, parseVirtualPath } from './virtual';

/** 返事がどこから来たか（取り込みの名前・表のパス） */
function sourceOf(state: State, answer: Answer): string | null {
  const path = answer.evidence?.path;
  if (path === undefined) return null;
  const target = parseVirtualPath(path);
  if (target?.kind === 'intake') return state.intakes[target.id]?.label ?? path;
  return path.split('#')[0] ?? path;
}

/** 質問が答えられたか（答えになっていない回答だけなら、返事待ち・未決のまま） */
const answeredItem = (state: State, id: string): boolean =>
  state.items[id]?.status === 'answered' || state.items[id]?.status === 'resolved';

export function buildTimeline(state: State, issue: Issue): ViewMessage[] {
  const out: ViewMessage[] = [];
  const items = itemsOf(state, issue.id);
  const answers = Object.values(state.answers).sort(byId);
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
        state: isAwaiting(item) ? 'sent' : (item.draft?.state ?? 'todo'),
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
        source: sourceOf(state, a),
        explored: a.explored,
      });
    }
  }
  for (const m of issue.memos)
    out.push({
      kind: 'memo',
      at: m.at,
      side: m.by === 'ai' ? 'ai' : 'me',
      memo: m.id,
      memoKind: m.kind,
      text: m.text,
      replyTo: m.replyTo,
    });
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
  if (issue.wantConclusion !== null) out.push({ kind: 'request', at: issue.wantConclusion, side: 'me' });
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
      points: l.items.map((id) => ({
        item: id,
        about: state.items[id]?.text ?? id,
        itemStatus: state.items[id]?.status ?? 'open',
        answered: answeredItem(state, id),
      })),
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
        // 答えになっていない回答（settles: false）は、質問が返事待ちのままなので「解決」に入れない
        resolved: answers
          .filter((a) => a.evidence?.path === intakePath(t.id) && answeredItem(state, a.item))
          .map((a) => ({ item: a.item, about: state.items[a.item]?.text ?? a.item, answer: a.id })),
      });
    }
  }
  // 同じ時刻は、足した順（質問 → その返事）を保つ
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
