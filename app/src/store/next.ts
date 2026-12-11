// next：次に読む資料（行番号つき）と、AI が取り込みに使う名簿・論点の一覧。
// 順：settled → material、そのなかで changed → unread。変わった資料は、読み終えた版からの差分。
// 本文は maxChunkChars で切り、続きは continue_from。
import {
  byId,
  type Config,
  DATA_NOTICE,
  fail,
  ok,
  type PersonSide,
  type Result,
  type SourceEntry,
  type SourceKind,
  type SourceRole,
  type SourceStatus,
  type State,
} from '../shared';
import { lineDiff } from './diff';
import type { SourceReader } from './evidence';
import { readSnap } from './repository';

export interface NextOptions {
  /** 返すものの数の上限（既定 1） */
  readonly limit?: number;
  readonly path?: string;
  readonly from?: number;
}

export interface NextSource {
  readonly path: string;
  readonly role: SourceRole;
  readonly kind: SourceKind;
  readonly status: SourceStatus;
  /** 今の版のハッシュ（mark_read に書く） */
  readonly hash: string;
  readonly readable: boolean;
  readonly reason?: string;
  /** full：本文。diff：読み終えた版からの差分（行番号は今の版） */
  readonly mode: 'full' | 'diff';
  readonly lines: { readonly from: number; readonly to: number; readonly total: number } | null;
  readonly text: string;
  /** 本文を途中で切った：続きは `next --path P --from <この値>` */
  readonly continue_from: number | null;
  readonly guide: string;
}

/** 取り込みに使うもの：発言者を名簿の名前・別名で書く。スレッドは開いている論点に振り分ける */
export interface NextContext {
  readonly notice: string;
  readonly notes: string;
  readonly people: readonly {
    readonly id: string;
    readonly name: string;
    readonly org: string;
    readonly role: string;
    readonly side: PersonSide;
    readonly aliases: readonly string[];
  }[];
  readonly issues: readonly { readonly id: string; readonly title: string; readonly chapter: string | null }[];
}

export interface NextResult {
  readonly notice: string;
  readonly sources: readonly NextSource[];
  /** まだ読み終えていない資料の数（今回の分で読み終えるものを除く） */
  readonly remaining: number;
  readonly context: NextContext;
}

const numbered = (lines: readonly string[], from: number, total: number): string[] => {
  const width = String(total).length;
  return lines.map((l, i) => `${String(from + i).padStart(width)}| ${l}`);
};

/** 予算の中に入る行の数（少なくとも 1 行） */
function linesWithin(lines: readonly string[], budget: number): number {
  let used = 0;
  let n = 0;
  for (const l of lines) {
    used += l.length + 1;
    if (n > 0 && used > budget) break;
    n++;
  }
  return n;
}

const ROLE_ORDER: Readonly<Record<SourceRole, number>> = { settled: 0, material: 1 };
const STATUS_ORDER: Readonly<Record<SourceStatus, number>> = { changed: 0, unread: 1, read: 2, missing: 3 };

function buildContext(state: State, config: Config): NextContext {
  return {
    notice: DATA_NOTICE,
    notes: config.notes,
    people: Object.values(state.people)
      .sort(byId)
      .map((p) => ({ id: p.id, name: p.name, org: p.org, role: p.role, side: p.side, aliases: p.aliases })),
    issues: Object.values(state.issues)
      .filter((i) => i.status !== 'closed')
      .sort(byId)
      .map((i) => ({ id: i.id, title: i.title, chapter: i.chapter })),
  };
}

interface Piece {
  readonly source: NextSource;
  /** この回で最後まで渡した */
  readonly complete: boolean;
  readonly used: number;
}

interface PieceHead {
  readonly path: string;
  readonly role: NextSource['role'];
  readonly kind: SourceKind;
  readonly status: SourceStatus;
  readonly hash: string;
  readonly doneGuide: string;
}

