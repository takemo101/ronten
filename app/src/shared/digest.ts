// AI が読む要約（Markdown）。順は docs/design.md「digest」の 9 節どおり。
// 画面の形（view）は作らない：段階・札は progress、資料・タグの件数は sources・tags から直接引く。
import { answerIndex, itemsOf, unexploredAnswers } from './answers';
import { byId } from './ids';
import { clip, issueLabel, PHASE_LABELS } from './labels';
import {
  AI_FLAGS,
  AUTO_FLAGS,
  type Config,
  type Evidence,
  FLAG_LABELS,
  type FlagType,
  type Issue,
  type Item,
  PHASES,
  type RoundRecord,
  type State,
  type ViewFlag,
} from './model';
import { DATA_NOTICE } from './notice';
import { autoFlagsOf, itemAutoFlags, type Progress, progressOf } from './progress';
import { openRequests } from './requests';
import { countSources } from './sources';
import { countTags } from './tags';
import { textLines } from './virtual';

export interface DigestOptions {
  readonly now: string;
  /** `pull` で受け取る、人の新しい往復 */
  readonly rounds?: readonly RoundRecord[];
}

const list = (lines: readonly string[]): string[] => (lines.length ? [...lines] : ['（なし）']);

/** 閉じていない論点の、確認事項・段階・機械の札 */
interface IssueDigest {
  readonly issue: Issue;
  readonly items: readonly Item[];
  readonly progress: Progress;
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
      const flagged = items.map((i) => ({ id: i.id, autoFlags: itemAutoFlags(i, answersByItem.get(i.id) ?? []) }));
      const autoFlags = autoFlagsOf(issue, { items: flagged, progress, staleDays: config.staleDays, now });
      return { issue, items, progress, autoFlags };
    });
}

