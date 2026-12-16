// 引数の解析（小さな自前のもの）。`--名前 値`・`--名前=値`・短い形（-h・-v・-o）。
// コマンドごとに受けるオプションと位置の引数を表にし、ここで一度だけ検査して型つきの値にする（知らない・そのコマンドで使わないオプションはエラー）。
import { fail, ok, type ReportAudience, type Result } from '../shared';
import type { CommandName } from './help';

/** 値を取るオプション（`--` の後ろの名前） */
type ValueOption =
  | 'root'
  | 'limit'
  | 'path'
  | 'from'
  | 'wait'
  | 'out'
  | 'audience'
  | 'url'
  | 'auth'
  | 'access-team'
  | 'access-aud'
  | 'users-file'
  | 'name'
  | 'scope'
  | 'days'
  | 'expires'
  | 'port';
/** 値を取らないオプション（help・version は、どのコマンドの前後にも書ける） */
type BooleanOption = 'no-open' | 'deleted' | 'dry-run' | 'force' | 'help' | 'version';
type OptionName = ValueOption | BooleanOption;

const OPTION_KINDS: Readonly<Record<OptionName, 'value' | 'boolean'>> = {
  root: 'value',
  limit: 'value',
  path: 'value',
  from: 'value',
  wait: 'value',
  out: 'value',
  audience: 'value',
  url: 'value',
  auth: 'value',
  'access-team': 'value',
  'access-aud': 'value',
  'users-file': 'value',
  name: 'value',
  scope: 'value',
  days: 'value',
  expires: 'value',
  port: 'value',
  'no-open': 'boolean',
  deleted: 'boolean',
  'dry-run': 'boolean',
  force: 'boolean',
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

/** コマンドが受けるオプション（--root・--help・--version はどのコマンドも） */
export type CommandOption = Exclude<OptionName, 'root' | 'help' | 'version'>;

/** コマンドが受けるもの：オプションと、位置の引数の数の上限（find の語はいくつでも） */
interface CommandSpec {
  readonly options: readonly CommandOption[];
  readonly args: number;
}

/** ホストにつなぐオプション（host.json の接続先を変える） */
const HOST_CONNECT = ['url', 'auth'] as const satisfies readonly CommandOption[];
/** `host key add` だけが受けるオプション */
const KEY_ADD_OPTIONS = [
  'name',
  'scope',
  'days',
  'expires',
  'out',
  'force',
] as const satisfies readonly CommandOption[];

/** `host` のサブコマンドごとに受けるオプション（`--help` の使い方と同じにする。key は add・list・delete で分ける） */
const HOST_SUB_OPTIONS = {
  init: ['name', 'force'],
  deploy: ['auth', 'access-team', 'access-aud', 'users-file', 'dry-run'],
  dev: ['port'],
  publish: HOST_CONNECT,
  pull: HOST_CONNECT,
  status: HOST_CONNECT,
  key: [...HOST_CONNECT, ...KEY_ADD_OPTIONS],
} as const satisfies Readonly<Record<string, readonly CommandOption[]>>;
type HostSub = keyof typeof HOST_SUB_OPTIONS;
const HOST_SUBS = Object.keys(HOST_SUB_OPTIONS) as HostSub[];
const isHostSub = (s: string | undefined): s is HostSub => s !== undefined && Object.hasOwn(HOST_SUB_OPTIONS, s);

/** `host key` のサブコマンドと、受けるキーの ID の数（add だけのオプションは、add のほかで書くとまとめて知らせる） */
const HOST_KEY_IDS = { add: 0, list: 0, delete: 1 } as const;
type HostKeySub = keyof typeof HOST_KEY_IDS;
const HOST_KEY_SUBS = Object.keys(HOST_KEY_IDS) as HostKeySub[];

/** `host` のサブコマンド（argsFor が表で確かめた形） */
export type HostCommand =
  | { readonly sub: Exclude<HostSub, 'key'> }
  | { readonly sub: 'key'; readonly key: Exclude<HostKeySub, 'delete'> }
  | { readonly sub: 'key'; readonly key: 'delete'; readonly id: string };

/** コマンドごとに受けるオプションと位置の引数（`--help` の使い方と同じにする） */
const COMMAND_SPECS: Readonly<Record<CommandName, CommandSpec>> = {
  init: { options: [], args: 0 },
  scan: { options: [], args: 0 },
  next: { options: ['limit', 'path', 'from'], args: 0 },
  apply: { options: [], args: 0 },
  pull: { options: ['wait'], args: 0 },
  digest: { options: [], args: 0 },
  show: { options: [], args: 1 },
  find: { options: ['limit', 'deleted'], args: Number.POSITIVE_INFINITY },
  report: { options: ['audience', 'out'], args: 0 },
  status: { options: [], args: 0 },
  check: { options: [], args: 0 },
  build: { options: ['out'], args: 0 },
  open: { options: ['no-open'], args: 0 },
  stop: { options: [], args: 0 },
  serve: { options: [], args: 0 },
  // host <サブコマンド> [key のサブコマンド [キーの ID]]。サブコマンドごとのオプション・位置の引数は hostCommandOf で確かめる
  host: { options: [...new Set(Object.values(HOST_SUB_OPTIONS).flat())], args: Number.POSITIVE_INFINITY },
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
  /** find：削除したものも */
  readonly deleted: boolean;
  /** host：ホストの URL（https。手元の 127.0.0.1・localhost だけ http） */
  readonly url?: string;
  /** host：認証の方式（basic か access。検査は host のコマンド） */
  readonly auth?: string;
  readonly accessTeam?: string;
  readonly accessAud?: string;
  /** host deploy：RONTEN_USERS にする、ホストに入れる人の一覧のファイル */
  readonly usersFile?: string;
  /** host init：Worker の名前。host key add：キーの名前 */
  readonly name?: string;
  /** host key add：キーの権限（read か write。検査は host のコマンド） */
  readonly scope?: string;
  /** host key add：期限（今から何日。1〜3650） */
  readonly days?: number;
  /** host key add：期限の時刻（ISO 8601。検査は host のコマンド。未来の時刻か） */
  readonly expires?: string;
  /** host dev：待ち受けるポート（0 は空いているポート） */
  readonly port?: number;
  readonly dryRun: boolean;
  readonly force: boolean;
}

export interface Args {
  /** コマンドの名前の後ろの位置の引数 */
  readonly pos: readonly string[];
  readonly flags: Flags;
  /** host のときだけ：サブコマンド */
  readonly host?: HostCommand;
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

/** ポートの値（0〜65535。省いたら undefined） */
function portOf(v: string | true | undefined, errors: string[]): number | undefined {
  if (typeof v !== 'string') return undefined;
  const n = Number(v);
  if (/^\d+$/.test(v) && n <= 65535) return n;
  errors.push(`--port は 0〜65535 の整数にしてください（"${v}"）`);
  return undefined;
}

/** キーの期限の日数（1〜3650。省いたら undefined） */
const KEY_DAYS_MAX = 3650;
function daysOf(v: string | true | undefined, errors: string[]): number | undefined {
  if (typeof v !== 'string') return undefined;
  const n = Number(v);
  if (/^\d+$/.test(v) && n >= 1 && n <= KEY_DAYS_MAX) return n;
  errors.push(`--days は 1〜${KEY_DAYS_MAX} の整数にしてください（"${v}"）`);
  return undefined;
}

/** host の位置の引数（サブコマンド・key のサブコマンド・キーの ID）を表で確かめる。オプションは argsFor が確かめたあと */
function hostCommandOf(pos: readonly string[], given: RawArgs['given']): Result<HostCommand, string> {
  const [sub, ...rest] = pos;
  if (!isHostSub(sub))
    return fail(
      sub === undefined ? 'host のサブコマンドを書いてください' : `host の知らないサブコマンドです：${sub}`,
      `使えるもの：${HOST_SUBS.join('・')}（--help で使い方）`,
    );
  if (sub !== 'key') return rest.length > 0 ? fail(`余分な引数があります：${rest.join(' ')}`) : ok({ sub });
  const [keySub, ...ids] = rest;
  const key = HOST_KEY_SUBS.find((k) => k === keySub);
  if (key === undefined)
    return fail(
      keySub === undefined
        ? 'host key のサブコマンドを書いてください'
        : `host key の知らないサブコマンドです：${keySub}`,
      `使えるもの：${HOST_KEY_SUBS.join('・')}`,
    );
  const extra = ids.slice(HOST_KEY_IDS[key]);
  if (extra.length > 0) return fail(`余分な引数があります：${extra.join(' ')}`);
  if (key !== 'add' && KEY_ADD_OPTIONS.some((o) => given.has(o)))
    return fail(`${KEY_ADD_OPTIONS.map((o) => `--${o}`).join('・')} は host key add だけで使えます`);
  if (key !== 'delete') return ok({ sub, key });
  const id = ids[0];
  return id === undefined ? fail('消すキーの ID を書いてください（host key list で確かめる）') : ok({ sub, key, id });
}

/** コマンドの表で検査して、型つきの引数にする */
export function argsFor(name: CommandName, raw: RawArgs): Result<Args, string> {
  const spec = COMMAND_SPECS[name];
  const errors: string[] = [];
  const pos = raw.pos.slice(1);
  // host はサブコマンドごとに受けるオプションが違う（知らないサブコマンドは、オプションのあとに hostCommandOf が知らせる）
  const sub = name === 'host' ? pos[0] : undefined;
  const hostSub = isHostSub(sub) ? sub : undefined;
  const allowed: readonly OptionName[] = hostSub ? HOST_SUB_OPTIONS[hostSub] : spec.options;
  const label = hostSub ? `host ${hostSub}` : name;
  for (const option of raw.given.keys())
    if (option !== 'root' && option !== 'help' && option !== 'version' && !allowed.includes(option))
      errors.push(`--${option} は ${label} では使えません（--help で各コマンドのオプションを確かめてください）`);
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
    deleted: raw.given.has('deleted'),
    url: textOf(raw.given.get('url')),
    auth: textOf(raw.given.get('auth')),
    accessTeam: textOf(raw.given.get('access-team')),
    accessAud: textOf(raw.given.get('access-aud')),
    usersFile: textOf(raw.given.get('users-file')),
    name: textOf(raw.given.get('name')),
    scope: textOf(raw.given.get('scope')),
    days: daysOf(raw.given.get('days'), errors),
    expires: textOf(raw.given.get('expires')),
    port: portOf(raw.given.get('port'), errors),
    dryRun: raw.given.has('dry-run'),
    force: raw.given.has('force'),
  };
  if (errors.length) return fail(...errors);
  if (name !== 'host') return ok({ pos, flags });
  const host = hostCommandOf(pos, raw.given);
  return host.ok ? ok({ pos, flags, host: host.value }) : host;
}