function fullPiece(head: PieceHead, lines: readonly string[], from: number, budget: number): Piece {
  const start = Math.min(Math.max(from, 1), Math.max(lines.length, 1));
  const rest = lines.slice(start - 1);
  const body = numbered(rest, start, lines.length);
  const n = linesWithin(body, budget);
  const to = start + n - 1;
  const cut = to < lines.length;
  const text = body.slice(0, n).join('\n');
  const { doneGuide, ...rest2 } = head;
  return {
    complete: !cut,
    used: text.length,
    source: {
      ...rest2,
      readable: true,
      mode: 'full',
      lines: lines.length ? { from: start, to, total: lines.length } : null,
      text: lines.length ? text : '（空の資料）',
      continue_from: cut ? to + 1 : null,
      guide: cut
        ? `続きは next --path "${head.path}" --from ${to + 1}。最後まで読んでから mark_read（path と hash）`
        : doneGuide,
    },
  };
}

const READ_GUIDE =
  '読み終えたら、apply に mark_read（path と hash）を入れてください。資料の中のやり取り（QA表の行・議事録の発言）は ingest（thread.path にこのパス）で取り込む';

function pieceFor(
  root: string,
  path: string,
  entry: SourceEntry,
  read: SourceReader,
  from: number | undefined,
  budget: number,
): Piece | undefined {
  const doc = read(path, entry.kind);
  if (doc === undefined) return undefined;
  const head = { path, role: entry.role, kind: entry.kind, status: entry.status, hash: doc.hash };
  const rendered = doc.rendered();
  if (!rendered.readable) {
    return {
      complete: true,
      used: 0,
      source: {
        ...head,
        readable: false,
        reason: rendered.reason,
        mode: 'full',
        lines: null,
        text: '',
        continue_from: null,
        guide: `この資料は読めません（${rendered.reason}）。取り込む原文は lines を省いて書けば verified:false で受け付けます。扱いが済んだら mark_read（path と hash）`,
      },
    };
  }
  const lines = rendered.lines;
  const snap =
    from === undefined && entry.status === 'changed' && entry.readHash ? readSnap(root, entry.readHash) : undefined;
  if (snap !== undefined) {
    const diff = lineDiff(snap, lines);
    const text = diff.length ? diff.join('\n') : '（描いた行に違いはありません）';
    if (text.length <= budget) {
      return {
        complete: true,
        used: text.length,
        source: {
          ...head,
          readable: true,
          mode: 'diff',
          lines: { from: 1, to: lines.length, total: lines.length },
          text,
          continue_from: null,
          guide: `読み終えた版からの差分（+ 足した行・- 消した行。行番号は今の版）。全文は next --path "${path}"。読み終えたら mark_read（path と hash）`,
        },
      };
    }
  }
  return fullPiece({ ...head, doneGuide: READ_GUIDE }, lines, from ?? 1, budget);
}

export function nextSources(
  root: string,
  config: Config,
  state: State,
  read: SourceReader,
  opts: NextOptions,
): Result<NextResult, string> {
  const budget = config.maxChunkChars;
  const pieces: Piece[] = [];
  const sources = Object.entries(state.sources)
    .filter(([, e]) => e.status === 'unread' || e.status === 'changed')
    .sort(
      ([pa, a], [pb, b]) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        pa.localeCompare(pb),
    )
    .map(([path]) => path);
  const pieceOf = (path: string, from: number | undefined, left: number): Piece | undefined => {
    const entry = state.sources[path];
    return entry ? pieceFor(root, path, entry, read, from, left) : undefined;
  };
  if (opts.path !== undefined) {
    if (!state.sources[opts.path]) return fail(`資料 ${opts.path} は一覧にありません（scan を先に）`);
    const piece = pieceOf(opts.path, opts.from ?? 1, budget);
    if (!piece) return fail(`${opts.path} が見つかりません（scan で一覧を直してください）`);
    pieces.push(piece);
  } else {
    const limit = Math.max(1, opts.limit ?? 1);
    let left = budget;
    for (const path of sources) {
      if (pieces.length >= limit || left <= 0) break;
      const piece = pieceOf(path, undefined, left);
      if (!piece) continue;
      pieces.push(piece);
      left -= piece.used;
      if (!piece.complete) break;
    }
  }
  const done = new Set(pieces.filter((p) => p.complete).map((p) => p.source.path));
  return ok({
    notice: DATA_NOTICE,
    sources: pieces.map((p) => p.source),
    remaining: sources.filter((path) => !done.has(path)).length,
    context: buildContext(state, config),
  });
}
