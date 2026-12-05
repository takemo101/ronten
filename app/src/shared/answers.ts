// 回答の列と論点の確認事項：「ある確認事項の回答（ID の順）」「論点の確認事項の回答」「最新の回答」「深掘りしていないもの」「論点の確認事項」と、
// 確認事項・回答の記録。人が取り消した返事（取り込み）と、それを引用した回答は、答えとして数えない（導く。保存しない）。
import { answerId, byId, itemId } from './ids';
import type { Answer, AnswerVia, Evidence, Intake, Item, State } from './model';
import { isPending } from './sending';
import { intakePath, parseVirtualPath } from './virtual';

/**
 * 根拠のパスが、人が取り消した返事（`intake:T-…`）か、それを引用した回答（`answer:A-…`）を指すなら、その取り込み。
 * 回答は前からある回答・取り込みだけを引くので、たどっても輪にならない
 */
export function withdrawnReplyOf(state: State, path: string): Intake | undefined {
  const target = parseVirtualPath(path);
  if (target?.kind === 'intake') {
    const intake = state.intakes[target.id];
    return intake?.withdrawn ? intake : undefined;
  }
  const cited = target?.kind === 'answer' ? state.answers[target.id]?.evidence : undefined;
  return cited ? withdrawnReplyOf(state, cited.path) : undefined;
}

/** 取り消した返事を引用した回答（答えとして数えない） */
export const isWithdrawnAnswer = (state: State, answer: Answer): boolean =>
  answer.evidence !== null && withdrawnReplyOf(state, answer.evidence.path) !== undefined;

/** 根拠のうち、取り消した返事を引くものの取り込み（重ならない） */
export function withdrawnRepliesIn(state: State, evidence: readonly Evidence[]): Intake[] {
  const found = new Map<string, Intake>();
  for (const e of evidence) {
    const intake = withdrawnReplyOf(state, e.path);
    if (intake) found.set(intake.id, intake);
  }
  return [...found.values()];
}

/**
 * 人が画面で書いた返事か（取り消せるのはこれだけ）：相手に出した文への返事（reply_letter）か、
 * 質問への返事（write_reply。その全文を引いた `via: 'reply'` の回答がある）。AI が会話から残した取り込みは違う
 */
export const isWrittenReply = (state: State, intake: Intake): boolean =>
  intake.letter !== null ||
  Object.values(state.answers).some((a) => a.via === 'reply' && a.evidence?.path === intakePath(intake.id));

/** AI が取り下げていない確認事項（取り下げたものは、一覧・数・書き出し・export・digest に出さない） */
export const liveItems = (state: State): Item[] => Object.values(state.items).filter((i) => i.withdrawn === null);

/** 論点の確認事項（ID の順。AI が取り下げたものは除く）。null は未分類 */
export const itemsOf = (state: State, issue: string | null): Item[] =>
  liveItems(state)
    .filter((i) => i.issue === issue)
    .sort(byId);

/** 確認事項の回答（ID の順＝古い順）。取り消した返事の回答は数えない */
export const answersOf = (state: State, item: string): Answer[] =>
  Object.values(state.answers)
    .filter((a) => a.item === item && !isWithdrawnAnswer(state, a))
    .sort(byId);

/** 論点の確認事項の回答（ID の順）。取り消した返事の回答は数えない */
export function issueAnswers(state: State, issue: string): Answer[] {
  const ids = new Set(Object.values(state.items).flatMap((i) => (i.issue === issue ? [i.id] : [])));
  return Object.values(state.answers)
    .filter((a) => ids.has(a.item) && !isWithdrawnAnswer(state, a))
    .sort(byId);
}

/** 確認事項 → その回答（ID の順）。すべての確認事項の回答を、1 回の走査で引く。取り消した返事の回答も入れる（画面に印つきで出す） */
export function answerIndex(state: State): Map<string, Answer[]> {
  const index = new Map<string, Answer[]>();
  for (const answer of Object.values(state.answers).sort(byId)) {
    const list = index.get(answer.item);
    if (list) list.push(answer);
    else index.set(answer.item, [answer]);
  }
  return index;
}

/** 列（ID の順）の最新の回答。via を書けば、その経路から来たものの最新 */
export const latestAnswer = (answers: readonly Answer[], via?: AnswerVia): Answer | undefined =>
  via === undefined ? answers.at(-1) : answers.findLast((a) => a.via === via);

/** 深掘りしていない回答 */
export const unexplored = (answers: readonly Answer[]): Answer[] => answers.filter((a) => !a.explored);

/** 案件の、深掘りしていない回答（ID の順）。統合で閉じた論点の確認事項の回答・取り消した返事の回答は数えない。digest と status が同じ数を出す */
export const unexploredAnswers = (state: State): Answer[] =>
  unexplored(Object.values(state.answers).sort(byId)).filter((a) => {
    const issue = state.items[a.item]?.issue ?? null;
    return (issue === null || state.issues[issue]?.status !== 'closed') && !isWithdrawnAnswer(state, a);
  });

/** 新しい確認事項の欄（状態・質問の案・送った時刻は、書かなければ未決・無し・まだ） */
type NewItem = Pick<
  Item,
  'issue' | 'text' | 'background' | 'party' | 'kind' | 'tags' | 'evidence' | 'origin' | 'ext' | 'from'
> &
  Partial<Pick<Item, 'status' | 'draft' | 'askedAt'>>;

/** 確認事項を足す（採番する）。文には入れていない・削除していない */
export function addItem(s: State, fields: NewItem, now: string): Item {
  s.seq.item += 1;
  const item: Item = {
    id: itemId(s.seq.item),
    issue: fields.issue,
    text: fields.text,
    background: fields.background,
    party: fields.party,
    kind: fields.kind,
    status: fields.status ?? 'open',
    tags: fields.tags,
    evidence: fields.evidence,
    origin: fields.origin,
    ext: fields.ext,
    from: fields.from,
    draft: fields.draft ?? null,
    askedAt: fields.askedAt ?? null,
    letter: null,
    hidden: false,
    withdrawn: null,
    created: now,
    updated: now,
  };
  s.items[item.id] = item;
  return item;
}

/** 回答を記録した（深掘りはまだ）：答えになっていれば（settles）、未決の確認事項は「答えあり」になる */
export function addAnswer(s: State, answer: Omit<Answer, 'id' | 'explored' | 'exploredNote'>, settles = true): Answer {
  s.seq.answer += 1;
  const stored: Answer = {
    id: answerId(s.seq.answer),
    item: answer.item,
    text: answer.text,
    from: answer.from,
    at: answer.at,
    via: answer.via,
    evidence: answer.evidence,
    ext: answer.ext,
    explored: false,
    exploredNote: '',
    recorded: answer.recorded,
  };
  s.answers[stored.id] = stored;
  const item = s.items[answer.item];
  if (item) {
    if (settles && isPending(item.status)) item.status = 'answered';
    item.updated = answer.recorded;
  }
  return stored;
}
