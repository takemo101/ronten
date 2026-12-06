// 段階・だれの番・次の一手・機械の札（状態から導く。保存しない）。条件と順は docs/design.md「段階・だれの番・次の一手」。
// view・digest・recall・書き出しは、すべてここを通す。

import { issueAnswers, itemsOf, withdrawnRepliesIn } from './answers';
import {
  conflictSides,
  conflictToPropose,
  factsOf,
  needsFacts,
  openConflicts,
  pendingConflict,
  replacedElsewhere,
} from './facts';
import type { ItemId } from './ids';
import type { Answer, Evidence, Issue, Item, Phase, State, Turn, ViewFlag } from './model';
import { openRequests } from './requests';
import { isOutside, isPending, isUnsent, wasSent } from './sending';

export interface Progress {
  readonly phase: Phase;
  readonly turn: Turn;
  /** 次の一手（だれが何をするか。短い文） */
  readonly next: string;
  /** 段階が review のときの理由（ほかは空） */
  readonly reviewReasons: readonly string[];
}

/** 論点の確認事項と、その回答（ID の順） */
interface Parts {
  readonly items: readonly Item[];
  readonly answers: readonly Answer[];
}

function partsOf(state: State, issue: Issue): Parts {
  return { items: itemsOf(state, issue.id), answers: issueAnswers(state, issue.id) };
}

const isAfter = (a: string, b: string): boolean => Date.parse(a) > Date.parse(b);
const outdatedIn = (evidence: readonly Evidence[]): boolean => evidence.some((e) => e.outdated);
/** 根拠が、時刻 `at` のあとに人が取り消した返事を引いている */
const withdrawnSince = (state: State, evidence: readonly Evidence[], at: string): boolean =>
  withdrawnRepliesIn(state, evidence).some((t) => t.withdrawn !== null && isAfter(t.withdrawn.at, at));

/** 統合で閉じた論点は、まとめた先をたどる */
function liveIssue(state: State, id: string): Issue | undefined {
  let issue = state.issues[id];
  const seen = new Set<string>();
  while (issue?.mergedInto && !seen.has(issue.id)) {
    seen.add(issue.id);
    issue = state.issues[issue.mergedInto];
  }
  return issue;
}

/** 確定した結論の見直しの理由（確定していなければ空） */
function reviewReasonsOf(state: State, issue: Issue, parts: Parts): string[] {
  const c = issue.conclusion;
  if (c?.state !== 'approved' || c.decidedAt === null) return [];
  const decidedAt = c.decidedAt;
  const reasons: string[] = [];
  const outdated = [
    ...(outdatedIn(c.evidence) ? ['結論'] : []),
    ...(issue.decided.some((d) => outdatedIn(d.evidence)) ? ['わかっていること'] : []),
    ...parts.items.filter((i) => outdatedIn(i.evidence)).map((i) => i.id),
    ...parts.answers.filter((a) => a.evidence?.outdated).map((a) => a.id),
  ];
  if (outdated.length) reasons.push(`根拠の引用が資料の今の版にない（${outdated.join('・')}）`);
  // 確定のあとに取り消した返事を引いている（確定し直せば、見直しは外れる）
  const withdrawn = [
    ...(withdrawnSince(state, c.evidence, decidedAt) ? ['結論'] : []),
    ...(issue.decided.some((d) => withdrawnSince(state, d.evidence, decidedAt)) ? ['わかっていること'] : []),
    ...parts.items.filter((i) => withdrawnSince(state, i.evidence, decidedAt)).map((i) => i.id),
    ...factsOf(state, issue.id)
      .filter((f) => f.status === 'active' && withdrawnSince(state, f.evidence, decidedAt))
      .map((f) => f.id),
  ];
  if (withdrawn.length) reasons.push(`根拠の返事が取り消された（${withdrawn.join('・')}）`);
  // 確定のあとに聞き足した問い（追加で聞く・残るリスクの確かめ）だけでは見直しにしない。新しい返事が来たら見直す。
  // 食い違いに付けた回答は数えない：決めるまでは食い違いが手当てし（札「見直し」と同じ回答を 2 度出さない）、
  // 「今の決まりのまま」なら人が採らないと決め、「新しい方を採る」なら置き換える結論の確定で決着する
  const conflicted = new Set(issue.conflicts.flatMap((k) => (k.answer ? [k.answer] : [])));
  const newAnswers = parts.answers
    .filter((a) => isAfter(a.recorded, decidedAt) && !conflicted.has(a.id))
    .map((a) => a.id);
  if (newAnswers.length) reasons.push(`確定のあとに回答が入った（${newAnswers.join('・')}）`);
  // 確定のあとに、この論点の決まりを別の論点の決まりが置き換えた（承認した）：結論が古い。確定し直せば外れる
  for (const { fact, by, byIssue } of replacedElsewhere(state, issue.id))
    if (by.decidedAt !== null && isAfter(by.decidedAt, decidedAt))
      reasons.push(`${fact.id} を ${by.id}（${byIssue ?? '論点なし'}）で置き換えた`);
  for (const id of c.premises) {
    const premise = liveIssue(state, id)?.conclusion;
    if (premise?.state !== 'approved' || premise.decidedAt === null)
      reasons.push(`前提 ${id} の結論が確定でなくなった`);
    else if (isAfter(premise.decidedAt, decidedAt)) reasons.push(`前提 ${id} の結論が確定のあとに変わった`);
  }
  return reasons;
}

