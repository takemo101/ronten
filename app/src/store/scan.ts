// scan：資料を一覧にし、新しい・変わった・消えた・戻った資料を見つけて、根拠を今の版に合わせる。
import fs from 'node:fs';
import path from 'node:path';
import type { Config, SourceRole, State } from '../shared';
import { type Relocation, relocateEvidence, type SourceReader } from './evidence';
import { readIfExists, sha256 } from './files';
import { matcher } from './glob';
import { RONTEN_DIR, sourcePath } from './paths';
import { kindOf } from './render';

/** Office が開いている間に作る一時ファイル（`~$見積.xlsx`） */
const isOfficeTemp = (name: string): boolean => name.startsWith('~$');

/** 対象プロジェクトのファイルを歩く（`.ronten/` は常に除く。隠しファイルは設定しだい）。パスは相対・`/` 区切り */
export function walkProject(root: string, config: Config): string[] {
  const excluded = matcher(config.exclude);
  const out: string[] = [];
  const visit = (dir: string, rel: string): void => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = ent.name;
      if (name === RONTEN_DIR || isOfficeTemp(name)) continue;
      if (name.startsWith('.') && !config.includeHidden) continue;
      const childRel = rel ? `${rel}/${name}` : name;
      if (excluded(childRel)) continue;
      if (ent.isDirectory()) visit(path.join(dir, name), childRel);
      else if (ent.isFile()) out.push(childRel);
    }
  };
  visit(root, '');
  return out;
}

/** 資料の役割：最初に当たった `sources` の規則（どれにも当たらなければ資料ではない） */
function roleOf(config: Config): (rel: string) => SourceRole | undefined {
  const rules = config.sources.map((s) => ({ match: matcher([s.glob]), role: s.role }));
  return (rel) => rules.find((r) => r.match(rel))?.role;
}

export interface ScanSummary {
  readonly added: string[];
  readonly changed: string[];
  readonly missing: string[];
  readonly restored: string[];
  readonly evidence: Relocation;
}

/** state を直接直す（呼び出し元の写し） */
export function scanSources(root: string, config: Config, state: State, read: SourceReader, now: string): ScanSummary {
  const role = roleOf(config);
  const summary: ScanSummary = {
    added: [],
    changed: [],
    missing: [],
    restored: [],
    evidence: { relocated: 0, outdated: [] },
  };
  const seen = new Set<string>();
  for (const rel of walkProject(root, config)) {
    const r = role(rel);
    if (r === undefined) continue;
    const kind = kindOf(rel);
    const bytes = readIfExists(sourcePath(root, rel));
    if (bytes === undefined) continue;
    const doc = { hash: sha256(bytes), size: bytes.length };
    seen.add(rel);
    const entry = state.sources[rel];
    if (!entry) {
      state.sources[rel] = {
        hash: doc.hash,
        kind,
        role: r,
        size: doc.size,
        status: 'unread',
        readHash: null,
        firstSeen: now,
      };
      summary.added.push(rel);
      continue;
    }
    const wasMissing = entry.status === 'missing';
    const hashChanged = entry.hash !== doc.hash;
    entry.hash = doc.hash;
    entry.kind = kind;
    entry.role = r;
    entry.size = doc.size;
    entry.status = entry.readHash === null ? 'unread' : entry.readHash === doc.hash ? 'read' : 'changed';
    if (wasMissing) summary.restored.push(rel);
    else if (hashChanged) summary.changed.push(rel);
  }
  for (const [rel, entry] of Object.entries(state.sources)) {
    if (seen.has(rel) || entry.status === 'missing') continue;
    entry.status = 'missing';
    summary.missing.push(rel);
  }
  return { ...summary, evidence: relocateEvidence(state, read) };
}
