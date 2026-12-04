// 既存の確認一覧（表）の取り込み：`origin.ref` が同じ確認事項は文と状態を直し、無ければ未分類で足す。
// 回答の列は回答（`via: 'table'`）にする。表から来た最新の回答と文が違えば（無ければ）、上書きせずに足す。

import { addAnswer, answersOf, latestAnswer } from './answers';
import { itemId } from './ids';
import { clip } from './labels';
import type { Evidence, Item, ItemStatus, State } from './model';
import type { Applied } from './ops/context';
import { fail, ok, type Result } from './result';

/** 表の 1 行（store が表を読んで作る）。省いた欄は直さない */
export interface ImportedRow {
  /** `path#IDの値` */
  readonly ref: string;
  /** ID の値（相手の道具の参照） */
  readonly ext: string;
  readonly text: string;
  readonly background?: string;
  /** そろえた確認先。知らない名前は null */
  readonly party?: string | null;
  readonly status?: ItemStatus;
  readonly answer?: { readonly text: string; readonly from: string | null; readonly at: string | null } | null;
  /** ronten の確認事項の ID（相手の台帳に、export の質問を貼ったときの列）。あれば、その確認事項に戻す */
  readonly ronten?: string;
  /** その行を描いた行 */
  readonly evidence: Evidence;
}

/** 表から来た、確認事項の最新の回答と文が違えば（無ければ）足す。足したら回答の ID */
function addTableAnswer(s: State, item: Item, row: ImportedRow, now: string): string | null {
  const answer = row.answer;
  if (!answer?.text.trim()) return null;
  const latest = latestAnswer(answersOf(s, item.id), 'table');
  if (latest && latest.text.trim() === answer.text.trim()) return null;
  // 表に状態の列があれば、その状態を保つ（回答の記録で「答えあり」に変えない）
  const status = item.status;
  const added = addAnswer(s, {
    item: item.id,
    text: answer.text,
    from: answer.from,
    at: answer.at,
    via: 'table',
    evidence: row.evidence,
    ext: row.ext,
    explored: false,
    exploredNote: '',
    recorded: now,
  });
  if (row.status !== undefined) item.status = status;
  return added.id;
}

/** 取り込む。変わったものがあれば、往復の番号（`seq.round`）を 1 進める */
export function applyImportedRows(state: State, rows: readonly ImportedRow[], now: string): Result<Applied, string> {
  const seen = new Set<string>();
  for (const { ref } of rows) {
    if (seen.has(ref)) return fail(`表に同じ ID の行が 2 つあります：${ref}`);
    seen.add(ref);
  }
  const s = structuredClone(state);
  const byRef = new Map(
    Object.values(s.items).flatMap((i) => (i.origin.ref === null ? [] : [[i.origin.ref, i] as const])),
  );
  const changes: string[] = [];
  for (const row of rows) {
    // 相手の台帳に ronten の質問を貼った行は、ronten の ID で同じ確認事項に戻す（重複を作らない）
    const sameId = row.ronten ? s.items[row.ronten] : undefined;
    const found = byRef.get(row.ref) ?? sameId;
    if (!found) {
      s.seq.item += 1;
      const id = itemId(s.seq.item);
      const item: Item = {
        id,
        issue: null,
        text: row.text,
        background: row.background ?? '',
        party: row.party ?? null,
        kind: 'question',
        status: row.status ?? 'open',
        tags: [],
        evidence: [row.evidence],
        origin: { type: 'imported', ref: row.ref },
        ext: row.ext,
        from: null,
        draft: null,
        // 相手の台帳にある質問は、もう相手に届いている
        askedAt: now,
        letter: null,
        hidden: false,
        created: now,
        updated: now,
      };
      s.items[id] = item;
      const answer = addTableAnswer(s, item, row, now);
      changes.push(`${id}「${clip(row.text)}」を表から取り込んだ（${row.ref}${answer ? `・回答 ${answer}` : ''}）`);
      continue;
    }
    const item = found;
    const what: string[] = [];
    // ronten の ID で戻した行は、こちらの質問を相手の台帳に写したもの。文はこちらのものを保つ
    if (found !== sameId && item.text !== row.text) {
      item.text = row.text;
      what.push('文');
    }
    if (row.background !== undefined && item.background !== row.background) {
      item.background = row.background;
      what.push('背景');
    }
    if (row.party !== undefined && item.party !== row.party) {
      item.party = row.party;
      what.push('確認先');
    }
    if (row.status !== undefined && item.status !== row.status) {
      item.status = row.status;
      what.push('状態');
    }
    if (item.ext === null) item.ext = row.ext;
    if (item.askedAt === null) {
      item.askedAt = now;
      if (item.status === 'open') item.status = 'asking';
      what.push('相手に届いた');
    }
    item.evidence = [row.evidence];
    if (what.length) {
      item.updated = now;
      changes.push(`${item.id} の${what.join('・')}を表から直した（${row.ref}）`);
    }
    const answer = addTableAnswer(s, item, row, now);
    if (answer) changes.push(`${item.id} に表の回答 ${answer} を足した：「${clip(row.answer?.text ?? '', 60)}」`);
  }
  if (changes.length) s.seq.round += 1;
  return ok({ state: s, changes });
}
