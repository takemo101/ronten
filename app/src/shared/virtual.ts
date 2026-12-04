// ronten の中の文（取り込み・回答の原文）を、根拠の資料として読む。1 行＝文の 1 行。
// 中の文は変わらないので、ハッシュはパスそのもの。照合は op の適用の途中の状態で行う（同じ列で記録した回答も引ける）。
import { indexLines, matchEvidence } from './evidence';
import { type Evidence, type EvidenceInput, type State, VIRTUAL_PREFIXES } from './model';
import { fail, type Result } from './result';

/** 中の文のパス（`intake:T-0001`・`answer:A-0001`）を分けたもの。id は `@ref` のこともある */
export interface VirtualPath {
  readonly kind: 'intake' | 'answer';
  readonly id: string;
}

export const intakePath = (id: string): string => `intake:${id}`;
export const answerPath = (id: string): string => `answer:${id}`;

/** 中の文のパスなら種類と ID、資料のパスなら undefined */
export function parseVirtualPath(path: string): VirtualPath | undefined {
  const prefix = VIRTUAL_PREFIXES.find((p) => path.startsWith(p));
  if (prefix === undefined) return undefined;
  return { kind: prefix === 'intake:' ? 'intake' : 'answer', id: path.slice(prefix.length) };
}

export const isVirtualPath = (path: string): boolean => parseVirtualPath(path) !== undefined;

/** 中の文の行（CRLF も 1 つの改行） */
export const textLines = (text: string): string[] => text.split(/\r?\n/u);

/** 中の文の全文を引く根拠（返事・回答の全文。照合しなくても、全文は必ず文の中にある） */
export function wholeTextEvidence(path: string, text: string): Evidence {
  return { path, lines: [1, textLines(text).length], quote: text, hash: path, verified: true, outdated: false };
}

/** `intake:T-0001` → 取り込みの文の行、`answer:A-0001` → 回答の原文の行。無ければ undefined */
export function virtualLines(state: State, path: string): readonly string[] | undefined {
  const target = parseVirtualPath(path);
  if (target === undefined) return undefined;
  const text = target.kind === 'intake' ? state.intakes[target.id]?.text : state.answers[target.id]?.text;
  return text === undefined ? undefined : textLines(text);
}

/** ronten の中の文への引用を照合する */
export function resolveVirtual(state: State, input: EvidenceInput): Result<Evidence, string> {
  const lines = virtualLines(state, input.path);
  if (lines === undefined) return fail(`根拠の ${input.path} がありません`);
  return matchEvidence(input, indexLines(lines), input.path);
}
