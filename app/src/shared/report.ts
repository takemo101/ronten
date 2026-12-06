// 現状のまとめ（report）：決まったことと決まっていないことを、状態から機械的に組む 1 つの Markdown。読み手は 2 つ：
// - ai（CLI の `report`）：それを土台に何かを作る AI。データの注意を頭に置き、ID を文に残す（AI がたどれるように）。
// - people（画面のコピー・保存。`GET /api/report`）：そのまま人に送る版。AI 向けの注意・本人あての文（あらすじの「次：」の行・
//   「あなた」の文・次の一手）・内部の ID を除き、文の中の ID は題・文の頭に読み替える（外部の番号 ext は人が使う番号なので残す）。
// メモ・notes・札・取り消した返事・却下した候補・置き換え済みの決まり・AI への依頼は、どちらにも入れない（決まったことと、決まっていない
// ことだけ）。空の節は出さない。順と中身は docs/design.md「現状のまとめ」。
import { liveItems, withdrawnRepliesIn, withdrawnReplyOf } from './answers';
import { agreedLabel, liveFacts, openConflicts, reviewIndex } from './facts';
import {
  ANSWER_ID,
  ANSWER_REF,
  byId,
  FACT_ID,
  ID_IN_TEXT,
  INTAKE_ID,
  INTAKE_REF,
  ISSUE_ID,
  ISSUE_IN_PARENS,
  type IssueId,
  ITEM_ID,
  LETTER_ID,
  RULE_ID,
} from './ids';
import { clip, isWide, PHASE_LABELS, TURN_LABELS } from './labels';
import { nestHeadings, plainOf } from './markdown';
import type { Config, Evidence, Fact, Issue, State } from './model';
import { DATA_NOTICE } from './notice';
import { type Progress, progressOf } from './progress';
import { isPending } from './sending';
import { parseVirtualPath } from './virtual';

/** まとめの読み手：人に送る（people）か、AI が読む（ai） */
export type ReportAudience = 'people' | 'ai';

export interface ReportOptions {
  /** 作った時刻（ISO） */
  readonly now: string;
  readonly audience: ReportAudience;
}

/** 組むときに持ち回るもの（状態・設定・読み手が人か） */
interface Ctx {
  readonly state: State;
  readonly config: Config;
  readonly people: boolean;
}

