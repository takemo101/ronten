// 引数の解析（小さな自前のもの）。`--名前 値`・`--名前=値`・短い形（-h・-v・-o）。`--tag` は何度でも書ける。
import { fail, ok, type Result } from '../shared';

export interface Flags {
  readonly root?: string;
  readonly limit?: string;
  readonly path?: string;
  readonly from?: string;
  readonly wait?: string;
  readonly out?: string;
  readonly party?: string;
  readonly format?: string;
  readonly query?: string;
  readonly issue?: string;
  readonly tag: readonly string[];
  readonly noOpen: boolean;
  /** facts：置き換え済みも出す */
  readonly all: boolean;
  readonly help: boolean;
  readonly version: boolean;
}

export interface Args {
  readonly pos: readonly string[];
  readonly flags: Flags;
}

type ValueFlag = 'root' | 'limit' | 'path' | 'from' | 'wait' | 'out' | 'party' | 'format' | 'query' | 'issue';
type BooleanFlag = 'noOpen' | 'all' | 'help' | 'version';

const BOOLEAN_FLAGS: Readonly<Record<string, BooleanFlag>> = {
  'no-open': 'noOpen',
  all: 'all',
  help: 'help',
  version: 'version',
};
const VALUE_FLAGS: Readonly<Record<string, ValueFlag>> = {
  root: 'root',
  limit: 'limit',
  path: 'path',
  from: 'from',
  wait: 'wait',
  out: 'out',
  party: 'party',
  format: 'format',
  query: 'query',
  issue: 'issue',
};
const SHORT_FLAGS: Readonly<Record<string, string>> = { '-h': 'help', '-v': 'version', '-o': 'out' };

export function parseArgs(argv: readonly string[]): Result<Args, string> {
  const pos: string[] = [];
  const booleans: Record<BooleanFlag, boolean> = { noOpen: false, all: false, help: false, version: false };
  const values: Partial<Record<ValueFlag, string>> = {};
  const tag: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const given = argv[i] ?? '';
    if (given === '--') {
      pos.push(...argv.slice(i + 1));
      break;
    }
    const short = SHORT_FLAGS[given];
    const a = short ? `--${short}` : given;
    if (!a.startsWith('--')) {
      pos.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    const name = eq < 0 ? a.slice(2) : a.slice(2, eq);
    const boolean = BOOLEAN_FLAGS[name];
    const valued = name === 'tag' ? 'tag' : VALUE_FLAGS[name];
    if (boolean) {
      if (eq >= 0) return fail(`--${name} は値を取りません`);
      booleans[boolean] = true;
    } else if (valued) {
      const value = eq >= 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined) return fail(`--${name} には値が要ります`);
      if (valued === 'tag') tag.push(value);
      else values[valued] = value;
    } else return fail(`知らないオプションです：--${name}（--help で使えるオプションを確かめてください）`);
  }
  return ok({ pos, flags: { ...values, tag, ...booleans } });
}

/** 正の整数の値（省いたら undefined） */
export function positiveInt(name: string, v: string | undefined): Result<number | undefined, string> {
  if (v === undefined) return ok(undefined);
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? ok(n) : fail(`--${name} は 1 以上の整数にしてください（"${v}"）`);
}
