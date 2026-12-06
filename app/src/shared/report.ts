// 現状のまとめ（report）：決まったことと決まっていないことを、状態から機械的に組む 1 つの Markdown。
// 読み手はチーム（社内）と、それを土台に何かを作る AI。メモ・notes・札・取り消した返事・却下した候補・置き換え済みの決まり・
// AI への依頼は入れない（決まったことと、決まっていないことだけ）。空の節は出さない。順と中身は docs/design.md「現状のまとめ」。
import { liveItems, withdrawnRepliesIn, withdrawnReplyOf } from './answers';
import { agreedLabel, liveFacts, openConflicts, reviewIndex } from './facts';
import { byId, type IssueId } from './ids';
import { clip, PHASE_LABELS, TURN_LABELS } from './labels';
import { nestHeadings, plainOf } from './markdown';
import type { Config, Evidence, Fact, Issue, State } from './model';
import { DATA_NOTICE } from './notice';
import { type Progress, progressOf } from './progress';
import { isPending } from './sending';
import { parseVirtualPath } from './virtual';

export interface ReportOptions {
  /** 作った時刻（ISO） */
  readonly now: string;
}

/** 作った日時（その場所の時刻。`2026-12-05 10:39`） */
function stamp(iso: string): string {
  const d = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const oneLine = (s: string): string => s.replace(/\s+/gu, ' ').trim();

/** 根拠の短い 1 行。取り消した返事を引くものは出さない（undefined） */
function evidenceLine(state: State, e: Evidence): string | undefined {
  if (withdrawnReplyOf(state, e.path)) return undefined;
  const quote = `「${clip(e.quote, 60)}」${e.outdated ? '（資料の今の版に無い）' : ''}`;
  const virtual = parseVirtualPath(e.path);
  if (virtual?.kind === 'answer') {
    const answer = state.answers[virtual.id];
    const who = answer?.from ?? (answer ? state.items[answer.item]?.party : null) ?? null;
    return `- ${virtual.id}（${who ? `${who}の回答` : '回答'}）：${quote}`;
  }
  if (virtual?.kind === 'intake') {
    const label = state.intakes[virtual.id]?.label;
    return `- ${virtual.id}${label ? `（${oneLine(label)}）` : ''}：${quote}`;
  }
  const lines = e.lines ? ` L${e.lines[0]}${e.lines[1] !== e.lines[0] ? `-${e.lines[1]}` : ''}` : '';
  return `- \`${e.path}\`${lines}：${quote}`;
}

/** 決まりの 1 行：`- D-0001 文（合意：発注元 2026-03-10・REQ-0006・I-001）`。区分の見出しの外では区分も添える */
function factLine(fact: Fact, withKind = false): string {
  const notes = [
    ...(withKind ? [fact.kind] : []),
    `合意：${agreedLabel(fact)}${fact.agreedAt ? ` ${fact.agreedAt}` : ''}`,
    ...(fact.ext ? [fact.ext] : []),
    ...(fact.issue ? [fact.issue] : []),
  ];
  return `- ${fact.id} ${oneLine(fact.text)}（${notes.join('・')}）`;
}

/** ラベルと、その下の Markdown の文（見出しは depth より深くする） */
const block = (label: string, markdown: string, depth: number): string[] =>
  markdown.trim() ? [`**${label}**`, '', nestHeadings(markdown.trim(), depth), ''] : [];

const bullets = (label: string, lines: readonly string[]): string[] =>
  lines.length ? [`**${label}**`, '', ...lines, ''] : [];

/** 待っている質問：未決で削除していない確認事項（やめた・答えあり・決着は出さない） */
function waitingLines(state: State, issue: Issue, internalParty: string): string[] {
  return liveItems(state)
    .filter((i) => i.issue === issue.id && isPending(i.status) && !i.hidden)
    .sort(byId)
    .map((i) => {
      const sent = i.party === internalParty ? '社内で決める' : i.askedAt ? `送った ${i.askedAt.slice(0, 10)}` : '未送';
      return `- ${i.id} ${oneLine(i.text)}（${i.party ?? '確認先なし'}・${sent}）`;
    });
}

/** 確定した論点：題・結論・理由・前提・残るリスク・確定のあとに聞いている質問・その論点の決まりの ID・根拠 */
function settledIssue(state: State, issue: Issue, facts: readonly string[], internalParty: string): string[] {
  const c = issue.conclusion;
  if (c === null) return [];
  const premises = c.premises.map((id) => {
    const p = state.issues[id];
    return `- ${id}${p ? ` ${oneLine(p.title)}` : ''}`;
  });
  const evidence = c.evidence.flatMap((e) => evidenceLine(state, e) ?? []);
  return [
    `#### ${issue.id} ${oneLine(issue.title)}`,
    '',
    nestHeadings(c.text.trim(), 4),
    '',
    ...block('理由', c.why, 4),
    ...bullets('前提', premises),
    ...bullets(
      '残るリスク',
      c.risks.map((r) => `- ${oneLine(r)}`),
    ),
    ...bullets('確定のあとに聞いていること', waitingLines(state, issue, internalParty)),
    ...(facts.length ? [`**決まり**：${facts.join('・')}`, ''] : []),
    ...bullets('根拠', evidence),
  ];
}

/** 決まっていない論点：題・ひとこと・今の状態・わかっていること・案（未確定）とその行・待っている質問・残るリスク */
function openIssue(state: State, issue: Issue, progress: Progress, internalParty: string): string[] {
  const known = issue.decided
    .filter((d) => withdrawnRepliesIn(state, d.evidence).length === 0)
    .map((d) => `- ${oneLine(d.text)}`);
  const draft = issue.conclusion?.state === 'proposed' ? issue.conclusion : null;
  const rows = (draft?.facts ?? []).flatMap((id) => {
    const fact = state.facts[id];
    return fact?.status === 'draft' ? [factLine(fact, true)] : [];
  });
  const waiting = waitingLines(state, issue, internalParty);
  return [
    `#### ${issue.id} ${oneLine(issue.title)}`,
    '',
    ...(issue.gist ? [`問い：${oneLine(issue.gist)}`, ''] : []),
    // 画面と同じ言葉（段階・だれの番・次の一手）。保留は「保留中」だけ
    `今：${issue.status === 'parked' ? '保留中' : `${PHASE_LABELS[progress.phase]}。${TURN_LABELS[progress.turn]}：${progress.next}`}`,
    '',
    ...bullets('わかっていること', known),
    ...(draft ? block('案（未確定）', draft.text, 4) : []),
    ...bullets('案の決まったこと（確定すると有効）', rows),
    ...bullets('待っている質問', waiting),
    ...bullets(
      '残るリスク',
      (draft?.risks ?? []).map((r) => `- ${oneLine(r)}`),
    ),
  ];
}

/** 見直し中の決まりの 1 行：どの論点で決めるかと、その食い違い（何と何か・何とぶつかったか） */
function reviewFactLine(state: State, fact: Fact, at: IssueId): string {
  const issue = state.issues[at];
  const conflict = issue ? openConflicts(issue).find((c) => c.facts.includes(fact.id)) : undefined;
  const by = conflict?.answer
    ? `ぶつかった回答 ${conflict.answer}`
    : conflict?.fact
      ? `ぶつかった候補 ${conflict.fact}`
      : conflict && conflict.facts.length > 1
        ? `ぶつかった決まり ${conflict.facts.filter((id) => id !== fact.id).join('・')}`
        : '資料とぶつかった';
  const why = conflict?.note ? `${oneLine(conflict.note)}（${by}）` : by;
  return `${factLine(fact, true)} → ${at}${issue ? ` ${oneLine(issue.title)}` : ''} で決める：${why}`;
}

/**
 * 現状のまとめ（Markdown）。1 題と概要 → 2 決まったこと（区分ごとの決まり・確定した論点）→ 3 決まっていないこと
 * （進めている論点・保留）→ 4 見直し中（決まり・論点）。空の節は出さない
 */
export function buildReport(state: State, config: Config, opts: ReportOptions): string {
  const review = reviewIndex(state);
  const live = liveFacts(state);
  const facts = live.filter((f) => !review.has(f.id));
  const reviewFacts = live.flatMap((f) => {
    const at = review.get(f.id);
    return at ? [{ fact: f, at }] : [];
  });
  const issues = Object.values(state.issues)
    .filter((i) => i.status !== 'closed')
    .sort(byId)
    .map((issue) => ({ issue, progress: progressOf(state, issue, config.internalParty) }));
  const settled = issues.filter((x) => x.progress.phase === 'settled');
  const reviewing = issues.filter((x) => x.progress.phase === 'review');
  const undecided = issues.filter((x) => x.progress.phase !== 'settled' && x.progress.phase !== 'review');
  const moving = undecided.filter((x) => x.issue.status === 'open');
  const parked = undecided.filter((x) => x.issue.status === 'parked');
  // 論点の有効な決まりの ID（見直し中は印を付ける）
  const factsOfIssue = (id: string): string[] =>
    live.flatMap((f) => (f.issue === id ? [review.has(f.id) ? `${f.id}（見直し中）` : f.id] : []));

  const out: string[] = [
    `# ${config.name ? `${config.name} ` : ''}現状のまとめ`,
    '',
    `> ronten の状態から作った。${DATA_NOTICE}`,
    '',
    `作成：${stamp(opts.now)}`,
    '',
    [
      `有効な決まり ${facts.length}`,
      `確定した論点 ${settled.length}`,
      `未決の論点 ${undecided.length}${parked.length ? `（保留 ${parked.length} を含む）` : ''}`,
      `見直し中 ${reviewFacts.length + reviewing.length}`,
    ].join('・'),
    '',
  ];
  if (state.story) out.push('## あらすじ', '', nestHeadings(state.story.text.trim(), 2), '');

  if (facts.length || settled.length) {
    out.push('## 決まったこと', '');
    // 区分は設定の順。設定に無くなった区分は、そのあとに出てきた順
    for (const kind of [...new Set([...config.factKinds, ...facts.map((f) => f.kind)])]) {
      const mine = facts.filter((f) => f.kind === kind);
      if (mine.length) out.push(`### ${kind}`, '', ...mine.map((f) => factLine(f)), '');
    }
    if (settled.length) {
      out.push('### 確定した論点', '');
      for (const { issue } of settled)
        out.push(...settledIssue(state, issue, factsOfIssue(issue.id), config.internalParty));
    }
  }

  if (undecided.length) {
    out.push('## 決まっていないこと', '');
    for (const [label, list] of [
      ['進めている論点', moving],
      ['保留', parked],
    ] as const) {
      if (list.length === 0) continue;
      out.push(`### ${label}`, '');
      for (const { issue, progress } of list) out.push(...openIssue(state, issue, progress, config.internalParty));
    }
  }

  if (reviewFacts.length || reviewing.length) {
    out.push('## 見直し中', '');
    if (reviewFacts.length)
      out.push('### 決まり', '', ...reviewFacts.map(({ fact, at }) => reviewFactLine(state, fact, at)), '');
    if (reviewing.length) {
      out.push('### 論点', '');
      for (const { issue, progress } of reviewing) {
        const ids = factsOfIssue(issue.id);
        const conclusion = issue.conclusion ? clip(plainOf(issue.conclusion.text), 80) : '';
        out.push(
          `- ${issue.id} ${oneLine(issue.title)}：${progress.reviewReasons.join('・')}`,
          ...(conclusion ? [`  - 今の結論：${conclusion}`] : []),
          ...(ids.length ? [`  - 決まり：${ids.join('・')}`] : []),
        );
      }
      out.push('');
    }
  }
  return out.join('\n');
}