function phaseFrom(issue: Issue, parts: Parts, reasons: readonly string[]): Phase {
  const c = issue.conclusion;
  if (c?.state === 'approved') return reasons.length ? 'review' : 'settled';
  if (c?.state === 'proposed') return 'proposed';
  if (
    parts.items.length > 0 &&
    !parts.items.some((i) => isPending(i.status)) &&
    !parts.answers.some((a) => !a.explored)
  )
    return 'ready';
  // 食い違いが付いた論点は、ぶつかっているものから始まる：深掘り中
  return parts.answers.length > 0 || issue.conflicts.length > 0 ? 'digging' : 'fresh';
}

export function phaseOf(state: State, issue: Issue): Phase {
  const parts = partsOf(state, issue);
  return phaseFrom(issue, parts, reviewReasonsOf(state, issue, parts));
}

/** ナレッジに入る段階（確定・見直し） */
export const isKnowledgePhase = (phase: Phase): boolean => phase === 'settled' || phase === 'review';

/** `internalParty`：社内の確認先の名前（設定の `internalParty`）。社内で決める確認事項は、人の番になる */
export function progressOf(state: State, issue: Issue, internalParty?: string): Progress {
  const parts = partsOf(state, issue);
  const reasons = reviewReasonsOf(state, issue, parts);
  const phase = phaseFrom(issue, parts, reasons);
  const reviewReasons = phase === 'review' ? reasons : [];
  const at = (turn: Turn, next: string): Progress => ({ phase, turn, next, reviewReasons });

  if (issue.status === 'parked') return at('none', '保留中');
  // 人が画面で頼んだこと（依頼）は、AI の番の最優先（人が待っている）
  const requests = openRequests(state, issue.id).length;
  if (requests) return at('ai', `依頼に応える（${requests} 件）`);
  // 食い違い：どちらを採るかは人。新しい方を採ったら、AI が古い決まりを置き換える結論の案を出す（採る前の案は出し直す）
  if (pendingConflict(issue)) return at('you', '食い違い：どちらを採るか決める');
  const toPropose = conflictToPropose(issue);
  if (toPropose) return at('ai', `結論の案を出す（${conflictSides(toPropose).old.join('・')} を置き換える）`);
  if (issue.conclusion?.state === 'proposed') return at('you', '結論の案を確かめる');
  // 決まりの候補（AI が結論とは別に出した）は、人が承認するまで効かない。前の版の結論を決まりに分ける（AI の番）より先
  const facts = factsOf(state, issue.id);
  const proposedFacts = facts.filter((f) => f.status === 'proposed').length;
  if (proposedFacts) return at('you', `決まりの候補を確かめる（${proposedFacts} 件）`);
  if (phase === 'review') return at('ai', '結論を見直す');
  // 前の版の確定した結論（行を持たない）を、まだ決まりに分けていない（確定のあとに作った決まりが無い）
  if (phase === 'settled' && needsFacts(state, issue)) return at('ai', '結論を決まりに分ける');
  // 人が「結論を出して」と頼んだ：質問が残っていても、今ある情報で案を出す
  if (issue.wantConclusion !== null) return at('ai', '結論の案を出す（頼まれた）');
  const pending = parts.items.filter((i) => isPending(i.status));
  const drafts = pending.filter((i) => i.draft?.state === 'proposed').length;
  if (drafts) return at('you', `質問の案を確かめる（${drafts} 件）`);
  // 相手に出す文（L-…）：選んだ質問を AI が 1 通の文にし、人が確かめて送る。返事は文に対して来る
  const letters = Object.values(state.letters).filter((l) => l.issue === issue.id);
  const letterIds = new Set(letters.map((l) => l.id));
  const replies = Object.values(state.intakes).filter(
    (t) => !t.read && t.withdrawn === null && t.letter !== null && letterIds.has(t.letter),
  );
  if (replies.length) return at('ai', `返事を振り分ける（${replies.length} 件）`);
  const toCheck = letters.filter((l) => l.state === 'proposed').length;
  if (toCheck) return at('you', `相手に出す文を確かめる（${toCheck} 通）`);
  const unexplored = parts.answers.filter((a) => !a.explored).length;
  if (unexplored) return at('ai', `回答を深掘りする（${unexplored} 件）`);
  // 承認しただけでは、相手に届いていない。人が「相手に送った」を押すまで、送るのは人の番（社外の確認先があるものだけ）
  const unsentLetters = letters.filter((l) => l.state === 'approved').length;
  if (unsentLetters) return at('you', `相手に文を送る（${unsentLetters} 通）`);
  const unsent = pending.filter((i) => isUnsent(i) && isOutside(i.party, internalParty));
  if (unsent.length) return at('you', `相手に質問を送る（${unsent.length} 件）`);
  const asked = pending.filter(wasSent);
  // 文に入れた質問は、文の段階で数える（下の「案を書く」に入れない）
  const notAsked = pending.filter((i) => !asked.includes(i) && i.letter === null);
  // 社内で決めることは、相手に聞かない。答えるのは利用者（会話でエージェントに伝える）
  const internal = internalParty === undefined ? 0 : notAsked.filter((i) => i.party === internalParty).length;
  if (internal) return at('you', `社内で決める（${internal} 件）`);
  const unowned = notAsked.filter((i) => i.party === null).length;
  if (unowned) return at('you', `聞く相手を決める（${unowned} 件）`);
  const toWrite = letters.filter((l) => l.state === 'requested' || l.state === 'rejected').length;
  if (toWrite) return at('ai', `相手に出す文を書く（${toWrite} 通）`);
  // 人が「こうしてほしい」と書き直しを頼んだ案は、先に書き直す
  const redo = notAsked.filter((i) => i.draft?.state === 'rejected').length;
  if (redo) return at('ai', `質問の案を書き直す（${redo} 件）`);
  const toDraft = notAsked.length;
  if (toDraft) return at('ai', `質問の案を書く（${toDraft} 件）`);
  if (asked.length) {
    const parties = [...new Set(asked.flatMap((i) => (i.party ? [i.party] : [])))];
    return at('them', `${parties.length ? parties.join('・') : '相手'}の返事を待つ（${asked.length} 件）`);
  }
  if (phase === 'ready') return at('ai', '結論の案を出す');
  if (phase === 'settled') return at('none', '確定');
  return at('ai', '聞くことを洗い出す');
}

