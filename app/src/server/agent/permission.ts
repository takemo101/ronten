// エージェントが道具を使う前の確認（session/request_permission）にどう答えるか。純粋な規則：
//   ronten の道具（AI の op だけ）・案件のファイルを読む → 許す／ファイルを書く・消す・移す・モードを変える → 断る／
//   ほか（コマンド・Web・案件の外を読む・知らないもの）→ 人に聞く。
// エージェントの文字は信頼しない：人に見せる前に、見えない文字を見える形にする。
import { z } from 'zod';

const callSchema = z.object({
  toolCallId: z.string(),
  kind: z.string().optional(),
  title: z.string().nullish(),
  name: z.string().nullish(),
  status: z.string().nullish(),
  rawInput: z.unknown().optional(),
  rawOutput: z.unknown().optional(),
  content: z.unknown().optional(),
  locations: z.array(z.object({ path: z.string() })).nullish(),
  _meta: z.unknown().optional(),
});

/** エージェントが使う道具 1 つ（境界で 1 度だけ形にする） */
export interface ToolCall {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly name: string;
  readonly status: string | null;
  readonly path: string | null;
  readonly input: unknown;
  /** 結果の文字（まだ無ければ null） */
  readonly output: string | null;
  readonly meta: unknown;
}

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'object' && Object.keys(v).length === 0);

const textBlocks = z.array(
  z.object({ type: z.string(), content: z.object({ type: z.string(), text: z.string().optional() }).optional() }),
);

/** 結果の文字：見せるための文（content の文字）があればそれ、無ければ生の結果 */
function outputOf(content: unknown, raw: unknown): string | null {
  const blocks = textBlocks.safeParse(content);
  const texts = blocks.success ? blocks.data.flatMap((b) => b.content?.text ?? []) : [];
  if (texts.length > 0) return texts.join('\n');
  if (typeof raw === 'string') return raw;
  return isEmpty(raw) ? null : JSON.stringify(raw, null, 2);
}

/**
 * 届いた形を読む。before は同じ番号の前の知らせ：題・入力はあとから届くことがあり（Claude・opencode）、
 * 確認には番号と種類しか入っていないことがある（Codex）ので、無い欄は前のものを使う
 */
export function readToolCall(raw: unknown, before: (id: string) => ToolCall | undefined): ToolCall | null {
  const parsed = callSchema.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const old = before(c.toolCallId);
  return {
    id: c.toolCallId,
    kind: c.kind ?? old?.kind ?? 'other',
    title: c.title || old?.title || '',
    name: c.name || old?.name || '',
    status: c.status ?? old?.status ?? null,
    path: c.locations?.[0]?.path ?? old?.path ?? null,
    input: isEmpty(c.rawInput) ? old?.input : c.rawInput,
    output: outputOf(c.content, c.rawOutput) ?? old?.output ?? null,
    meta: isEmpty(c._meta) ? old?.meta : c._meta,
  };
}

export type Verdict = 'allow' | 'ask' | 'reject';

const WRITES: ReadonlySet<string> = new Set(['edit', 'delete', 'move', 'switch_mode']);
/** フォルダの中を探すだけの道具（種類の search には、Web の検索も入る） */
const LOCAL_SEARCH: ReadonlySet<string> = new Set(['grep', 'glob', 'list', 'ls']);

export function decide(
  call: ToolCall,
  rules: {
    readonly isRonten: (call: ToolCall) => boolean;
    /** 案件の中の、読んでよいファイル・フォルダか */
    readonly isReadable: (file: string) => boolean;
  },
): Verdict {
  if (rules.isRonten(call)) return 'allow';
  if (WRITES.has(call.kind)) return 'reject';
  if (call.kind === 'think') return 'allow';
  const reads = call.kind === 'read' || (call.kind === 'search' && LOCAL_SEARCH.has(call.name.toLowerCase()));
  return reads && call.path !== null && rules.isReadable(call.path) ? 'allow' : 'ask';
}

/** 制御文字・見えない文字・向きを変える文字を、見える形（⟨U+202E⟩）に。改行・タブは残す */
export const visible = (text: string): string =>
  text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (ch) =>
    ch === '\n' || ch === '\t' ? ch : `⟨U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`,
  );

