// shared のテスト用：資料を文字の配列で持ち、照合は本物の matchEvidence で行う ctx と、op を流す小さな道具。
// 資料（A-001）の本文のファイルは ID → 本文の表で持つ。内容はすべて作り物。
import {
  type AiApplyContext,
  applyAiOps,
  applyHumanOp,
  applyInputSchema,
  bodyLines,
  type Config,
  configSchema,
  emptyState,
  fail,
  type HumanApplyContext,
  humanOpSchema,
  indexLines,
  type MaterialReader,
  matchEvidence,
  type Result,
  type State,
} from '../../src/shared';

export const NOW = '2026-04-01T09:00:00.000Z';
export const LATER = '2026-04-02T09:00:00.000Z';

export function testConfig(input: Record<string, unknown> = {}): Config {
  return configSchema.parse({ name: '見本図書館の予約システム', timezone: 'Asia/Tokyo', ...input });
}

/** 資料の本文のハッシュ（作り物：本文そのものを印にする） */
export const textHash = (text: string): string => `text:${text}`;

/** 資料の本文のファイル（ID → 本文）を読む。無い ID は、ファイルが無い */
export const memoryMaterials =
  (files: ReadonlyMap<string, string>): MaterialReader =>
  (id) => {
    const text = files.get(id);
    return text === undefined ? null : { text, hash: textHash(text), lines: bodyLines(text) };
  };

/** 資料の本文のファイルを使わない digest・show */
export const noMaterials: MaterialReader = memoryMaterials(new Map());

/** 資料（パス → 行）と資料の本文のファイル（ID → 本文）を持つ ctx。資料のハッシュは `hash:<パス>` */
export function memoryCtx(
  docs: Readonly<Record<string, readonly string[]>> = {},
  now = NOW,
  files: ReadonlyMap<string, string> = new Map(),
): AiApplyContext {
  return {
    now,
    hash: textHash,
    resolveEvidence: (input) => {
      const lines = docs[input.path];
      if (!lines) return fail(`${input.path}：資料がありません`);
      return matchEvidence(input, indexLines(lines), `hash:${input.path}`);
    },
    currentHash: (path) => (docs[path] ? `hash:${path}` : null),
    isFile: (path) => docs[path] !== undefined,
    materialBody: memoryMaterials(files),
  };
}

export const humanCtx = (now = NOW): HumanApplyContext => ({ now, hash: textHash });

export function unwrap<T>(r: Result<T, string>): T {
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.value;
}

export function errorsOf<T>(r: Result<T, string>): readonly string[] {
  if (r.ok) throw new Error('失敗するはずが、通りました');
  return r.errors;
}

/** AI の op の列（生の JSON）を、境界と同じく parse して適用する */
export const tryAi = (state: State, raw: unknown[], ctx: AiApplyContext = memoryCtx()) =>
  applyAiOps(state, applyInputSchema.parse({ ops: raw }).ops, ctx);

export const ai = (state: State, raw: unknown[], ctx?: AiApplyContext): State => unwrap(tryAi(state, raw, ctx)).state;

export const tryHuman = (state: State, raw: unknown, now = NOW) =>
  applyHumanOp(state, humanOpSchema.parse(raw), humanCtx(now));

export const human = (state: State, raw: unknown, now = NOW): State => unwrap(tryHuman(state, raw, now)).state;

/** 見本：客先の山田（別名 yamada）・社内の佐藤、論点「予約の連絡手段」とその Slack のスレッド（山田の発言 1 件） */
export function seeded(): State {
  return ai(emptyState(NOW), [
    {
      op: 'add_person',
      name: '山田',
      org: '発注元・生涯学習課',
      role: '課長',
      side: 'client',
      decider: true,
      aliases: ['yamada'],
    },
    { op: 'add_person', name: '佐藤', org: '社内', role: '開発リーダー', side: 'us' },
    { op: 'add_issue', ref: 'notify', title: '予約の連絡手段', chapter: '予約' },
    {
      op: 'ingest',
      thread: {
        key: 'slack:C01/1',
        issue: '@notify',
        channel: 'slack',
        label: '#lib-dev',
        about: '予約の連絡はメールか',
        with: ['山田'],
      },
      messages: [
        {
          key: 'ts1',
          by: 'yamada',
          at: '2026-03-30T10:00',
          text: '予約の連絡はメールで送ってください。SMS は不要です。',
        },
      ],
    },
  ]);
}
