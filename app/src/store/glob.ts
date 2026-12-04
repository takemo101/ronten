// 設定の glob（`**/*.md`・`資料/**`・`{a,b}`）を正規表現にする。パスは root からの相対・`/` 区切り。
export function globToRegExp(glob: string): RegExp {
  let re = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] ?? '';
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const atStart = i === 0 || glob[i - 1] === '/';
        if (atStart && glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else if (i > 0 && glob[i - 1] === '/' && i + 2 === glob.length) {
          re = `${re.slice(0, -1)}(?:/.*)?`;
          i += 1;
        } else {
          re += '.*';
          i += 1;
        }
      } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else if (ch === '{') {
      braces += 1;
      re += '(?:';
    } else if (ch === '}' && braces > 0) {
      braces -= 1;
      re += ')';
    } else if (ch === ',' && braces > 0) re += '|';
    else re += ch.replace(/[\\^$.+()|[\]{}]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'u');
}

/** どれかの glob に当たるか */
export function matcher(globs: readonly string[]): (rel: string) => boolean {
  const res = globs.map(globToRegExp);
  return (rel) => res.some((r) => r.test(rel));
}