/** コマンドの文字（エージェントごとに欄の名前が違う） */
export function commandOf(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  for (const key of ['command', 'cmd', 'CommandLine', 'commandLine', 'code']) {
    const v = (input as Record<string, unknown>)[key];
    if (typeof v === 'string' && v !== '') return v;
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.join(' ');
  }
  return null;
}

/** 許可を聞く文：何をするかと、中身（コマンドの全文・場所・入力。省かない） */
export function requestText(call: ToolCall): { readonly text: string; readonly detail: string | null } {
  const command = commandOf(call.input);
  if (command !== null) return { text: 'コマンドを実行します', detail: visible(command) };
  const what =
    call.kind === 'fetch' || call.kind === 'search'
      ? '外のページを見る・検索します'
      : call.kind === 'read'
        ? '案件の外を読みます'
        : '道具を使います';
  const detail = [
    call.title || call.name,
    ...(call.path === null ? [] : [call.path]),
    ...(isEmpty(call.input) ? [] : [JSON.stringify(call.input, null, 1)]),
  ].join('\n');
  return { text: what, detail: detail === '' ? null : visible(detail) };
}

/** ronten の道具の言い方（画面の「していること」） */
const RONTEN_STEPS: Readonly<Record<string, string>> = {
  guide: '手順を読む',
  digest: '案件の全体を読む',
  show: '中身を読む',
  find: '言葉で探す',
  next: '資料を読む',
  scan: '資料の変わった所を調べる',
  apply: '論点・決定の案などを書く',
  report: 'まとめを読む',
  status: '件数を見る',
  check: '整合を検査する',
};

const RONTEN_TOOL = new RegExp(`ronten_(${Object.keys(RONTEN_STEPS).join('|')})\\b`, 'u');

/** 題・名前の全体が ronten の道具の名前（mcp__ronten__ronten_show・mcp.ronten.ronten_show・ronten_ronten_show など） */
const RONTEN_NAME = new RegExp(`^(?:mcp[._]+)?(?:ronten[._]+)*${RONTEN_TOOL.source}$`, 'u');

/**
 * ronten のどの道具か（ronten_show など。ronten の道具でなければ null）。見せ方のためだけで、許可には使わない。
 * 許可の見分け方（isRonten）が認めたものは入力の中の名前も見る。ほかは、題・名前の全体が道具の名前のときだけ
 * （コマンド・探す言葉・道具の説明のファイルの中に、名前があるだけのものを混ぜない）
 */
export function rontenToolOf(call: ToolCall, isRonten: boolean): string | null {
  const names = [call.name, call.title];
  const hit = isRonten
    ? RONTEN_TOOL.exec([...names, isEmpty(call.input) ? '' : JSON.stringify(call.input)].join(' '))
    : names.map((n) => RONTEN_NAME.exec(n)).find((m) => m !== null);
  return hit?.[1] === undefined ? null : `ronten_${hit[1]}`;
}

/** ronten の道具の、中身の分かる前の言い方 */
export const rontenStep = (tool: string): string => RONTEN_STEPS[tool.slice('ronten_'.length)] ?? tool;

/** ほかの道具の 1 行（エージェントの題） */
export function stepText(call: ToolCall): string {
  // 題が道具の名前だけなら、動かすコマンドを。コード（OpenCode の execute）は長いので、開いて見る
  const named = !/\s/u.test(call.title.trim());
  const code = typeof call.input === 'object' && call.input !== null && 'code' in call.input;
  const said = !named ? call.title : code ? 'コードを実行' : (commandOf(call.input) ?? (call.title || call.name));
  const text = visible(said || '道具を使う').replace(/\s+/gu, ' ');
  return text.length > 100 ? `${text.slice(0, 100)}…` : text;
}

const optionsSchema = z.array(z.object({ optionId: z.string(), kind: z.string() }));

/** 確認への答え（ACP の形）。「いつも許可」は選ばない。合う選択肢が無ければ取りやめ */
export function outcomeOf(allow: boolean, options: unknown): unknown {
  const parsed = optionsSchema.safeParse(options);
  const kind = allow ? 'allow_once' : 'reject_once';
  const option = parsed.success ? parsed.data.find((o) => o.kind === kind) : undefined;
  return option
    ? { outcome: { outcome: 'selected', optionId: option.optionId } }
    : { outcome: { outcome: 'cancelled' } };
}