export function buildDigest(state: State, config: Config, opts: DigestOptions): string {
  const issues = issueDigests(state, config, Date.parse(opts.now));
  const unassigned = itemsOf(state, null);
  const intakes = Object.values(state.intakes).sort(byId);
  const out: string[] = [`# ronten digest${config.name ? `：${config.name}` : ''}`, ''];

  // 1. データの注意
  out.push(`> ${DATA_NOTICE}`, '');

  // 2. 案件の注意と確認先
  out.push('## 案件の注意', '', config.notes.trim() || '（なし）', '', '## 確認先', '');
  for (const p of config.parties) out.push(`- ${p.name}${p.aliases.length ? `（別名：${p.aliases.join('・')}）` : ''}`);
  out.push(`- ${config.internalParty}（社内）`, '');

  // 3. ルール
  const rules = Object.values(state.rules).sort(byId);
  out.push('## ルール', '', '### 効いているルール（必ず守る）', '');
  out.push(
    ...list(
      rules.filter((r) => r.status === 'active').map((r) => `- ${r.id} ${r.text}${r.why ? `（理由：${r.why}）` : ''}`),
    ),
  );
  out.push('', '### 提案中のルール（人の承認待ち。まだ効いていない）', '');
  out.push(...list(rules.filter((r) => r.status === 'proposed').map((r) => `- ${r.id} ${r.text}`)), '');

  // 4. 人の新しい往復
  if (opts.rounds?.length) {
    out.push('## 人の新しい往復', '');
    for (const round of opts.rounds) {
      out.push(`### 往復 ${round.n}（${round.at}）`, '');
      if (round.message) out.push(`- 一言：「${round.message}」`);
      out.push(...round.changes.map((c) => `- ${c}`), '');
    }
  }

  // 5. あらすじ
  out.push('## あらすじ', '', state.story ? state.story.text : 'まだ無い。書く（write_story）', '');

  // 6. 件数
  const answers = Object.values(state.answers).sort(byId);
  const unexplored = unexploredAnswers(state);
  const unreadIntakes = intakes.filter((i) => !i.read);
  const evidence: Evidence[] = [
    ...Object.values(state.items).flatMap((i) => i.evidence),
    ...answers.flatMap((a) => (a.evidence ? [a.evidence] : [])),
    ...Object.values(state.issues)
      .filter((i) => i.status !== 'closed')
      .flatMap((i) => [...i.decided.flatMap((d) => d.evidence), ...(i.conclusion?.evidence ?? [])]),
  ];
  const flagCounts = new Map<FlagType, number>();
  for (const { issue, autoFlags } of issues)
    for (const f of [...issue.flags, ...autoFlags]) flagCounts.set(f.type, (flagCounts.get(f.type) ?? 0) + 1);
  const sources = countSources(state);
  out.push('## 件数', '');
  out.push(
    `- 資料：全 ${sources.total}（未読 ${sources.unread}・変わった ${sources.changed}・消えた ${sources.missing}）`,
    `- 取り込み：全 ${intakes.length}（未読 ${unreadIntakes.length}）`,
    `- 論点：${issues.length}（${PHASES.map((p) => `${PHASE_LABELS[p]} ${issues.filter((d) => d.progress.phase === p).length}`).join('・')}。保留 ${issues.filter((d) => d.issue.status === 'parked').length}）`,
    `- 深掘りしていない回答：${unexplored.length}`,
    `- 未分類の確認事項：${unassigned.length}`,
    `- 札：${[...AI_FLAGS, ...AUTO_FLAGS].map((t) => `${FLAG_LABELS[t]} ${flagCounts.get(t) ?? 0}`).join('・')}`,
    `- 照合していない根拠：${evidence.filter((e) => !e.verified).length}`,
    '',
  );

  // 7. AI の番
  out.push(
    '## AI の番',
    '',
    '### 人からの依頼（最優先。頼まれたことを論点に対して行い、answer_request で何を変えたかを返す。決める操作（確定・取り下げ・保留・ルールの承認）は人だけ）',
    '',
  );
  out.push(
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
  );
  out.push('', '### 未読の取り込み（next --path intake:T-… で読み、record_answer で振り分ける）', '');
  out.push(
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
  );
  out.push('', '### 深掘りしていない回答（派生の確認事項・論点を出すか、explore）', '');
  out.push(
    ...list(
      unexplored.map((a) => {
        const item = state.items[a.item];
        const where = item?.issue ? `・${item.issue}` : '・未分類';
        return `- ${a.id}（${a.item}「${clip(item?.text ?? '', 40)}」への回答${where}${a.from ? `・${a.from}` : ''}）：「${clip(a.text, 200)}」`;
      }),
    ),
  );
  out.push('', '### 見直し・結論待ちの論点', '');
  out.push(
    ...list(
      issues
        .filter((d) => d.issue.status === 'open' && (d.progress.phase === 'review' || d.progress.phase === 'ready'))
        .map(({ issue, progress, autoFlags }) => {
          const why = progress.phase === 'review' ? autoFlags.find((f) => f.type === 'review')?.note : undefined;
          return `- ${issueLabel(issue)}：${PHASE_LABELS[progress.phase]}${why ? `（${why}）` : ''}`;
        }),
    ),
  );
  out.push('', '### ひとことの無い論点（update_issue で gist を書く）', '');
  out.push(...list(issues.filter((d) => !d.issue.gist.trim()).map((d) => `- ${issueLabel(d.issue)}`)));
  out.push('', '### 却下された結論', '');
  out.push(
    ...list(
      issues
        .map((d) => d.issue)
        .filter((i) => i.conclusion?.state === 'rejected')
        .map(
          (i) =>
            `- ${issueLabel(i)}：「${clip(i.conclusion?.text ?? '', 60)}」${i.conclusion?.reason ? `（理由：${i.conclusion.reason}）` : ''}`,
        ),
    ),
  );
  // 人が「こうしてほしい」と書き直しを頼んだ質問の案（理由を読んで draft を書き直す）
  out.push('', '### 書き直しを頼まれた質問の案（理由に沿って draft を書き直す）', '');
  out.push(
    ...list(
      issues
        .filter((d) => d.issue.status === 'open')
        .flatMap(({ issue, items }) =>
          items
            .filter((it) => (it.status === 'open' || it.status === 'asking') && it.draft?.state === 'rejected')
            .map(
              (it) =>
                `- ${it.id}（${issueLabel(issue)}${it.party ? `・${it.party}` : ''}）：前の案「${clip(it.draft?.text ?? '', 80)}」${
                  it.draft?.reason ? `（こうしてほしい：${it.draft.reason}）` : '（理由なし）'
                }`,
            ),
        ),
    ),
  );
  // 人が選んだ質問（点）を、相手に自然に聞く 1 通の文にする（番号の羅列にしない）
  out.push('', '### 相手に出す文を書く（write_letter。選ばれた点を 1 通の自然な文に）', '');
  out.push(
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
  );
  out.push('', '### AI の番の論点（次の一手）', '');
  out.push(
    ...list(issues.filter((d) => d.progress.turn === 'ai').map((d) => `- ${issueLabel(d.issue)}：${d.progress.next}`)),
    '',
  );

  // 8. 手当てが要る論点と未分類の確認事項
  const needs = issues.filter((d) => d.issue.flags.length > 0 || d.autoFlags.length > 0);
  out.push('## 手当てが要る論点', '');
  if (needs.length === 0 && unassigned.length === 0) out.push('（なし）');
  for (const { issue, autoFlags } of needs) {
    const marks = [...issue.flags, ...autoFlags].map(
      (f) => `${FLAG_LABELS[f.type]}${f.note ? `（${clip(f.note, 30)}）` : ''}`,
    );
    out.push(`- ${issueLabel(issue)}：${marks.join('・')}`);
  }
  for (const item of unassigned) out.push(`- ${item.id}（未分類）「${clip(item.text)}」`);
  out.push('');

  // 9. タグ
  out.push('## タグ（新しく作る前に、今あるタグを使う）', '');
  out.push(...list(countTags(state).map((t) => `- ${t.name}（論点 ${t.issues}・確認事項 ${t.items}）`)), '');
  return out.join('\n');
}
