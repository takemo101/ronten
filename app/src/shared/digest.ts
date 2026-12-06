// AI が読む要約（Markdown）。順は docs/design.md「digest」の 9 節どおり（節ごとに 1 つの関数）。
// 画面の形（view）は作らない：段階・札は progress、資料・タグの件数は sources・tags から直接引く。
import { answerIndex, itemsOf, liveItems, unexploredAnswers, withdrawnRepliesIn, withdrawnReplyOf } from './answers';
import { nearFacts, writtenFacts, writtenReplies } from './conflicts';
import { conflictSides, conflictToPropose, needsFacts, viewFacts } from './facts';
import { byId } from './ids';
import { clip, issueLabel, PHASE_LABELS } from './labels';
import {
  AI_FLAGS,
  type Answer,
  AUTO_FLAGS,
  type Config,
  type Evidence,
  type FactState,
  FLAG_LABELS,
  type FlagType,
  type Intake,
  type Issue,
  type Item,
  PHASES,
  type RoundRecord,
  type State,
  type ViewFlag,
} from './model';
import { DATA_NOTICE } from './notice';
import { aiFlagsOf, issueFlags, type Progress, progressOf } from './progress';
import { openRequests } from './requests';
import { isPending } from './sending';
import { countSources } from './sources';
import { countTags } from './tags';
import { textLines } from './virtual';

export interface DigestOptions {
  readonly now: string;
  /** `pull` で受け取る、人の新しい往復 */
  readonly rounds?: readonly RoundRecord[];
}

const list = (lines: readonly string[]): string[] => (lines.length ? [...lines] : ['（なし）']);

/** 閉じていない論点の、確認事項・段階・手当てが要る AI の札・機械の札 */
interface IssueDigest {
  readonly issue: Issue;
  readonly items: readonly Item[];
  readonly progress: Progress;
  readonly flags: Issue['flags'];
  readonly autoFlags: readonly ViewFlag[];
}

function issueDigests(state: State, config: Config, now: number): IssueDigest[] {
  const answersByItem = answerIndex(state);
  return Object.values(state.issues)
    .filter((issue) => issue.status !== 'closed')
    .sort(byId)
    .map((issue) => {
      const items = itemsOf(state, issue.id);
      const progress = progressOf(state, issue, config.internalParty);
      const parts = items.map((item) => ({ item, answers: answersByItem.get(item.id) ?? [] }));
      const autoFlags = issueFlags(state, issue, parts, progress, config.staleDays, now).issue;
      return { issue, items, progress, flags: aiFlagsOf(issue), autoFlags };
    });
}

/** digest の各節が読むもの（閉じた論点の分は入れない） */
interface DigestInput {
  readonly state: State;
  readonly issues: readonly IssueDigest[];
  /** 未分類の確認事項 */
  readonly unassigned: readonly Item[];
  readonly intakes: readonly Intake[];
  readonly unreadIntakes: readonly Intake[];
  readonly unexplored: readonly Answer[];
  /** `pull` で受け取る、人の新しい往復（無ければ空） */
  readonly rounds: readonly RoundRecord[];
}

export function buildDigest(state: State, config: Config, opts: DigestOptions): string {
  const intakes = Object.values(state.intakes).sort(byId);
  const input: DigestInput = {
    state,
    issues: issueDigests(state, config, Date.parse(opts.now)),
    unassigned: itemsOf(state, null),
    intakes,
    // 人が取り消した返事は、もう振り分けない
    unreadIntakes: intakes.filter((i) => !i.read && i.withdrawn === null),
    unexplored: unexploredAnswers(state),
    rounds: opts.rounds ?? [],
  };
  return [
    `# ronten digest${config.name ? `：${config.name}` : ''}`,
    '',
    `> ${DATA_NOTICE}`,
    '',
    ...partiesPart(config),
    ...rulesPart(state),
    ...roundsPart(opts.rounds ?? []),
    '## あらすじ',
    '',
    state.story ? state.story.text : 'まだ無い。書く（write_story）',
    '',
    ...countsPart(input),
    ...aiTurnPart(input),
    ...needsPart(input),
    ...tagsPart(state),
  ].join('\n');
}

