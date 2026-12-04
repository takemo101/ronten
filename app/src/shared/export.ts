// 相手に出す質問の下書き。確認先がその名前の、まだ送っていない（askedAt が無い）未決の確認事項のうち承認済みの質問の案と、OK 済みの相手に出す文（L-）を、論点ごとに。
// 背景・根拠・メモ・札・結論・notes は出さない（社内の文。設計原則 F）。
import { byId, type ItemId, idNumber } from './ids';
import type { Config, State } from './model';
import { isNotSent, unsentFor } from './sending';

export type ExportFormat = 'md' | 'csv';

export interface ExportResult {
  readonly party: string;
  readonly count: number;
  readonly text: string;
}

interface Row {
  /** 未分類は空 */
  readonly issueId: string;
  readonly issueTitle: string;
  readonly itemId: ItemId;
  /** 相手の道具の参照（元の質問） */
  readonly ext: string;
  readonly question: string;
}

const csvCell = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** 相手に出す質問の 1 行（「〈文〉（K-0012）（元の質問：BL-12）」）。画面で 1 つだけコピーするときも同じ文 */
export const questionLine = (text: string, itemId: string, ext: string | null): string =>
  `${text}（${itemId}）${ext ? `（元の質問：${ext}）` : ''}`;

/**
 * `party` はそろえた（正式な）名前。承認済みで、まだ相手に送っていない（`askedAt` が null）質問と、
 * OK 済みでまだ送っていない「相手に出す文」（L-…）。保留・閉じた論点のものは出さない。未分類は最後に。
 * md は、文はそのまま（入れた質問の ID を添える）。csv は台帳に貼るため、文に入れた質問も 1 点 1 行にする
 */
export function buildExport(state: State, config: Config, party: string, format: ExportFormat): ExportResult {
  const rows: Row[] = [];
  const unassigned: Row[] = [];
  const { items: singles, letters } = unsentFor(state, party, config.internalParty);
  const inLetter = new Set(letters.flatMap((l) => l.items));
  // csv は台帳に貼るため、OK 済みの文に入れた質問も 1 点 1 行にする（その確認先の、承認済みでまだ送っていない点だけ）
  const letterItems = [...inLetter].flatMap((id) => {
    const item = state.items[id];
    return item?.party === party && isNotSent(item) && item.draft?.state === 'approved' ? [item] : [];
  });
  for (const item of [...singles, ...letterItems].sort(byId)) {
    const issue = item.issue === null ? null : state.issues[item.issue];
    if (issue === undefined || (issue !== null && issue.status !== 'open')) continue;
    const row: Row = {
      issueId: issue?.id ?? '',
      issueTitle: issue?.title ?? '未分類',
      itemId: item.id,
      ext: item.ext ?? '',
      question: item.draft?.text ?? item.text,
    };
    (issue ? rows : unassigned).push(row);
  }
  // 論点の順に並べる（同じ論点の中は確認事項の ID の順。sort は安定）
  rows.sort((a, b) => idNumber(a.issueId) - idNumber(b.issueId));
  rows.push(...unassigned);

  if (format === 'csv') {
    const lines = [
      ['論点', '論点の題', '確認事項', '元の質問', '質問'],
      ...rows.map((r) => [r.issueId, r.issueTitle, r.itemId, r.ext, r.question]),
    ];
    return { party, count: rows.length, text: `${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n` };
  }
  const out: string[] = [`# ${party} へのご確認${config.name ? `（${config.name}）` : ''}`, ''];
  const single = rows.filter((r) => !inLetter.has(r.itemId));
  // 論点ごとに：相手に出す文（そのまま）→ 1 点ずつの質問（番号つき）
  // 論点の番号の順（未分類は最後）
  const issueIds = [...new Set([...letters.map((l) => l.issue), ...single.map((r) => r.issueId)])].sort(
    (a, b) => (a ? idNumber(a) : Number.POSITIVE_INFINITY) - (b ? idNumber(b) : Number.POSITIVE_INFINITY),
  );
  for (const issueId of issueIds) {
    const issue = issueId ? state.issues[issueId] : null;
    out.push(issue ? `## ${issue.title}（${issue.id}）` : '## 未分類', '');
    for (const l of letters.filter((x) => x.issue === issueId))
      out.push(l.text, '', `（確認事項：${l.items.join('・')}）`, '');
    const mine = single.filter((r) => r.issueId === issueId);
    mine.forEach((r, i) => {
      out.push(`${i + 1}. ${questionLine(r.question, r.itemId, r.ext)}`);
    });
    if (mine.length) out.push('');
  }
  const count = letters.length + single.length;
  if (count === 0) out.push('（承認済みの質問はありません）', '');
  return { party, count, text: out.join('\n') };
}
