// 案件のまとめ（要件定義書）の Markdown の描き方。組んだ RequirementsDoc を描くだけで、何を載せるか（読み手ごとの判定）は report.ts。
// AI が読む版は、先頭にデータの注意を置き、見出しと行に ID を添える。
import { nestHeadings } from './markdown';
import type { ReportAudience, ReportOpen, ReportRequirement, RequirementsDoc } from './model';
import { DATA_NOTICE } from './notice';

const AUDIENCE_LABELS: Readonly<Record<ReportAudience, string>> = {
  team: '社内向け',
  client: '客先提出版',
  ai: '社内向け',
};

const OPEN_LABELS: Readonly<Record<ReportOpen['state'], string>> = {
  proposed: '結論の案があり確認待ち',
  none: '結論がまだ',
  review: '確定のあとに決定が変わった（見直し）',
};

/** 表のセル：区切りと改行を外す */
const cell = (s: string): string => s.replace(/\|/gu, '\\|').replace(/\s*\n\s*/gu, ' ');

function requirementTable(rows: readonly ReportRequirement[], ids: boolean): string[] {
  return [
    '| 番号 | 要件 | 区分 | 合意 | 確定日 | 出どころ |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.label}${ids ? `（${r.decision}）` : ''} | ${cell(r.text)} | ${r.kind} | ${cell(r.agreed.join('、'))} | ${r.at ?? ''} | ${cell(r.source ?? '')} |`,
    ),
  ];
}

/** 要件定義書を Markdown に描く。AI の版は先頭にデータの注意を置き、見出しと行に ID を添える */
export function renderReport(doc: RequirementsDoc): string {
  const ids = doc.audience === 'ai';
  const id = (s: string): string => (ids ? `（${s}）` : '');
  const or = (lines: readonly string[]): string[] => (lines.length ? [...lines] : ['（なし）']);
  const out: string[] = [
    ...(ids ? [`> ${DATA_NOTICE}`, ''] : []),
    `# ${doc.title} 要件定義書（${AUDIENCE_LABELS[doc.audience]}）`,
    '',
    `作成：${doc.generatedAt.slice(0, 10)}`,
    '',
    '## 1. 概要',
    '',
    doc.overview === null ? '（まだありません）' : nestHeadings(doc.overview, 2),
    '',
    '## 2. 関係者',
    '',
    '| 名前 | 所属 | 役割 | 決裁者 |',
    '|---|---|---|---|',
    ...doc.people.map((p) => `| ${cell(p.name)} | ${cell(p.org)} | ${cell(p.role)} | ${p.decider ? '決裁者' : ''} |`),
    '',
    '## 3. 要件',
  ];
  if (doc.chapters.length === 0) out.push('', '（なし）');
  doc.chapters.forEach((chapter, i) => {
    out.push('', `### 3.${i + 1} ${chapter.name}`);
    for (const issue of chapter.issues) {
      out.push('', `#### ${issue.title}${id(issue.issue)}`);
      if (issue.conclusion !== null) out.push('', nestHeadings(issue.conclusion, 4));
      if (issue.requirements.length) out.push('', ...requirementTable(issue.requirements, ids));
    }
  });
  out.push(
    '',
    '## 4. 次期・対象外',
    '',
    ...(doc.later.length ? requirementTable(doc.later, ids) : ['（なし）']),
    '',
    '## 5. 未決事項',
    '',
    ...or(
      doc.open.flatMap((o) => [
        `- ${o.title}${id(o.issue)}：${OPEN_LABELS[o.state]}`,
        ...o.waiting.map(
          (w) =>
            `  - 返事待ち：${w.source}${id(w.thread)}${w.with.length ? `（${w.with.join('、')}）` : ''}${w.since ? ` ${w.since.slice(0, 10)} から` : ''}${w.asked ? `「${cell(w.asked)}」` : ''}`,
        ),
      ]),
    ),
    '',
    '## 6. 変更の記録',
    '',
    ...or(
      doc.changes.map(
        (c) =>
          `- ${c.from.label}${id(c.from.decision)}「${cell(c.from.text)}」→ ${c.to.label}${id(c.to.decision)}「${cell(c.to.text)}」`,
      ),
    ),
  );
  return `${out.join('\n')}\n`;
}