/** 2. 案件の注意と確認先 */
function partiesPart(config: Config): string[] {
  return [
    '## 案件の注意',
    '',
    config.notes.trim() || '（なし）',
    '',
    '## 確認先',
    '',
    ...config.parties.map((p) => `- ${p.name}${p.aliases.length ? `（別名：${p.aliases.join('・')}）` : ''}`),
    `- ${config.internalParty}（社内）`,
    '',
  ];
}

/** 3. ルール */
function rulesPart(state: State): string[] {
  const rules = Object.values(state.rules).sort(byId);
  return [
    '## ルール',
    '',
    '### 効いているルール（必ず守る）',
    '',
    ...list(
      rules.filter((r) => r.status === 'active').map((r) => `- ${r.id} ${r.text}${r.why ? `（理由：${r.why}）` : ''}`),
    ),
    '',
    '### 提案中のルール（人の承認待ち。まだ効いていない）',
    '',
    ...list(rules.filter((r) => r.status === 'proposed').map((r) => `- ${r.id} ${r.text}`)),
    '',
  ];
}

/** 4. 人の新しい往復（`pull` のときだけ） */
function roundsPart(rounds: readonly RoundRecord[]): string[] {
  if (rounds.length === 0) return [];
  return [
    '## 人の新しい往復',
    '',
    ...rounds.flatMap((round) => [
      `### 往復 ${round.n}（${round.at}）`,
      '',
      ...(round.message ? [`- 一言：「${round.message}」`] : []),
      ...round.changes.map((c) => `- ${c}`),
      '',
    ]),
  ];
}

/** 6. 件数 */
function countsPart({ state, issues, unassigned, intakes, unreadIntakes, unexplored }: DigestInput): string[] {
  const evidence: Evidence[] = [
    ...Object.values(state.items).flatMap((i) => i.evidence),
    ...Object.values(state.answers).flatMap((a) => (a.evidence ? [a.evidence] : [])),
    ...issues.flatMap(({ issue }) => [
      ...issue.decided.flatMap((d) => d.evidence),
      ...(issue.conclusion?.evidence ?? []),
    ]),
    ...Object.values(state.facts).flatMap((f) => f.evidence),
  ];
  const facts = viewFacts(state);
  const factCount = (s: FactState): number => facts.filter((f) => f.state === s).length;
  const flagCounts = new Map<FlagType, number>();
  for (const { flags, autoFlags } of issues)
    for (const f of [...flags, ...autoFlags]) flagCounts.set(f.type, (flagCounts.get(f.type) ?? 0) + 1);
  const sources = countSources(state);
  return [
    '## 件数',
    '',
    `- 資料：全 ${sources.total}（未読 ${sources.unread}・変わった ${sources.changed}・消えた ${sources.missing}）`,
    `- 取り込み：全 ${intakes.length}（未読 ${unreadIntakes.length}・人が取り消した返事 ${intakes.filter((i) => i.withdrawn !== null).length}）`,
    `- 論点：${issues.length}（${PHASES.map((p) => `${PHASE_LABELS[p]} ${issues.filter((d) => d.progress.phase === p).length}`).join('・')}。保留 ${issues.filter((d) => d.issue.status === 'parked').length}）`,
    `- 深掘りしていない回答：${unexplored.length}`,
    `- 未分類の確認事項：${unassigned.length}`,
    `- 決まり：有効 ${factCount('active')}（候補 ${factCount('proposed')}・置き換え済み ${factCount('superseded')}・見直し中 ${facts.filter((f) => f.reviewIn !== null).length}）`,
    `- 札：${[...AI_FLAGS, ...AUTO_FLAGS].map((t) => `${FLAG_LABELS[t]} ${flagCounts.get(t) ?? 0}`).join('・')}`,
    `- 照合していない根拠：${evidence.filter((e) => !e.verified).length}`,
    '',
  ];
}

/** 却下された決まりの候補を、digest に出す数（新しいものから） */
const REJECTED_FACTS = 20;

/**
 * 決まり：食い違いで人が新しい方を採った論点（置き換える結論の案を出す）・前の版の確定した結論を決まりに分ける論点（結論の文を引く）・
 * 承認待ちの候補の数・却下された候補（理由）
 */
