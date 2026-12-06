// 根拠の照合（資料を読む側）：資料を描いて、shared の matchEvidence・locateQuote で引用を探す。
// 1 回のコマンドの間は、描いた資料を覚えておく（同じ資料を何度も読まない）。
import {
  type Evidence,
  type EvidenceInput,
  fail,
  indexLines,
  isVirtualPath,
  type LineIndex,
  locateQuote,
  matchEvidence,
  type Result,
  type SourceKind,
  type State,
  virtualLines,
} from '../shared';
import { readIfExists, sha256 } from './files';
import { sourcePath } from './paths';
import { kindOf, type Rendered, renderFile } from './render';

export interface SourceDoc {
  readonly hash: string;
  readonly bytes: Uint8Array;
  /** 描いた行（初めて呼んだときに描く） */
  readonly rendered: () => Rendered;
  /** 照合の索引（読めない資料は undefined） */
  readonly index: () => LineIndex | undefined;
}

/** 資料を読む（1 回のコマンドの間、覚えておく）。無いファイルは undefined */
export type SourceReader = (rel: string, kind: SourceKind) => SourceDoc | undefined;

export function sourceReader(root: string): SourceReader {
  const cache = new Map<string, SourceDoc | undefined>();
  return (rel, kind) => {
    if (cache.has(rel)) return cache.get(rel);
    const file = sourcePath(root, rel);
    const bytes = readIfExists(file);
    let doc: SourceDoc | undefined;
    if (bytes !== undefined) {
      let rendered: Rendered | undefined;
      let index: LineIndex | undefined;
      doc = {
        hash: sha256(bytes),
        bytes,
        rendered: () => {
          rendered ??= renderFile(file, kind, bytes);
          return rendered;
        },
        index: () => {
          const r = doc?.rendered();
          if (r?.readable) index ??= indexLines(r.lines);
          return index;
        },
      };
    }
    cache.set(rel, doc);
    return doc;
  };
}

/** AI の根拠を資料のファイルと照合する。資料は一覧（scan 済み）にあるものだけ（ronten の中の文は shared の適用が照合する） */
export function evidenceResolver(state: State, read: SourceReader): (input: EvidenceInput) => Result<Evidence, string> {
  return (input) => {
    const entry = state.sources[input.path];
    if (!entry)
      return fail(`根拠の資料 ${input.path} は一覧にありません（scan で見つかった資料のパスを書いてください）`);
    const doc = entry.status === 'missing' ? undefined : read(input.path, entry.kind);
    if (doc === undefined) return fail(`根拠の資料 ${input.path} が見つかりません`);
    return matchEvidence(input, doc.index(), doc.hash);
  };
}

/** 資料の今の版のハッシュ。ronten の中の文はパスそのもの（無ければ null） */
export function currentHashOf(state: State, read: SourceReader): (path: string) => string | null {
  return (p) => {
    if (isVirtualPath(p)) return virtualLines(state, p) === undefined ? null : p;
    return read(p, state.sources[p]?.kind ?? kindOf(p))?.hash ?? null;
  };
}

export interface Relocation {
  /** 行を直した根拠の数 */
  readonly relocated: number;
  /** 引用が今の版に無くなった（outdated になった）確認事項・論点・決まり */
  readonly outdated: readonly string[];
}

/** 資料の今の版に合わせて、根拠を直す（state を直接直す：呼び出し元の写し） */
export function relocateEvidence(state: State, read: SourceReader): Relocation {
  let relocated = 0;
  const outdated = new Set<string>();
  const fix = (owner: string, e: Evidence): void => {
    // ronten の中の文は変わらない
    if (isVirtualPath(e.path)) return;
    // 表の取り込みの根拠は、資料の一覧に無いファイルも指す
    const entry = state.sources[e.path];
    const doc = entry?.status === 'missing' ? undefined : read(e.path, entry?.kind ?? kindOf(e.path));
    if (doc === undefined) {
      if (!e.outdated) outdated.add(owner);
      e.outdated = true;
      return;
    }
    if (doc.hash === e.hash) {
      e.outdated = false;
      return;
    }
    const index = doc.index();
    // 読めない資料は照合できない：変わったら outdated（元の版に戻れば、上で外れる）
    const found = index === undefined ? undefined : locateQuote(index, e.quote, e.lines ?? undefined);
    if (found?.ok) {
      e.lines = found.value.lines;
      e.hash = doc.hash;
      e.verified = true;
      e.outdated = false;
      relocated += 1;
    } else {
      if (!e.outdated) outdated.add(owner);
      e.outdated = true;
    }
  };
  for (const item of Object.values(state.items)) for (const e of item.evidence) fix(item.id, e);
  for (const answer of Object.values(state.answers)) if (answer.evidence) fix(answer.item, answer.evidence);
  for (const issue of Object.values(state.issues)) {
    for (const d of issue.decided) for (const e of d.evidence) fix(issue.id, e);
    for (const e of issue.conclusion?.evidence ?? []) fix(issue.id, e);
    for (const c of issue.conflicts) for (const e of c.evidence) fix(issue.id, e);
  }
  for (const fact of Object.values(state.facts)) for (const e of fact.evidence) fix(fact.id, e);
  return { relocated, outdated: [...outdated] };
}