// ---------- AI の札（保存したもの。手当てが要るものだけを出す） ----------

/**
 * 手当てが要る AI の札：食い違いが付いた論点は、保存した札「食い違い」の代わりに、決着していない食い違いごとに札を導く
 * （note は食い違いの note。決着したら出さない。確定を取り消せば戻る）。食い違いが付いていない論点は、保存した札のまま
 */
export function aiFlagsOf(issue: Issue): Issue['flags'] {
  if (issue.conflicts.length === 0) return issue.flags;
  return [
    ...openConflicts(issue).map((c) => ({ type: 'conflict' as const, note: c.note, items: [] })),
    ...issue.flags.filter((f) => f.type !== 'conflict'),
  ];
}

// ---------- 機械の札（保存しない） ----------

export const DAY_MS = 86_400_000;
const OUTDATED_NOTE = '根拠の引用が資料の今の版にありません';
const WITHDRAWN_NOTE = '根拠の返事が取り消されました';

/** 根拠の札（前提が古い）の文：引用が資料の今の版に無い・人が取り消した返事を引いている */
function evidenceNotes(state: State, evidence: readonly Evidence[]): string[] {
  return [
    ...(outdatedIn(evidence) ? [OUTDATED_NOTE] : []),
    ...(withdrawnRepliesIn(state, evidence).length ? [WITHDRAWN_NOTE] : []),
  ];
}

