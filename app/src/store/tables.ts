// 表（Excel・CSV）の取り込み：設定の tables から、見出しで列を引いて、確認事項の行にする。
import {
  type Config,
  fail,
  type ImportedRow,
  ITEM_ID,
  ITEM_STATUSES,
  type ItemStatus,
  lookupParty,
  ok,
  type Result,
  type TableConfig,
} from '../shared';
import { readIfExists, sha256 } from './files';
import { matcher } from './glob';
import { readWorkbook, sheetRowLine } from './ooxml';
import { sourcePath } from './paths';
import { decodeText, kindOf, splitLines } from './render';
import { walkProject } from './scan';

/** 表の 1 行：値と、資料を描いたときの行（根拠になる） */
interface TableRow {
  readonly n: number;
  readonly cells: readonly string[];
  readonly lines: [number, number];
  readonly quote: string;
}

/** CSV・TSV を読む（引用符の中の改行・区切り・"" に対応）。各行の、元の行番号の範囲つき */
export function parseDelimited(text: string, delim: string): { cells: string[]; start: number; end: number }[] {
  const records: { cells: string[]; start: number; end: number }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRecord = (): void => {
    cells.push(cell);
    if (cells.length > 1 || cells[0] !== '') records.push({ cells, start, end: line });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      line++;
      start = line;
    } else cell += ch;
  }
  if (cell !== '' || cells.length) endRecord();
  return records;
}

function readCsv(bytes: Uint8Array, delim: string): TableRow[] {
  const text = decodeText(bytes);
  const physical = splitLines(text);
  return parseDelimited(text, delim).map((r, i) => ({
    n: i + 1,
    cells: r.cells,
    lines: [r.start, r.end],
    quote: physical[r.start - 1] ?? '',
  }));
}

function readSheet(bytes: Uint8Array, sheetName: string | undefined): Result<TableRow[], string> {
  const sheets = readWorkbook(bytes);
  const sheet = sheetName === undefined ? sheets[0] : sheets.find((s) => s.name === sheetName);
  if (!sheet) return fail(sheetName === undefined ? 'シートがありません' : `シート「${sheetName}」がありません`);
  // 描いた行の番号（renderXlsx と同じ順：シートの順・行の順・空の行を除く）
  let lineNo = 0;
  const rows: TableRow[] = [];
  for (const s of sheets) {
    for (const [n, cells] of [...s.rows].sort((a, b) => a[0] - b[0])) {
      const line = sheetRowLine(s.name, n, cells);
      if (line === null) continue;
      lineNo++;
      if (s === sheet) rows.push({ n, cells, lines: [lineNo, lineNo], quote: line });
    }
  }
  return ok(rows);
}

const headerKey = (s: string): string => s.normalize('NFKC').trim();

function rowsOfTable(
  rel: string,
  rows: readonly TableRow[],
  table: TableConfig,
  config: Config,
  hash: string,
  warnings: string[],
): Result<ImportedRow[], string> {
  const header = rows.find((r) => r.n === table.headerRow);
  if (!header) return fail(`${rel}：見出しの行（${table.headerRow} 行目）がありません`);
  const columns = new Map(header.cells.map((c, i) => [headerKey(c), i]));
  const col = (name: string | undefined): number | undefined =>
    name === undefined ? undefined : columns.get(headerKey(name));
  const missing = Object.entries(table.columns)
    .filter(([, name]) => name !== undefined && col(name) === undefined)
    .map(([, name]) => `「${name}」`);
  if (missing.length) return fail(`${rel}：見出しに ${missing.join('・')} がありません`);
  const party = lookupParty(config);
  const out: ImportedRow[] = [];
  for (const row of rows) {
    if (row.n <= table.headerRow) continue;
    const cell = (name: string | undefined): string | undefined => {
      const i = col(name);
      return i === undefined ? undefined : (row.cells[i] ?? '').trim();
    };
    const id = cell(table.columns.id);
    const text = cell(table.columns.text);
    if (!id) continue;
    if (Object.entries(table.skip).some(([name, values]) => values.includes(cell(name) ?? ''))) continue;
    if (!text) {
      warnings.push(`${rel}#${id}：文が空なので取り込みません`);
      continue;
    }
    const rawStatus = cell(table.columns.status);
    let status: ItemStatus | undefined;
    if (rawStatus) {
      status = table.statusMap[rawStatus] ?? ITEM_STATUSES.find((s) => s === rawStatus);
      if (status === undefined)
        warnings.push(`${rel}#${id}：状態「${rawStatus}」は statusMap に無いので、状態は直しません`);
    }
    const rawParty = cell(table.columns.party);
    const answer = cell(table.columns.answer);
    const answerFrom = cell(table.columns.answerFrom);
    const answerAt = cell(table.columns.answerAt);
    const background = cell(table.columns.background);
    const ronten = cell(table.columns.ronten);
    out.push({
      ref: `${rel}#${id}`,
      ext: id,
      text,
      ...(ronten && ITEM_ID.test(ronten) ? { ronten } : {}),
      ...(background === undefined ? {} : { background }),
      ...(rawParty === undefined ? {} : { party: rawParty ? party(rawParty) : null }),
      ...(status === undefined ? {} : { status }),
      ...(answer === undefined
        ? {}
        : { answer: answer ? { text: answer, from: answerFrom || null, at: answerAt || null } : null }),
      evidence: { path: rel, lines: row.lines, quote: row.quote, hash, verified: true, outdated: false },
    });
  }
  return ok(out);
}

export interface TableRead {
  readonly rows: ImportedRow[];
  readonly files: string[];
  readonly warnings: string[];
}

/** 設定の tables のすべてのファイルを読む */
export function readTables(root: string, config: Config): Result<TableRead, string> {
  const all = walkProject(root, config);
  const rows: ImportedRow[] = [];
  const files: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  for (const table of config.tables) {
    const match = matcher([table.glob]);
    const targets = all.filter(match);
    if (targets.length === 0) warnings.push(`tables の「${table.glob}」に当たるファイルがありません`);
    for (const rel of targets) {
      const bytes = readIfExists(sourcePath(root, rel));
      if (bytes === undefined) continue;
      const kind = kindOf(rel);
      const lower = rel.toLowerCase();
      let parsed: Result<TableRow[], string>;
      if (kind === 'xlsx') parsed = readSheet(bytes, table.sheet);
      else if (lower.endsWith('.csv')) parsed = ok(readCsv(bytes, ','));
      else if (lower.endsWith('.tsv')) parsed = ok(readCsv(bytes, '\t'));
      else parsed = fail('表は xlsx・xlsm・csv・tsv だけ取り込めます');
      if (!parsed.ok) {
        errors.push(...parsed.errors.map((e) => (e.startsWith(rel) ? e : `${rel}：${e}`)));
        continue;
      }
      const r = rowsOfTable(rel, parsed.value, table, config, sha256(bytes), warnings);
      if (!r.ok) {
        errors.push(...r.errors);
        continue;
      }
      files.push(rel);
      rows.push(...r.value);
    }
  }
  return errors.length ? fail(...errors) : ok({ rows, files, warnings });
}