function factsLines(state: State, issues: readonly IssueDigest[]): string[] {
  const taking = issues.flatMap(({ issue }) => {
    const c = conflictToPropose(issue);
    if (c === undefined) return [];
    const sides = conflictSides(c);
    const old = sides.old.map((id) => `${id}「${clip(state.facts[id]?.text ?? '', 60)}」`);
    const answer = c.answer === null ? undefined : state.answers[c.answer];
    const fresh = answer
      ? `${answer.id}「${clip(answer.text, 80)}」`
      : sides.fact
        ? `${sides.fact}「${clip(state.facts[sides.fact]?.text ?? '', 80)}」`
        : `資料（${c.note}）`;
    return [
      `- ${issueLabel(issue)}：食い違いで人が新しい方を採った。propose_conclusion の facts の行で ${old.join('・')}を置き換える（supersedes）。新しい方：${fresh}`,
    ];
  });
  const toSplit = issues.flatMap(({ issue, progress }) =>
    issue.status === 'open' && progress.phase === 'settled' && needsFacts(state, issue)
      ? [
          `- ${issueLabel(issue)}：結論を決まりに分ける（前の版の結論）。結論「${clip(issue.conclusion?.text ?? '', 300)}」`,
        ]
      : [],
  );
  const facts = Object.values(state.facts).sort(byId);
  const proposed = facts.filter((f) => f.status === 'proposed').length;
  const rejected = facts
    .filter((f) => f.status === 'rejected')
    .slice(-REJECTED_FACTS)
    .map((f) => {
      const where = f.issue === null ? '論点なし' : f.issue;
      return `- 却下された候補 ${f.id}（${where}）：「${clip(f.text, 80)}」${f.reason ? `（理由：${f.reason}）` : '（理由なし）'}`;
    });
  return [
    ...taking,
    ...toSplit,
    ...(proposed ? [`- 承認待ちの候補：${proposed} 件（人が確かめる。同じ候補を出し直さない）`] : []),
    ...rejected,
  ];
}

/**
 * 食い違いの確認（`pull` で、人が画面で書いた返事の回答・人が書いた決まりに近い、今効いている決まり。近いものがあるときだけ）。
 * 人が書いた決まりは有効なので、ぶつかるなら両方を facts に入れる
 */
function conflictCheckPart(state: State, rounds: readonly RoundRecord[]): string[] {
  const near = nearFacts(state, writtenReplies(state, rounds), writtenFacts(state, rounds));
  if (near.length === 0) return [];
  return [
    '### 食い違いの確認（ぶつかるなら raise_conflict。ぶつからなければ何もしない）',
    '',
    ...near.flatMap(({ target, facts }) => {
      const answer = state.answers[target];
      const about = answer
        ? `（${answer.item} への回答）`
        : '（人が書いた有効な決まり。ぶつかるなら両方を facts に入れ、with は省く）';
      const text = answer?.text ?? state.facts[target]?.text ?? '';
      return facts.map((f) => `- ${target}「${clip(text, 80)}」${about} ↔ ${f.id}「${clip(f.text, 80)}」`);
    }),
    '',
  ];
}

