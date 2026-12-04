// shared のテスト用：資料を文字の配列で持ち、照合は本物の matchEvidence で行う ctx。
// ronten の中の文（`intake:T-…`・`answer:A-…`）は、本物と同じく適用が自分で照合するので、ここには来ない。
import {
  type AiApplyContext,
  applyAiOps,
  applyInputSchema,
  type Config,
  configSchema,
  emptyState,
  fail,
  type HumanApplyContext,
  indexLines,
  matchEvidence,
  partyNormalizer,
  type State,
} from '../../src/shared';

export const NOW = '2026-04-01T09:00:00.000Z';

export function testConfig(input: Record<string, unknown> = {}): Config {
  return configSchema.parse({ name: '見本案件', ...input });
}

export interface MemoryOptions {
  readonly config?: Config;
  readonly now?: string;
}

export function humanCtx(opts: MemoryOptions = {}): HumanApplyContext {
  const config = opts.config ?? testConfig();
  return { now: opts.now ?? NOW, normalizeParty: partyNormalizer(config), internalParty: config.internalParty };
}

/** 資料のパス → 行。ハッシュは `h:<path>` */
export function memoryCtx(docs: Record<string, readonly string[]>, opts: MemoryOptions = {}): AiApplyContext {
  return {
    ...humanCtx(opts),
    currentHash: (p) => (docs[p] ? `h:${p}` : null),
    resolveEvidence: (input) => {
      const lines = docs[input.path];
      if (!lines) return fail(`${input.path} がありません`);
      return matchEvidence(input, indexLines(lines), `h:${input.path}`);
    },
  };
}

/** 資料を一覧に入れた状態 */
export function stateWithSources(paths: readonly string[]): State {
  const s = emptyState();
  for (const p of paths)
    s.sources[p] = {
      hash: `h:${p}`,
      kind: 'text',
      role: 'material',
      size: 1,
      status: 'unread',
      readHash: null,
      firstSeen: NOW,
    };
  return s;
}

/**
 * 相手の返事を受けた状態：AI が会話で受けた文（1 行）を取り込みに残し（add_intake）、そのまま回答に記録する（record_answer）。
 * 回答は `answer:A-…` として引用できる
 */
export function answered(state: State, item: string, text: string, now = NOW): State {
  const r = applyAiOps(
    state,
    applyInputSchema.parse({
      ops: [
        { op: 'add_intake', ref: 'reply', label: '相手の返事', text },
        { op: 'record_answer', item, path: 'intake:@reply', quote: text },
      ],
    }).ops,
    memoryCtx({}, { now }),
  );
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value.state;
}
