// ナレッジの書き出し：段階が確定・見直しの論点を、1 論点 1 ファイル（I-003.md）と目次（index.md）に。
// 読み手は人とほかの AI・ノートの道具。関連は [[I-003]] の形。メモは入れない（照合していない覚え書き）。論点の今効いている決まりも添える。

import { answersOf, itemsOf } from '../answers';
import { agreedLabel, liveFacts } from '../facts';
import { byId } from '../ids';
import { clip, LINK_LABELS, PHASE_LABELS, STATUS_LABELS, VIA_LABELS } from '../labels';
import { linkIndex } from '../links';
import type { Config, Evidence, Fact, Issue, Phase, State, ViewLink } from '../model';
import { isKnowledgePhase, progressOf } from '../progress';
import { tagKey } from '../tags';

export interface KnowledgeFile {
  /** `I-003.md`・`index.md` */
  readonly path: string;
  readonly text: string;
}

const wiki = (id: string): string => `[[${id}]]`;

/**
 * Markdown の見出し（`# …`）を、置く節（深さ depth）より深くする（コードの囲みの中は触らない）。
 * 結論の文の中の見出しが、ファイルの `#` の題や `## 結論` とぶつからないように
 */
function nestHeadings(markdown: string, depth: number): string {
  let fenced = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/u.test(line)) fenced = !fenced;
      const m = fenced ? null : /^(#{1,6})(\s)/u.exec(line);
      return m?.[1] ? `${'#'.repeat(Math.min(6, m[1].length + depth))}${line.slice(m[1].length)}` : line;
    })
    .join('\n');
}

/** 根拠の 1 行：資料のパスと行・引用 */
function evidenceLine(e: Evidence): string {
  const where = e.lines ? `${e.path} L${e.lines[0]}${e.lines[1] !== e.lines[0] ? `-${e.lines[1]}` : ''}` : e.path;
  return `- \`${where}\`：「${clip(e.quote, 200)}」${e.verified ? '' : '（照合していない）'}${e.outdated ? '（資料の今の版に無い）' : ''}`;
}

function issueFile(
  state: State,
  issue: Issue,
  phase: Phase,
  reasons: readonly string[],
  links: ReadonlyMap<string, readonly ViewLink[]>,
  facts: readonly Fact[],
): string {
  const c = issue.conclusion;
  const out: string[] = [
    '---',
    `id: ${issue.id}`,
    // YAML の二重引用符の文字列は JSON の文字列と同じ書き方で読める
    `title: ${JSON.stringify(issue.title)}`,
    `tags: ${JSON.stringify(issue.tags)}`,
    `phase: ${phase}`,
    '---',
    '',
    `# ${issue.title}`,
    '',
  ];
  if (issue.gist) out.push(`> ${issue.gist}`, '');
  if (phase === 'review') out.push(`**${PHASE_LABELS.review}**：${reasons.join('・')}`, '');
  if (c) {
    // 結論・理由は Markdown（要点・箇条書き・表）。中の見出しは、置く節より深くする
    out.push('## 結論', '', nestHeadings(c.text, 2), '');
    if (c.why) out.push('### 理由', '', nestHeadings(c.why, 3), '');
    if (c.premises.length) {
      out.push('### 前提', '');
      for (const id of c.premises) {
        const premise = state.issues[id];
        out.push(`- ${wiki(id)}${premise ? ` ${premise.title}` : ''}`);
      }
      out.push('');
    }
    if (c.risks.length) out.push('### 残るリスク', '', ...c.risks.map((r) => `- ${r}`), '');
  }
  if (facts.length)
    out.push(
      '## 決まり',
      '',
      ...facts.map((f) => `- ${f.id} ${f.text}（${f.kind}・${agreedLabel(f)}${f.ext ? `・${f.ext}` : ''}）`),
      '',
    );
  if (issue.decided.length) out.push('## わかっていること', '', ...issue.decided.map((d) => `- ${d.text}`), '');

  const items = itemsOf(state, issue.id);
  const evidence = [...(c?.evidence ?? []), ...issue.decided.flatMap((d) => d.evidence)];
  if (evidence.length) out.push('## 根拠', '', ...evidence.map(evidenceLine), '');

  if (items.length) {
    out.push('## 問いと回答の流れ', '');
    for (const item of items) {
      out.push(`- ${item.id} ${item.text}（${STATUS_LABELS[item.status]}${item.party ? `・${item.party}` : ''}）`);
      for (const a of answersOf(state, item.id)) {
        const who = [VIA_LABELS[a.via], a.from, a.at].filter(Boolean).join('・');
        out.push(`  - ${a.id}（${who}）：「${a.text.replace(/\s+/gu, ' ').trim()}」`);
        for (const derived of Object.values(state.items)
          .filter((i) => i.from === a.id)
          .sort(byId))
          out.push(
            `    - → ${derived.id} ${derived.text}${derived.issue && derived.issue !== issue.id ? `（${wiki(derived.issue)}）` : ''}`,
          );
        for (const derived of Object.values(state.issues)
          .filter((i) => i.from === a.id && i.status !== 'closed')
          .sort(byId))
          out.push(`    - → ${wiki(derived.id)} ${derived.title}`);
      }
    }
    out.push('');
  }

  const related = links.get(issue.id) ?? [];
  if (related.length) {
    out.push('## 関連', '');
    for (const link of related)
      out.push(
        `- ${LINK_LABELS[link.type]}${link.dir === 'out' ? '→' : '←'} ${wiki(link.issue)} ${link.title}${link.note ? `：${link.note}` : ''}`,
      );
    out.push('');
  }
  return out.join('\n');
}

export function buildKnowledge(state: State, config: Config): KnowledgeFile[] {
  const links = linkIndex(state);
  const live = liveFacts(state);
  const settled = Object.values(state.issues)
    .filter((i) => i.status !== 'closed')
    .sort(byId)
    .flatMap((issue) => {
      const p = progressOf(state, issue);
      return isKnowledgePhase(p.phase) ? [{ issue, phase: p.phase, reasons: p.reviewReasons }] : [];
    });
  const files: KnowledgeFile[] = settled.map(({ issue, phase, reasons }) => ({
    path: `${issue.id}.md`,
    text: issueFile(
      state,
      issue,
      phase,
      reasons,
      links,
      live.filter((f) => f.issue === issue.id),
    ),
  }));

  // 目次：タグごとの一覧（鍵でまとめ、表示は最初の形）。タグの無い論点は最後に
  const byTag = new Map<string, { name: string; lines: string[] }>();
  const untagged: string[] = [];
  for (const { issue, phase } of settled) {
    const line = `- ${wiki(issue.id)} ${issue.title}（${PHASE_LABELS[phase]}）`;
    if (issue.tags.length === 0) untagged.push(line);
    for (const tag of issue.tags) {
      const key = tagKey(tag);
      const entry = byTag.get(key) ?? { name: tag, lines: [] };
      entry.lines.push(line);
      byTag.set(key, entry);
    }
  }
  const index: string[] = [`# ナレッジ${config.name ? `：${config.name}` : ''}`, ''];
  if (settled.length === 0) index.push('（確定した結論はまだありません）', '');
  for (const [, { name, lines }] of [...byTag].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    index.push(`## ${name}`, '', ...lines, '');
  if (untagged.length) index.push('## タグなし', '', ...untagged, '');
  files.push({ path: 'index.md', text: index.join('\n') });
  return files;
}