/** 作った日時（その場所の時刻。`2026-12-05 10:39`） */
function stamp(iso: string): string {
  const d = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const oneLine = (s: string): string => s.replace(/\s+/gu, ' ').trim();

/** ID の、人が読む言い方（題・文の頭）。見つからなければ null */
function idWords(state: State, id: string): string | null {
  const quote = (s: string | undefined): string | null => (s ? `「${clip(s, 30)}」` : null);
  if (ISSUE_ID.test(id)) return quote(state.issues[id]?.title);
  if (ITEM_ID.test(id)) return quote(state.items[id]?.text);
  if (ANSWER_ID.test(id)) {
    const item = state.items[state.answers[id]?.item ?? ''];
    return item ? `「${clip(item.text, 30)}」への返事` : null;
  }
  if (FACT_ID.test(id)) return quote(state.facts[id]?.text);
  if (LETTER_ID.test(id)) {
    const letter = state.letters[id];
    return letter ? `${letter.party}への文` : null;
  }
  if (INTAKE_ID.test(id)) {
    const label = state.intakes[id]?.label.trim();
    return label ? `取り込み「${clip(label, 30)}」` : '取り込んだ文';
  }
  if (RULE_ID.test(id)) return quote(state.rules[id]?.text);
  return null;
}

/**
 * ID（とすぐ後に書いた「題」）と、前後の半角の空白 1 つ。題もまとめて読み替え（同じ題が 2 度並ばないように）、
 * 日本語の文字との間の空白は詰める（「は I-001 で」→「は「題」で」）
 */
const ID_WITH_TITLE = new RegExp(`( ?)${ID_IN_TEXT.source}(「[^」]*」)?( ?)`, 'gu');

/** 文の中の ID を人が読む言い方にする（people のときだけ。ai は文のまま）。題のすぐ後の「（I-003）」は括弧ごと外す */
function say(ctx: Ctx, text: string): string {
  if (!ctx.people) return text;
  return text
    .replace(ANSWER_REF, (_, id: string) => id)
    .replace(INTAKE_REF, (_, id: string) => id)
    .replace(ISSUE_IN_PARENS, (whole, id: string, at: number, all: string) => {
      const title = ctx.state.issues[id]?.title;
      return title && all.slice(0, at).endsWith(title) ? '' : whole;
    })
    .replace(
      ID_WITH_TITLE,
      (whole, pre: string, id: string, written: string | undefined, post: string, at: number, all: string) => {
        const words = written ?? idWords(ctx.state, id);
        if (words === null) return whole;
        const before = isWide(all[at - 1]) ? '' : pre;
        const after = isWide(all[at + whole.length]) ? '' : post;
        return `${before}${words}${after}`;
      },
    );
}

/** 行の頭の ID（ai は「D-0001 」、people は出さない） */
const idHead = (ctx: Ctx, id: string): string => (ctx.people ? '' : `${id} `);

/**
 * 人に送るあらすじ：「次：」の行と、本人あての文（「あなた」を含む文）を除く（次の一手は本人のためのもの。読み手には要らない）
 */
function storyForPeople(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*次[：:]/u.test(line))
    .map((line) => (line.match(/[^。]*(?:。|$)/gu) ?? []).filter((s) => !s.includes('あなた')).join(''))
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

/** 根拠の短い 1 行。取り消した返事を引くものは出さない（undefined） */
function evidenceLine(ctx: Ctx, e: Evidence): string | undefined {
  const { state } = ctx;
  if (withdrawnReplyOf(state, e.path)) return undefined;
  const quote = `「${clip(e.quote, 60)}」${e.outdated ? '（資料の今の版に無い）' : ''}`;
  const virtual = parseVirtualPath(e.path);
  if (virtual?.kind === 'answer') {
    const answer = state.answers[virtual.id];
    const who = answer?.from ?? (answer ? state.items[answer.item]?.party : null) ?? null;
    const whose = who ? `${who}の回答` : '回答';
    return ctx.people ? `- ${whose}：${quote}` : `- ${virtual.id}（${whose}）：${quote}`;
  }
  if (virtual?.kind === 'intake') {
    const label = state.intakes[virtual.id]?.label;
    if (ctx.people) return `- ${label ? `取り込み「${oneLine(label)}」` : '取り込んだ文'}：${quote}`;
    return `- ${virtual.id}${label ? `（${oneLine(label)}）` : ''}：${quote}`;
  }
  const lines = e.lines ? ` L${e.lines[0]}${e.lines[1] !== e.lines[0] ? `-${e.lines[1]}` : ''}` : '';
  return `- \`${e.path}\`${lines}：${quote}`;
}

/**
 * 決まりの 1 行：`- D-0001 文（合意：発注元 2026-03-10・REQ-0006・I-001）`。区分の見出しの外では区分も添える。
 * people は ID を出さず、論点は題（`「請求の締め日」`）
 */
function factLine(ctx: Ctx, fact: Fact, withKind = false): string {
  const issue = fact.issue ? (ctx.people ? idWords(ctx.state, fact.issue) : fact.issue) : null;
  const notes = [
    ...(withKind ? [fact.kind] : []),
    `合意：${agreedLabel(fact)}${fact.agreedAt ? ` ${fact.agreedAt}` : ''}`,
    ...(fact.ext ? [fact.ext] : []),
    ...(issue ? [issue] : []),
  ];
  return `- ${idHead(ctx, fact.id)}${oneLine(fact.text)}（${notes.join('・')}）`;
}

/** ラベルと、その下の Markdown の文（見出しは depth より深くする） */
const block = (label: string, markdown: string, depth: number): string[] =>
  markdown.trim() ? [`**${label}**`, '', nestHeadings(markdown.trim(), depth), ''] : [];

const bullets = (label: string, lines: readonly string[]): string[] =>
  lines.length ? [`**${label}**`, '', ...lines, ''] : [];

/** 論点の見出し（ai は ID つき） */
const issueHeading = (ctx: Ctx, issue: Issue): string => `#### ${idHead(ctx, issue.id)}${oneLine(issue.title)}`;

/** 待っている質問：未決で削除していない確認事項（やめた・答えあり・決着は出さない） */
function waitingLines(ctx: Ctx, issue: Issue): string[] {
  const internal = ctx.config.internalParty;
  return liveItems(ctx.state)
    .filter((i) => i.issue === issue.id && isPending(i.status) && !i.hidden)
    .sort(byId)
    .map((i) => {
      const sent =
        i.party === internal
          ? '社内で決める'
          : i.askedAt
            ? `送った ${i.askedAt.slice(0, 10)}`
            : ctx.people
              ? 'まだ送っていない'
              : '未送';
      return `- ${idHead(ctx, i.id)}${oneLine(i.text)}（${i.party ?? '確認先なし'}・${sent}）`;
    });
}

/** 確定した論点：題・結論・理由・前提・残るリスク・確定のあとに聞いている質問・その論点の決まりの ID（ai だけ）・根拠 */
function settledIssue(ctx: Ctx, issue: Issue, facts: readonly string[]): string[] {
  const c = issue.conclusion;
  if (c === null) return [];
  const premises = c.premises.map((id) => {
    const p = ctx.state.issues[id];
    return `- ${idHead(ctx, id)}${p ? oneLine(p.title) : ''}`.trimEnd();
  });
  const evidence = c.evidence.flatMap((e) => evidenceLine(ctx, e) ?? []);
  return [
    issueHeading(ctx, issue),
    '',
    nestHeadings(say(ctx, c.text.trim()), 4),
    '',
    ...block('理由', say(ctx, c.why), 4),
    ...bullets('前提', premises),
    ...bullets(
      '残るリスク',
      c.risks.map((r) => `- ${oneLine(say(ctx, r))}`),
    ),
    ...bullets('確定のあとに聞いていること', waitingLines(ctx, issue)),
    ...(facts.length && !ctx.people ? [`**決まり**：${facts.join('・')}`, ''] : []),
    ...bullets('根拠', evidence),
  ];
}

/**
 * 今の状態の 1 行。ai は画面と同じ言葉（段階。だれの番：次の一手）。people は本人あての次の一手を出さず、
 * 読み手に分かる言い方（保留中・結論の案が出ている・〈相手〉の返事を待つ・検討中）
 */
function nowLine(ctx: Ctx, issue: Issue, progress: Progress): string {
  if (issue.status === 'parked') return '保留中';
  if (!ctx.people) return `${PHASE_LABELS[progress.phase]}。${TURN_LABELS[progress.turn]}：${progress.next}`;
  if (progress.phase === 'proposed') return '結論の案が出ている（未確定）';
  return progress.turn === 'them' ? progress.next : '検討中';
}

/** 決まっていない論点：題・ひとこと・今の状態・わかっていること・案（未確定）とその行・待っている質問・残るリスク */
function openIssue(ctx: Ctx, issue: Issue, progress: Progress): string[] {
  const known = issue.decided
    .filter((d) => withdrawnRepliesIn(ctx.state, d.evidence).length === 0)
    .map((d) => `- ${oneLine(say(ctx, d.text))}`);
  const draft = issue.conclusion?.state === 'proposed' ? issue.conclusion : null;
  const rows = (draft?.facts ?? []).flatMap((id) => {
    const fact = ctx.state.facts[id];
    return fact?.status === 'draft' ? [factLine(ctx, fact, true)] : [];
  });
  return [
    issueHeading(ctx, issue),
    '',
    ...(issue.gist ? [`問い：${oneLine(say(ctx, issue.gist))}`, ''] : []),
    `今：${nowLine(ctx, issue, progress)}`,
    '',
    ...bullets('わかっていること', known),
    ...(draft ? block('案（未確定）', say(ctx, draft.text), 4) : []),
    ...bullets('案の決まったこと（確定すると有効）', rows),
    ...bullets('待っている質問', waitingLines(ctx, issue)),
    ...bullets(
      '残るリスク',
      (draft?.risks ?? []).map((r) => `- ${oneLine(say(ctx, r))}`),
    ),
  ];
}

/** 見直し中の決まりの 1 行：どの論点で決めるかと、その食い違い（何と何か・何とぶつかったか） */
function reviewFactLine(ctx: Ctx, fact: Fact, at: IssueId): string {
  const { state } = ctx;
  const issue = state.issues[at];
  const conflict = issue ? openConflicts(issue).find((c) => c.facts.includes(fact.id)) : undefined;
  const others = conflict ? conflict.facts.filter((id) => id !== fact.id) : [];
  const by = ctx.people
    ? conflict?.answer
      ? '新しい回答とぶつかった'
      : conflict?.fact
        ? '新しい決まりの候補とぶつかった'
        : others.length > 0
          ? 'ほかの決まりとぶつかった'
          : '資料とぶつかった'
    : conflict?.answer
      ? `ぶつかった回答 ${conflict.answer}`
      : conflict?.fact
        ? `ぶつかった候補 ${conflict.fact}`
        : others.length > 0
          ? `ぶつかった決まり ${others.join('・')}`
          : '資料とぶつかった';
  const why = conflict?.note ? `${oneLine(say(ctx, conflict.note))}（${by}）` : by;
  const where = ctx.people ? (idWords(state, at) ?? 'その論点') : `${at}${issue ? ` ${oneLine(issue.title)}` : ''}`;
  return `${factLine(ctx, fact, true)} → ${where}${ctx.people ? '' : ' '}で決める：${why}`;
}

/**
 * 現状のまとめ（Markdown）。1 題と概要 → 2 決まったこと（区分ごとの決まり・確定した論点）→ 3 決まっていないこと
 * （進めている論点・保留）→ 4 見直し中（決まり・論点）。空の節は出さない。`audience` で読み手を選ぶ（頭の説明）
 */
export function buildReport(state: State, config: Config, opts: ReportOptions): string {
  const ctx: Ctx = { state, config, people: opts.audience === 'people' };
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
  // 論点の有効な決まりの ID（見直し中は印を付ける。ai だけが使う）
  const factsOfIssue = (id: string): string[] =>
    live.flatMap((f) => (f.issue === id ? [review.has(f.id) ? `${f.id}（見直し中）` : f.id] : []));

  const out: string[] = [
    `# ${config.name ? `${config.name} ` : ''}現状のまとめ`,
    '',
    ...(ctx.people ? [] : [`> ronten の状態から作った。${DATA_NOTICE}`, '']),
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
  const story = state.story ? (ctx.people ? say(ctx, storyForPeople(state.story.text)) : state.story.text.trim()) : '';
  if (story) out.push('## あらすじ', '', nestHeadings(story, 2), '');

  if (facts.length || settled.length) {
    out.push('## 決まったこと', '');
    // 区分は設定の順。設定に無くなった区分は、そのあとに出てきた順
    for (const kind of [...new Set([...config.factKinds, ...facts.map((f) => f.kind)])]) {
      const mine = facts.filter((f) => f.kind === kind);
      if (mine.length) out.push(`### ${kind}`, '', ...mine.map((f) => factLine(ctx, f)), '');
    }
    if (settled.length) {
      out.push('### 確定した論点', '');
      for (const { issue } of settled) out.push(...settledIssue(ctx, issue, factsOfIssue(issue.id)));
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
      for (const { issue, progress } of list) out.push(...openIssue(ctx, issue, progress));
    }
  }

  if (reviewFacts.length || reviewing.length) {
    out.push('## 見直し中', '');
    if (reviewFacts.length)
      out.push('### 決まり', '', ...reviewFacts.map(({ fact, at }) => reviewFactLine(ctx, fact, at)), '');
    if (reviewing.length) {
      out.push('### 論点', '');
      for (const { issue, progress } of reviewing) {
        const ids = factsOfIssue(issue.id);
        const conclusion = issue.conclusion ? clip(say(ctx, plainOf(issue.conclusion.text)), 80) : '';
        out.push(
          `- ${idHead(ctx, issue.id)}${oneLine(issue.title)}：${say(ctx, progress.reviewReasons.join('・'))}`,
          ...(conclusion ? [`  - 今の結論：${conclusion}`] : []),
          ...(ids.length && !ctx.people ? [`  - 決まり：${ids.join('・')}`] : []),
        );
      }
      out.push('');
    }
  }
  return out.join('\n');
}
