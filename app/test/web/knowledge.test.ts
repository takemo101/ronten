// 決まったことの図（web/knowledge.ts）。
import { describe, expect, it } from 'vitest';
import type { View } from '../../src/shared/model';
import { knowledgeMap } from '../../src/web/knowledge';
import sample from '../fixtures/view-sample.json';

describe('knowledgeMap', () => {
  it('view の関連（派生も）を向きつきの線に、タグを論点への線にする。同じ線は 1 本', () => {
    const { nodes, edges } = knowledgeMap(sample as unknown as View, false);
    const all = edges.map((e) => `${nodes[e.from]?.id}>${nodes[e.to]?.id}:${e.type}`);
    expect(all.filter((e) => !e.startsWith('tag:'))).toEqual([
      'I-001>I-006:relates',
      'I-001>I-004:premise',
      'I-002>I-008:derived',
      'I-006>I-002:conflicts',
      'I-004>I-007:supersedes',
    ]);
    expect(all).toEqual(expect.arrayContaining(['tag:交通費>I-002:tag', 'tag:交通費>I-008:tag']));
    expect(new Set(all).size).toBe(all.length);
  });
});
