// 配布（各エージェントへのプラグイン・スキル）のマニフェストが、実際の配置と食い違わないこと。
// 各 CLI の検証コマンド（claude/grok/agy の plugin validate）は、自動テストに入れない（利用者の環境にある CLI に依存するため）。
// ここでは、それらで実際に起きた・起きうる食い違い（スキルの移動・名前・版・SKILL.md の frontmatter）だけを守る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

interface MarketEntry {
  readonly name: string;
  readonly source: string | { readonly source: string; readonly path: string };
}
interface Market {
  readonly plugins: readonly MarketEntry[];
}
interface Manifest {
  readonly $schema?: string;
  readonly name: string;
  readonly version?: string;
  readonly keywords?: readonly string[];
  readonly pi?: { readonly skills: readonly string[] };
  readonly [key: string]: unknown;
}

const readJson = <T = Manifest>(...p: string[]): T => JSON.parse(fs.readFileSync(path.join(root, ...p), 'utf8'));

// Agent Skills の frontmatter で許される項目。omp は、プラグインのスキルが、これ以外の項目（Claude 固有の
// argument-hint・disable-model-invocation など）を持つと、スキルごと読み込まない（rikai で、実機で確認）
const SKILL_KEYS = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];
// SKILL.md は、どのエージェントでも読める形にする（オーナーの方針：name と description だけ）
const OUR_SKILL_KEYS = ['name', 'description'];
// Agent Plugins 1.0.0 の plugin.json の、最上位に置ける項目（additionalProperties: false）
const PLUGIN_KEYS = [
  '$schema',
  'name',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'extensions',
];

const skillDir = path.join(root, 'skills', 'ronten');

function frontmatter(file: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(fs.readFileSync(file, 'utf8'));
  if (!m) throw new Error(`${file} に frontmatter がありません`);
  const fm: Record<string, string> = {};
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = /^["']?([A-Za-z][\w-]*)["']?\s*:\s*(.*)$/.exec(line); // 引用符つきのキーも、キーとして数える（omp は、それも項目として検査する）
    if (kv?.[1] !== undefined) fm[kv[1]] = kv[2] ?? '';
  }
  return fm;
}

describe('配布の版', () => {
  it('package.json と plugin.json の version が同じ', () => {
    const pkg = readJson('package.json').version;
    expect(pkg).toMatch(/^\d+\.\d+\.\d+$/);
    expect(readJson('plugin.json').version).toBe(pkg);
  });

  it('.claude-plugin/ には version を書かない（書くと、Claude Code が、上げるまで更新しなくなる）', () => {
    expect(readJson('.claude-plugin', 'plugin.json').version).toBeUndefined();
    for (const p of readJson<{ plugins: { version?: string }[] }>('.claude-plugin', 'marketplace.json').plugins)
      expect(p.version).toBeUndefined();
  });
});

