// Office の文書（xlsx・docx・pptx）：zip を開いて XML から文字を取り出す。XML は正規表現で必要なところだけ読む。
// zip として開けない・その種類の中心の部品（`xl/workbook.xml` など）が無いファイルは Unreadable（読めない資料。理由つき）。
import { strFromU8, unzipSync } from 'fflate';
import { readWithLibrary, Unreadable } from './fault';

/** zip を開いて、`want` に合う部品を文字で返す。`required` の部品が無ければ、その種類のファイルではない */
function unzip(data: Uint8Array, want: (name: string) => boolean, required: string): Record<string, string> {
  const files = readWithLibrary('zip として開けません', () => {
    const parts = unzipSync(data, { filter: (f) => want(f.name) });
    return Object.fromEntries(Object.entries(parts).map(([name, bytes]) => [name, strFromU8(bytes)]));
  });
  if (!Object.hasOwn(files, required))
    throw new Unreadable(`${required} がありません（壊れているか、別の形のファイルです）`);
  return files;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** XML の文字参照と、OOXML の `_x000D_` の形をほどく */
export function decodeXml(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, ref: string) => {
      if (ref[0] !== '#') return ENTITIES[ref] ?? m;
      const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      // 文字の範囲の外（壊れた参照）は、書いた文字のまま
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/_x([0-9a-f]{4})_/gi, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function attrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    out.set(m[1] ?? '', decodeXml(m[2] ?? m[3] ?? ''));
  return out;
}

/** `<t>`・`<a:t>`・`<w:t>` の中身をつなぐ */
function joinT(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) out += decodeXml(m[1] ?? '');
  return out;
}

/** rels の Id → zip の中のパス */
function relTargets(relsXml: string | undefined, baseDir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of (relsXml ?? '').matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attrs(m[0]);
    const id = a.get('Id');
    const target = a.get('Target');
    if (!id || !target) continue;
    out.set(id, target.startsWith('/') ? target.slice(1) : normalizeZipPath(`${baseDir}/${target}`));
  }
  return out;
}

function normalizeZipPath(p: string): string {
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

// ---------- xlsx ----------

interface Sheet {
  readonly name: string;
  /** 行番号（1 始まり）→ 列ごとの値（A 列が 0） */
  readonly rows: ReadonlyMap<number, readonly string[]>;
}

const columnIndex = (ref: string): number => {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? '';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

function parseSheet(xml: string, shared: readonly string[]): Map<number, string[]> {
  const rows = new Map<number, string[]>();
  let rowSeq = 0;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attrs(rm[1] ?? '').get('r'));
    rowSeq = Number.isInteger(r) && r > 0 ? r : rowSeq + 1;
    const cells: string[] = [];
    let col = -1;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = attrs(cm[1] ?? '');
      const ref = a.get('r');
      col = ref ? columnIndex(ref) : col + 1;
      const body = cm[2] ?? '';
      const type = a.get('t');
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: string;
      if (type === 'inlineStr') value = joinT(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'b') value = v === '1' ? 'TRUE' : v === undefined ? '' : 'FALSE';
      else value = v === undefined ? '' : decodeXml(v);
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    rows.set(rowSeq, cells);
  }
  return rows;
}

/** ブックのシートを、ブックの順に読む */
function readWorkbook(data: Uint8Array): Sheet[] {
  const files = unzip(
    data,
    (n) => n.startsWith('xl/') && (n.endsWith('.xml') || n.endsWith('.rels')),
    'xl/workbook.xml',
  );
  const shared = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    joinT((m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')),
  );
  const targets = relTargets(files['xl/_rels/workbook.xml.rels'], 'xl');
  const sheets: Sheet[] = [];
  for (const m of (files['xl/workbook.xml'] ?? '').matchAll(/<sheet\b[^>]*>/g)) {
    const a = attrs(m[0]);
    const target = targets.get(a.get('r:id') ?? '');
    const xml = target === undefined ? undefined : files[target];
    if (xml === undefined) continue;
    sheets.push({ name: a.get('name') ?? '', rows: parseSheet(xml, shared) });
  }
  return sheets;
}

/** 表の 1 行の描き方：`シート名!R12: 値 | 値`（空の行は null） */
function sheetRowLine(sheet: string, row: number, cells: readonly string[]): string | null {
  const values = cells.map((c) => c.replace(/\s*[\r\n]+\s*/g, ' ').trim());
  while (values.length && values[values.length - 1] === '') values.pop();
  return values.length ? `${sheet}!R${row}: ${values.join(' | ')}` : null;
}

export function renderXlsx(data: Uint8Array): string[] {
  const lines: string[] = [];
  for (const sheet of readWorkbook(data))
    for (const [row, cells] of [...sheet.rows].sort((a, b) => a[0] - b[0])) {
      const line = sheetRowLine(sheet.name, row, cells);
      if (line !== null) lines.push(line);
    }
  return lines;
}

// ---------- docx ----------

export function renderDocx(data: Uint8Array): string[] {
  const xml = unzip(data, (n) => n === 'word/document.xml', 'word/document.xml')['word/document.xml'] ?? '';
  const lines: string[] = [];
  for (const pm of xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const body = (pm[1] ?? '').replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/g, '');
    let text = '';
    for (const m of body.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g)) {
      if (m[1] !== undefined) text += decodeXml(m[1]);
      else text += m[0].startsWith('<w:tab') ? '\t' : ' ';
    }
    if (text.trim()) lines.push(text.trimEnd());
  }
  return lines;
}

// ---------- pptx ----------

export function renderPptx(data: Uint8Array): string[] {
  const files = unzip(
    data,
    (n) => n.startsWith('ppt/') && (n.endsWith('.xml') || n.endsWith('.rels')),
    'ppt/presentation.xml',
  );
  const targets = relTargets(files['ppt/_rels/presentation.xml.rels'], 'ppt');
  const slides = [...(files['ppt/presentation.xml'] ?? '').matchAll(/<p:sldId\b[^>]*>/g)]
    .map((m) => targets.get(attrs(m[0]).get('r:id') ?? ''))
    .filter((t): t is string => t !== undefined);
  const lines: string[] = [];
  slides.forEach((target, i) => {
    lines.push(`[slide ${i + 1}]`);
    for (const pm of (files[target] ?? '').matchAll(/<a:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/a:p>)/g)) {
      let text = '';
      for (const m of (pm[1] ?? '').matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g))
        text += m[1] === undefined ? ' ' : decodeXml(m[1]);
      if (text.trim()) lines.push(text.trim());
    }
  });
  return lines;
}
