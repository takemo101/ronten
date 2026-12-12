// 引数の解析（小さな自前のもの）。`--名前 値`・`--名前=値`・短い形（-h・-v・-o）。
// コマンドごとに受けるオプションと位置の引数を表にし、ここで一度だけ検査して型つきの値にする（知らない・そのコマンドで使わないオプションはエラー）。
import { fail, ok, type ReportAudience, type Result } from '../shared';
import type { CommandName } from './help';

/** 値を取るオプション（`--` の後ろの名前） */
type ValueOption = 'root' | 'limit' | 'path' | 'from' | 'wait' | 'out' | 'audience';
/** 値を取らないオプション（help・version は、どのコマンドの前後にも書ける） */
type BooleanOption = 'no-open' | 'hidden' | 'help' | 'version';
type OptionName = ValueOption | BooleanOption;

const OPTION_KINDS: Readonly<Record<OptionName, 'value' | 'boolean'>> = {
  root: 'value',
  limit: 'value',
  path: 'value',
  from: 'value',
  wait: 'value',
  out: 'value',
  audience: 'value',
  'no-open': 'boolean',
  hidden: 'boolean',
  help: 'boolean',
  version: 'boolean',
};
const isOptionName = (s: string): s is OptionName => Object.hasOwn(OPTION_KINDS, s);
const SHORT_OPTIONS: Readonly<Record<string, OptionName>> = { '-h': 'help', '-v': 'version', '-o': 'out' };

/** argv を読んだだけの形（コマンドの名前と位置の引数・書かれたオプション） */
export interface RawArgs {
  readonly pos: readonly string[];
  readonly given: ReadonlyMap<OptionName, string | true>;
}

/** `--…` か短い形（値の要るオプションの次に来たら、値の書き忘れ） */
const looksLikeOption = (s: string): boolean => s.startsWith('--') || Object.hasOwn(SHORT_OPTIONS, s);

export function readArgv(argv: readonly string[]): Result<RawArgs, string> {
  const pos: string[] = [];
  const given = new Map<OptionName, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '--') {
      pos.push(...argv.slice(i + 1));
      break;
    }
    const short = SHORT_OPTIONS[a];
    if (short === undefined && !a.startsWith('--')) {
      pos.push(a);
      continue;
    }
    const eq = short === undefined ? a.indexOf('=') : -1;
    const name = short ?? (eq < 0 ? a.slice(2) : a.slice(2, eq));
    if (!isOptionName(name))
      return fail(`知らないオプションです：--${name}（--help で使えるオプションを確かめてください）`);
    if (OPTION_KINDS[name] === 'boolean') {
      if (eq >= 0) return fail(`--${name} は値を取りません`);
      given.set(name, true);
      continue;
    }
    const value = eq >= 0 ? a.slice(eq + 1) : argv[++i];
    if (value === undefined || (eq < 0 && looksLikeOption(value))) return fail(`--${name} には値が要ります`);
    given.set(name, value);
  }
  return ok({ pos, given });
}

/** コマンドが受けるもの：オプション（--root はどのコマンドも）と、位置の引数の数の上限（find の語はいくつでも） */
interface CommandSpec {
  readonly options: readonly Exclude<OptionName, 'root' | 'help' | 'version'>[];
  readonly args: number;
}

/** コマンドごとに受けるオプションと位置の引数（`--help` の使い方と同じにする） */
export const COMMAND_SPECS: Readonly<Record<CommandName, CommandSpec>> = {
  init: { options: [], args: 0 },
  scan: { options: [], args: 0 },
  next: { options: ['limit', 'path', 'from'], args: 0 },
  apply: { options: [], args: 0 },
  pull: { options: ['wait'], args: 0 },
  digest: { options: [], args: 0 },
  show: { options: [], args: 1 },
  find: { options: ['limit', 'hidden'], args: Number.POSITIVE_INFINITY },
  report: { options: ['audience', 'out'], args: 0 },
  status: { options: [], args: 0 },
  check: { options: [], args: 0 },
  build: { options: ['out'], args: 0 },
  open: { options: ['no-open'], args: 0 },
  stop: { options: [], args: 0 },
  serve: { options: [], args: 0 },
};

export interface Flags {
  readonly root?: string;
  /** next：一度に読む資料の数。find：出す数 */
  readonly limit?: number;
  readonly path?: string;
  /** next：この行から（--path と一緒に） */
  readonly from?: number;
  /** pull：待つ秒数 */
  readonly wait?: number;
  readonly out?: string;
  /** report：だれに出すか（省くと ai） */
  readonly audience?: ReportAudience;
  readonly noOpen: boolean;
  /** find：隠したものも */
  readonly hidden: boolean;
}

export interface Args {
  /** コマンドの名前の後ろの位置の引数 */
  readonly pos: readonly string[];
  readonly flags: Flags;
}

const AUDIENCES: Readonly<Record<ReportAudience, true>> = { team: true, client: true, ai: true };
const isAudience = (s: string): s is ReportAudience => Object.hasOwn(AUDIENCES, s);

/** 正の整数の値（省いたら undefined） */
function positiveInt(name: string, v: string | true | undefined, errors: string[]): number | undefined {
  if (typeof v !== 'string') return undefined;
  const n = Number(v);
  if (Number.isInteger(n) && n >= 1) return n;
  errors.push(`--${name} は 1 以上の整数にしてください（"${v}"）`);
  return undefined;
}

const textOf = (v: string | true | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

/** コマンドの表で検査して、型つきの引数にする */
export function argsFor(name: CommandName, raw: RawArgs): Result<Args, string> {
  const spec = COMMAND_SPECS[name];
  const errors: string[] = [];
  const allowed: readonly OptionName[] = spec.options;
  for (const option of raw.given.keys())
    if (option !== 'root' && option !== 'help' && option !== 'version' && !allowed.includes(option))
      errors.push(`--${option} は ${name} では使えません（--help で各コマンドのオプションを確かめてください）`);
  const pos = raw.pos.slice(1);
  if (pos.length > spec.args) errors.push(`余分な引数があります：${pos.slice(spec.args).join(' ')}`);
  const audience = textOf(raw.given.get('audience'));
  if (audience !== undefined && !isAudience(audience))
    errors.push(`--audience は team・client・ai のどれかです（"${audience}"）`);
  const flags: Flags = {
    root: textOf(raw.given.get('root')),
    limit: positiveInt('limit', raw.given.get('limit'), errors),
    path: textOf(raw.given.get('path')),
    from: positiveInt('from', raw.given.get('from'), errors),
    wait: positiveInt('wait', raw.given.get('wait'), errors),
    out: textOf(raw.given.get('out')),
    audience: audience !== undefined && isAudience(audience) ? audience : undefined,
    noOpen: raw.given.has('no-open'),
    hidden: raw.given.has('hidden'),
  };
  return errors.length ? fail(...errors) : ok({ pos, flags });
}