/** 7. AI の番 */
function aiTurnPart({ state, issues, unreadIntakes, unexplored, rounds }: DigestInput): string[] {
  return [
    '## AI の番',
    '',
    '### 人からの依頼（最優先。頼まれたことを論点に対して行い、answer_request で何を変えたかを返す。決める操作（確定・聞かない・保留・ルールの承認）は人だけ）',
    '',
    ...list(
      openRequests(state).map((r) => {
        const item = r.item === null ? undefined : state.items[r.item];
        const issue = r.issue === null ? undefined : state.issues[r.issue];
        const target = [
          issue ? issueLabel(issue) : r.item === null ? '案件の全体' : '未分類',
          ...(item ? [`${item.id}「${clip(item.text, 60)}」`] : []),
        ].join('・');
        return `- ${r.id}（${target}）：「${clip(r.text, 300)}」`;
      }),
    ),
    '',
    '### 決まり（結論の行は propose_conclusion の facts に書く。前の版の確定した結論は propose_fact で分ける。今ある決まりは facts --format brief。承認・却下・確定は人だけ）',
    '',
    ...list(factsLines(state, issues)),
    '',
    ...conflictCheckPart(state, rounds),
    '### 未読の取り込み（next --path intake:T-… で読み、record_answer で振り分ける）',
    '',
    ...list(
      unreadIntakes.map((i) => {
        // 相手に出した文への返事は、その文で聞いた点を添える（どの点が答えられたかを、引用で record_answer する）
        const letter = i.letter === null ? undefined : state.letters[i.letter];
        const points = letter
          ? `。${letter.id} で聞いた点：${letter.items.map((id) => `${id}「${clip(state.items[id]?.text ?? '', 40)}」`).join('・')}`
          : '';
        return `- ${i.id}${i.label ? `「${i.label}」` : ''}（${textLines(i.text).length} 行・${i.at}${points}）`;
      }),
    ),
    '',
    '### 深掘りしていない回答（派生の確認事項・論点を出すか、explore）',
    '',
    ...list(
      unexplored.map((a) => {
        const item = state.items[a.item];
        const where = item?.issue ? `・${item.issue}` : '・未分類';
        return `- ${a.id}（${a.item}「${clip(item?.text ?? '', 40)}」への回答${where}${a.from ? `・${a.from}` : ''}）：「${clip(a.text, 200)}」`;
      }),
    ),
    '',
    '### 人が取り消した返事（押し間違い。答えとして扱わず、引用しない。そこから生まれた・それを引いているものを確かめ、要らなければ人に「やめる」を勧める）',
    '',
    ...list(withdrawnLines(state)),
    '',
    '### 見直し・結論待ちの論点',
    '',
    ...list(
      issues
        .filter((d) => d.issue.status === 'open' && (d.progress.phase === 'review' || d.progress.phase === 'ready'))
        .map(({ issue, progress, autoFlags }) => {
          const why = progress.phase === 'review' ? autoFlags.find((f) => f.type === 'review')?.note : undefined;
          return `- ${issueLabel(issue)}：${PHASE_LABELS[progress.phase]}${why ? `（${why}）` : ''}`;
        }),
    ),
    '',
    '### ひとことの無い論点（update_issue で gist を書く）',
    '',
    ...list(issues.filter((d) => !d.issue.gist.trim()).map((d) => `- ${issueLabel(d.issue)}`)),
    '',
    '### 却下された結論',
    '',
    ...list(
      issues
        .map((d) => d.issue)
        .filter((i) => i.conclusion?.state === 'rejected')
        .map(
          (i) =>
            `- ${issueLabel(i)}：「${clip(i.conclusion?.text ?? '', 60)}」${i.conclusion?.reason ? `（理由：${i.conclusion.reason}）` : ''}`,
        ),
    ),
    // 人が「こうしてほしい」と書き直しを頼んだ質問の案（理由を読んで draft を書き直す）
    '',
    '### 書き直しを頼まれた質問の案（理由に沿って draft を書き直す）',
    '',
    ...list(
      issues
        .filter((d) => d.issue.status === 'open')
        .flatMap(({ issue, items }) =>
          items
            .filter((it) => isPending(it.status) && it.draft?.state === 'rejected')
            .map(
              (it) =>
                `- ${it.id}（${issueLabel(issue)}${it.party ? `・${it.party}` : ''}）：前の案「${clip(it.draft?.text ?? '', 80)}」${
                  it.draft?.reason ? `（こうしてほしい：${it.draft.reason}）` : '（理由なし）'
                }`,
            ),
        ),
    ),
    // 人が選んだ質問（点）を、相手に自然に聞く 1 通の文にする（番号の羅列にしない）
    '',
    '### 相手に出す文を書く（write_letter。選ばれた点を 1 通の自然な文に）',
    '',
    ...list(
      Object.values(state.letters)
        .filter((l) => l.state === 'requested' || l.state === 'rejected')
        .map((l) => {
          const points = l.items.map(
            (id) => `${id}「${clip(state.items[id]?.draft?.text ?? state.items[id]?.text ?? '', 80)}」`,
          );
          const redo =
            l.state === 'rejected'
              ? `。前の文「${clip(l.text, 80)}」（こうしてほしい：${l.reason ?? '理由なし'}）`
              : '';
          return `- ${l.id}（${l.issue}・${l.party}あて）：点 ${points.join('・')}${redo}`;
        }),
    ),
    '',
    '### AI の番の論点（次の一手）',
    '',
    ...list(issues.filter((d) => d.progress.turn === 'ai').map((d) => `- ${issueLabel(d.issue)}：${d.progress.next}`)),
    '',
  ];
}