/** 確認事項の根拠の札の文：自分の根拠と、回答の根拠が資料の今の版に無い（取り消した返事の回答は、回答そのものに印が付く） */
function itemEvidenceNotes(state: State, item: Item, answers: readonly Answer[]): string[] {
  const notes = evidenceNotes(state, item.evidence);
  if (!notes.includes(OUTDATED_NOTE) && answers.some((a) => a.evidence?.outdated)) notes.unshift(OUTDATED_NOTE);
  return notes;
}

/** 確認事項の札：確認先が決まっていない未決・根拠（自分か回答の）が資料の今の版に無いか、取り消した返事を引いている */
export function itemAutoFlags(state: State, item: Item, answers: readonly Answer[]): ViewFlag[] {
  const flags: ViewFlag[] = [];
  if (isPending(item.status) && !item.party)
    flags.push({ type: 'no_owner', note: '確認先が決まっていません', items: [item.id] });
  const notes = itemEvidenceNotes(state, item, answers);
  if (notes.length) flags.push({ type: 'outdated', note: notes.join('・'), items: [item.id] });
  return flags;
}

/** 論点の札と、その確認事項ごとの札 */
export interface IssueFlags {
  readonly issue: ViewFlag[];
  readonly items: ReadonlyMap<ItemId, ViewFlag[]>;
}

/**
 * 論点の札（確認先が空の未決・放置・前提が古い・見直し）と、確認事項の札を一度に作る。
 * `items` は論点の確認事項とその回答（ID の順）、`now` はミリ秒
 */
export function issueFlags(
  state: State,
  issue: Issue,
  items: readonly { readonly item: Item; readonly answers: readonly Answer[] }[],
  progress: Progress,
  staleDays: number,
  now: number,
): IssueFlags {
  const byItem = new Map(items.map(({ item, answers }) => [item.id, itemAutoFlags(state, item, answers)]));
  const flags: ViewFlag[] = [];
  const flagged = (type: ViewFlag['type']): ItemId[] =>
    [...byItem].filter(([, f]) => f.some((x) => x.type === type)).map(([id]) => id);
  const noOwner = flagged('no_owner');
  if (noOwner.length) flags.push({ type: 'no_owner', note: `確認先が空の未決 ${noOwner.length} 件`, items: noOwner });
  const days = Math.floor((now - Date.parse(issue.updated)) / DAY_MS);
  if (issue.status === 'open' && progress.phase !== 'settled' && days > staleDays)
    flags.push({ type: 'stale', note: `${days} 日更新されていません`, items: [] });
  // 前提が古い：文は資料の今の版に無い → 取り消した返事の順
  const found = new Set([
    ...items.flatMap(({ item, answers }) => itemEvidenceNotes(state, item, answers)),
    ...issue.decided.flatMap((d) => evidenceNotes(state, d.evidence)),
    ...(issue.conclusion === null ? [] : evidenceNotes(state, issue.conclusion.evidence)),
  ]);
  const notes = [OUTDATED_NOTE, WITHDRAWN_NOTE].filter((n) => found.has(n));
  if (notes.length) flags.push({ type: 'outdated', note: notes.join('・'), items: flagged('outdated') });
  if (progress.phase === 'review') flags.push({ type: 'review', note: progress.reviewReasons.join('・'), items: [] });
  return { issue: flags, items: byItem };
}
