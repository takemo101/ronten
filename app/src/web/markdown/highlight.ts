// コードの色分け（コードブロックの言語ごと）：コメント・文字列・数・キーワード・真偽と空の値 の 5 つだけを見分ける、小さな字句の読み取り。
// 外のライブラリを使わない（画面の本体を小さく保つ）。知らない言語は色を付けない（文字のまま）。
// 返すのは文字の切れ目と種類だけ（描くのは RichText。HTML の文字列は作らない）。

export type CodeKind = 'com' | 'str' | 'num' | 'kw' | 'lit';
export interface CodePiece {
  readonly kind: CodeKind | null;
  readonly text: string;
}

interface Grammar {
  /** 行のコメントの始まり */
  readonly line: readonly string[];
  /** 囲むコメント（始まり・終わり） */
  readonly block: readonly (readonly [string, string])[];
  /** 文字列の引用符 */
  readonly quotes: string;
  readonly keywords: ReadonlySet<string>;
  /** キーワードの大文字・小文字を区別しない（SQL） */
  readonly caseless?: boolean;
}

const words = (s: string): ReadonlySet<string> => new Set(s.split(' '));
const LITERALS = words('true false null undefined None True False nil NULL TRUE FALSE NaN');

const C_LIKE = { line: ['//'], block: [['/*', '*/']] as const, quotes: `"'` };
const JS = {
  ...C_LIKE,
  quotes: `"'\``,
  keywords: words(
    'as async await break case catch class const continue default delete do else enum export extends finally for from function if implements import in instanceof interface let new of private protected public readonly return static super switch this throw try type typeof var void while with yield satisfies keyof declare abstract namespace',
  ),
};
const HASH = { line: ['#'], block: [], quotes: `"'` };

const GRAMMARS: Readonly<Record<string, Grammar>> = {
  js: JS,
  ts: JS,
  json: { ...C_LIKE, quotes: '"', keywords: words('') },
  py: {
    ...HASH,
    keywords: words(
      'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self',
    ),
  },
  sh: {
    ...HASH,
    keywords: words(
      'if then else elif fi for while until do done case esac in function return export local readonly echo cd exit set unset source',
    ),
  },
  yaml: { ...HASH, keywords: words('') },
  toml: { ...HASH, keywords: words('') },
  rb: {
    ...HASH,
    keywords: words(
      'alias and begin break case class def do else elsif end ensure for if in module next not or redo rescue retry return self super then unless until when while yield require',
    ),
  },
  sql: {
    line: ['--'],
    block: [['/*', '*/']],
    quotes: `'"`,
    caseless: true,
    keywords: words(
      'select from where and or not insert into values update set delete create table index view drop alter add primary key foreign references join left right inner outer full on group by order having limit offset as distinct union all case when then else end is in like between exists null default unique check constraint begin commit rollback with returning asc desc count sum avg min max',
    ),
  },
  go: {
    ...C_LIKE,
    quotes: `"'\``,
    keywords: words(
      'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var',
    ),
  },
  rust: {
    ...C_LIKE,
    keywords: words(
      'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while',
    ),
  },
  java: {
    ...C_LIKE,
    keywords: words(
      'abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long new package private protected public return short static super switch this throw throws try void while var val fun when object override suspend data sealed',
    ),
  },
  c: {
    ...C_LIKE,
    line: ['//', '#'],
    keywords: words(
      'auto break case char const continue default do double else enum extern float for goto if int long register return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace public private protected template typename using virtual new delete this',
    ),
  },
  css: { line: [], block: [['/*', '*/']], quotes: `"'`, keywords: words('') },
};

/** 言語の別名（```tsx も ```typescript も同じ読み方） */
const ALIASES: Readonly<Record<string, string>> = {
  javascript: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  typescript: 'ts',
  tsx: 'ts',
  jsonc: 'json',
  json5: 'json',
  python: 'py',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  console: 'sh',
  yml: 'yaml',
  ruby: 'rb',
  golang: 'go',
  rs: 'rust',
  kotlin: 'java',
  kt: 'java',
  cs: 'java',
  csharp: 'java',
  swift: 'java',
  php: 'java',
  cpp: 'c',
  'c++': 'c',
  h: 'c',
  hpp: 'c',
  scss: 'css',
  less: 'css',
};

/** 言語の名前から読み方を選ぶ（無ければ null：色を付けない） */
export function grammarOf(lang: string): Grammar | null {
  const name = lang.trim().split(/\s+/u)[0]?.toLowerCase() ?? '';
  return GRAMMARS[ALIASES[name] ?? name] ?? null;
}

const NUMBER = /0x[\da-f_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d+)?/iuy;
const WORD = /[A-Za-z_$][\w$]*/uy;

/** `at` から始まる一致（sticky。長いコードで、残りを毎回切り出さない） */
function matchAt(re: RegExp, code: string, at: number): string | null {
  re.lastIndex = at;
  return re.exec(code)?.[0] ?? null;
}

/** 引用符 `q` で始まる文字列の終わりの次（`\` の次の 1 字は飛ばす。` 以外は行をまたがない） */
function stringEnd(code: string, at: number, q: string): number {
  for (let i = at + 1; i < code.length; i++) {
    const c = code[i];
    if (c === '\\') i++;
    else if (c === q) return i + 1;
    else if (c === '\n' && q !== '`') return i;
  }
  return code.length;
}

/** コードを、種類つきの切れ目に分ける（知らない言語は 1 つの文字のまま） */
export function highlight(code: string, lang: string): CodePiece[] {
  const g = grammarOf(lang);
  if (!g) return [{ kind: null, text: code }];
  const out: CodePiece[] = [];
  let plain = '';
  const push = (kind: CodeKind, text: string) => {
    if (plain) out.push({ kind: null, text: plain });
    plain = '';
    out.push({ kind, text });
  };
  let i = 0;
  while (i < code.length) {
    const line = g.line.find((s) => code.startsWith(s, i));
    // `#` は行の頭か空白の後だけコメント（色の値・URL の # を除く）
    if (line && (line !== '#' || i === 0 || /\s/u.test(code[i - 1] ?? ''))) {
      const end = code.indexOf('\n', i);
      const stop = end < 0 ? code.length : end;
      push('com', code.slice(i, stop));
      i = stop;
      continue;
    }
    const block = g.block.find(([open]) => code.startsWith(open, i));
    if (block) {
      const end = code.indexOf(block[1], i + block[0].length);
      const stop = end < 0 ? code.length : end + block[1].length;
      push('com', code.slice(i, stop));
      i = stop;
      continue;
    }
    const c = code[i] ?? '';
    if (g.quotes.includes(c)) {
      const stop = stringEnd(code, i, c);
      push('str', code.slice(i, stop));
      i = stop;
      continue;
    }
    const prev = code[i - 1] ?? '';
    const num = /[\w$.]/u.test(prev) ? null : matchAt(NUMBER, code, i);
    if (num) {
      push('num', num);
      i += num.length;
      continue;
    }
    const w = /[\w$]/u.test(prev) ? null : matchAt(WORD, code, i);
    if (w) {
      if (LITERALS.has(w)) push('lit', w);
      else if (g.keywords.has(g.caseless ? w.toLowerCase() : w)) push('kw', w);
      else plain += w;
      i += w.length;
      continue;
    }
    plain += c;
    i++;
  }
  if (plain) out.push({ kind: null, text: plain });
  return out;
}
