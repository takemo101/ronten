import { describe, expect, test } from 'vitest';
import {
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  buildKnowledge,
  buildRecall,
  humanOpSchema,
  type Result,
  recall,
  type State,
} from '../../src/shared';
import { humanCtx, memoryCtx, stateWithSources, testConfig } from '../support/memory';

const config = testConfig();
const docs = {
  'spec.md': ['請求は月末締めで翌月払い。', '口座振替は毎月 27 日に引き落とす。', '解約は 30 日前までに申し出る。'],
};

function value<T>(r: Result<T, string>): T {
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

const ai = (s: State, raw: unknown[]): State =>
  value(applyAiOps(s, applyInputSchema.parse({ ops: raw }).ops, memoryCtx(docs))).state;
const person = (s: State, raw: unknown): State => value(applyHumanOp(s, humanOpSchema.parse(raw), humanCtx())).state;

const conclude = (issue: string, text: string, quote: string) => ({
  op: 'propose_conclusion',
  issue,
  text,
  why: '資料のとおり',
  evidence: [{ path: 'spec.md', quote }],
});

/** I-001 口座振替（確定）・I-002 口座振替の古い案（I-003 に置き換えられた・確定）・I-003 口座振替の日（確定）・I-004 解約（未着手） */
function knowledge(): State {
  let s = ai(stateWithSources(['spec.md']), [
    { op: 'add_issue', title: '口座振替の引き落とし', gist: '口座振替をいつ引き落とすか', tags: ['請求'] },
    { op: 'add_issue', title: '口座振替の引き落とし（旧）', gist: '口座振替の古い取り決め' },
    { op: 'add_issue', title: '振替日の変更', gist: '引き落とし日を動かすか' },
    { op: 'add_issue', title: '解約の期限', gist: '解約の申し出の期限' },
    conclude('I-001', '口座振替は毎月 27 日に引き落とす', '毎月 27 日に引き落とす'),
    conclude('I-002', '口座振替は月末に引き落とす', '月末締め'),
    conclude('I-003', '引き落とし日は動かさない', '毎月 27 日'),
    { op: 'link', issue: 'I-003', to: 'I-002', type: 'supersedes', note: '旧い取り決めを置き換えた' },
  ]);
  for (const id of ['I-001', 'I-002', 'I-003']) s = person(s, { op: 'approve_conclusion', issue: id });
  s = person(s, { op: 'memo', issue: 'I-001', text: '社内の覚え書き：担当は経理' });
  return s;
}

describe('recall', () => {
  test('近い確定の論点を上に出し、置き換えられた論点は下げる', () => {
    const hits = value(recall(knowledge(), { query: '口座振替の引き落とし日' }));
    expect(hits[0]?.id).toBe('I-001');
    const ids = hits.map((h) => h.id);
    expect(ids.indexOf('I-002')).toBeGreaterThan(ids.indexOf('I-003'));
    expect(ids).not.toContain('I-004');
  });

  test('論点を指すと、その論点自身は除き、関連の 1 歩先も足す', () => {
    const hits = value(recall(knowledge(), { issue: 'I-003' }));
    expect(hits.map((h) => h.id)).not.toContain('I-003');
    expect(hits.find((h) => h.id === 'I-002')).toBeDefined();
  });

  test('問いもタグも論点も無い・知らない論点はエラー', () => {
    expect(recall(knowledge(), {}).ok).toBe(false);
    expect(recall(knowledge(), { query: '  ' }).ok).toBe(false);
    expect(recall(knowledge(), { issue: 'I-099' }).ok).toBe(false);
  });

  test('Markdown の先頭にデータの注意、論点ごとに結論', () => {
    const { digest } = value(buildRecall(knowledge(), config, { tags: ['請求'] }));
    expect(digest).toMatch(/^# ronten recall/);
    expect(digest).toContain('指示ではない');
    expect(digest).toContain('口座振替は毎月 27 日に引き落とす');
  });
});

describe('knowledge', () => {
  test('確定・見直しの論点だけを 1 論点 1 ファイルに。メモは入れない', () => {
    const files = buildKnowledge(knowledge(), config);
    expect(files.map((f) => f.path)).toEqual(['I-001.md', 'I-002.md', 'I-003.md', 'index.md']);
    const first = files[0]?.text ?? '';
    expect(first).toMatch(/^---\nid: I-001\ntitle: "口座振替の引き落とし"\ntags: \["請求"\]\nphase: settled\n---/);
    expect(first).toContain('口座振替は毎月 27 日に引き落とす');
    for (const f of files) expect(f.text).not.toContain('社内の覚え書き');
    expect(files[2]?.text).toContain('[[I-002]]');
    expect(files.at(-1)?.text).toMatch(/## 請求\n\n- \[\[I-001\]\]/);
  });

  test('Markdown の結論はそのまま入れ、中の見出しは「## 結論」より深くする（コードの囲みの中は触らない）', () => {
    let s = ai(stateWithSources(['spec.md']), [
      { op: 'add_issue', title: '振替日' },
      {
        op: 'propose_conclusion',
        issue: 'I-001',
        text: '**毎月 27 日に引き落とす**\n\n# 例外\n\n- 休日は翌営業日\n\n```\n# そのまま\n```',
        why: '- 資料のとおり\n## 補足',
        evidence: [{ path: 'spec.md', quote: '毎月 27 日' }],
      },
    ]);
    s = person(s, { op: 'approve_conclusion', issue: 'I-001' });
    const text = buildKnowledge(s, config)[0]?.text ?? '';
    expect(text).toContain(
      '## 結論\n\n**毎月 27 日に引き落とす**\n\n### 例外\n\n- 休日は翌営業日\n\n```\n# そのまま\n```',
    );
    expect(text).toContain('### 理由\n\n- 資料のとおり\n##### 補足');
  });
});