/** 取り消した返事を、digest に出す数（新しいものから） */
const WITHDRAWN_REPLIES = 20;

/**
 * 人が取り消した返事のうち、まだ確かめるものが残るもの：その返事の回答から生まれた質問（やめた・削除したものを除く）・論点（閉じたものを除く）と、
 * それを根拠に引いている結論（却下を除く）・わかっていること・決まり（候補・有効）
 */
function withdrawnLines(state: State): string[] {
  return Object.values(state.intakes)
    .filter((t) => t.withdrawn !== null)
    .sort(byId)
    .flatMap((t) => {
      const answers = Object.values(state.answers)
        .filter((a) => a.evidence !== null && withdrawnReplyOf(state, a.evidence.path)?.id === t.id)
        .sort(byId);
      const from = new Set<string>(answers.map((a) => a.id));
      const cites = (evidence: readonly Evidence[]): boolean =>
        withdrawnRepliesIn(state, evidence).some((w) => w.id === t.id);
      const born = [
        ...liveItems(state)
          .filter((i) => i.from !== null && from.has(i.from) && !i.hidden && i.status !== 'dropped')
          .map((i) => `${i.id}「${clip(i.text, 40)}」`),
        ...Object.values(state.issues)
          .filter((i) => i.from !== null && from.has(i.from) && i.status !== 'closed')
          .map(issueLabel),
      ].sort();
      const citing = [
        ...Object.values(state.issues)
          .filter((i) => i.status !== 'closed')
          .flatMap((i) => [
            ...(i.conclusion && i.conclusion.state !== 'rejected' && cites(i.conclusion.evidence)
              ? [`${i.id} の結論`]
              : []),
            ...(i.decided.some((d) => cites(d.evidence)) ? [`${i.id} のわかっていること`] : []),
          ]),
        ...Object.values(state.facts)
          .filter(
            (f) => (f.status === 'proposed' || f.status === 'draft' || f.status === 'active') && cites(f.evidence),
          )
          .map((f) => `${f.id}「${clip(f.text, 40)}」`),
      ].sort();
      if (born.length === 0 && citing.length === 0) return [];
      const w = t.withdrawn;
      return [
        [
          `- ${t.id}${t.label ? `「${t.label}」` : ''}（取り消し ${w?.at ?? ''}${w?.reason ? `・理由：${clip(w.reason, 80)}` : ''}）`,
          ...(answers.length
            ? [`答えとして数えない回答：${answers.map((a) => `${a.id}（${a.item}）`).join('・')}`]
            : []),
          ...(born.length ? [`そこから生まれた：${born.join('・')}`] : []),
          ...(citing.length ? [`根拠に引いている：${citing.join('・')}`] : []),
        ].join('。'),
      ];
    })
    .slice(-WITHDRAWN_REPLIES);
}

/** 8. 手当てが要る論点（札）と未分類の確認事項 */
function needsPart({ issues, unassigned }: DigestInput): string[] {
  const needs = issues.filter((d) => d.flags.length > 0 || d.autoFlags.length > 0);
  return [
    '## 手当てが要る論点',
    '',
    ...(needs.length === 0 && unassigned.length === 0 ? ['（なし）'] : []),
    ...needs.map(({ issue, flags, autoFlags }) => {
      const marks = [...flags, ...autoFlags].map(
        (f) => `${FLAG_LABELS[f.type]}${f.note ? `（${clip(f.note, 30)}）` : ''}`,
      );
      return `- ${issueLabel(issue)}：${marks.join('・')}`;
    }),
    ...unassigned.map((item) => `- ${item.id}（未分類）「${clip(item.text)}」`),
    '',
  ];
}

/** 9. タグ */
function tagsPart(state: State): string[] {
  return [
    '## タグ（新しく作る前に、今あるタグを使う）',
    '',
    ...list(countTags(state).map((t) => `- ${t.name}（論点 ${t.issues}・確認事項 ${t.items}）`)),
    '',
  ];
}