describe('スキル（skills/ronten/）', () => {
  it('名前がディレクトリ名と一致し、frontmatter が、どのエージェントでも読める形（name と description だけ）', () => {
    const fm = frontmatter(path.join(skillDir, 'SKILL.md'));
    expect(fm.name, 'agy は、名前がディレクトリ名と違うと読み込まない').toBe(path.basename(skillDir));
    expect(fm.description ?? '', 'description が複数行（>・|）だと、ここでは長さを測れない。1 行で書く').not.toMatch(
      /^[>|][+-]?$/,
    );
    expect((fm.description ?? '').length).toBeGreaterThan(0);
    expect((fm.description ?? '').length).toBeLessThanOrEqual(1024);
    const extra = Object.keys(fm).filter((k) => !SKILL_KEYS.includes(k));
    expect(extra, 'Agent Skills にない項目（omp が、スキルごと読み込まなくなる）').toEqual([]);
    expect(Object.keys(fm).filter((k) => !OUR_SKILL_KEYS.includes(k))).toEqual([]);
  });

  it('SKILL.md が手順で使うファイル（ronten.js・public・補助ファイル）が、スキルと同じ場所にある', () => {
    for (const f of ['ronten.js', 'THIRD-PARTY-LICENSES.txt', 'public', 'references'])
      expect(
        fs.existsSync(path.join(skillDir, f)),
        `${f} が、スキルと同じ場所にない（SKILL.md の手順が動かない）`,
      ).toBe(true);
  });

  it('SKILL.md が案内する補助ファイル（references/）が実際にあり、案内されていない補助ファイルもない', () => {
    const skill = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
    const mentioned = [...new Set([...skill.matchAll(/`(references\/[\w.-]+\.md)`/g)].map((m) => m[1] ?? ''))];
    expect(mentioned.length).toBeGreaterThan(0);
    for (const rel of mentioned) {
      const file = path.join(skillDir, rel);
      expect(fs.existsSync(file), `SKILL.md が案内する ${rel} がない`).toBe(true);
      expect(fs.readFileSync(file, 'utf8').trim().length, `${rel} が空`).toBeGreaterThan(0);
    }
    const actual = fs.readdirSync(path.join(skillDir, 'references')).map((f) => `references/${f}`);
    expect(
      actual.filter((f) => !mentioned.includes(f)),
      'SKILL.md が案内していない補助ファイル（AI は読みに行かない）',
    ).toEqual([]);
  });
});

describe('プラグインのマニフェスト', () => {
  it('ルートの plugin.json（Agent Plugins：omp・grok・agy）は、schema の形で、package.json と名前が同じ', () => {
    const plugin = readJson('plugin.json');
    expect(plugin.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(
      Object.keys(plugin).filter((k) => !PLUGIN_KEYS.includes(k)),
      'schema にない項目（検証が失敗する）',
    ).toEqual([]);
    expect(plugin.name).toMatch(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
    expect(plugin.name).toBe('ronten');
    expect(plugin.name).toBe(readJson('package.json').name);
  });

  it('Claude Code のマニフェストとカタログは、同じ名前で、プラグインのルートを指す', () => {
    const claude = readJson('.claude-plugin', 'plugin.json');
    const entry = readJson<Market>('.claude-plugin', 'marketplace.json').plugins.find((x) => x.name === 'ronten');
    expect(claude.name).toBe('ronten');
    expect(entry, 'カタログに、プラグインの項目がない').toBeDefined();
    expect(path.resolve(root, String(entry?.source)), '相対パスは、カタログのルート（リポジトリのルート）から').toBe(
      root,
    );
  });

  it('codex のカタログ（.agents/plugins/marketplace.json）は、プラグインのルート（plugin.json がある場所）を指す', () => {
    const entry = readJson<Market>('.agents', 'plugins', 'marketplace.json').plugins.find((x) => x.name === 'ronten');
    expect(entry, 'カタログに、プラグインの項目がない').toBeDefined();
    const source = entry?.source;
    if (typeof source !== 'object') throw new Error('codex の source は、{source, path} の形');
    expect(source.source).toBe('local');
    expect(source.path, 'codex は、./ で始まる相対パスだけ').toMatch(/^\.\//);
    expect(fs.existsSync(path.join(root, source.path, 'plugin.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, source.path, 'skills', 'ronten', 'SKILL.md'))).toBe(true);
  });

  it('pi のパッケージ（package.json の pi）は、スキルのディレクトリを指す', () => {
    const pkg = readJson('package.json');
    expect(pkg.keywords).toContain('pi-package');
    expect(pkg.pi?.skills.length).toBeGreaterThan(0);
    for (const rel of pkg.pi?.skills ?? []) {
      const dir = path.join(root, rel);
      expect(fs.statSync(dir).isDirectory(), `${rel} がない`).toBe(true);
      expect(fs.existsSync(path.join(dir, 'ronten', 'SKILL.md')), `${rel} の下に、<名前>/SKILL.md がない`).toBe(true);
    }
  });
});
