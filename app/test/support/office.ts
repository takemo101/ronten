// テストの中で、小さな Excel・Word・PowerPoint を作る（fflate で zip にする）。
import { strToU8, zipSync } from 'fflate';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const zip = (files: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));

const colName = (i: number): string => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** シート名 → 行の列（null は空の行。数値は数値のセル。文字は共有文字列。`{inline}` はインライン文字列） */
export type SheetRows = readonly (readonly (string | number | { inline: string } | null)[] | null)[];

export function makeXlsx(sheets: Record<string, SheetRows>): Uint8Array {
  const shared: string[] = [];
  const files: Record<string, string> = {};
  const names = Object.keys(sheets);
  names.forEach((name, si) => {
    const rows = sheets[name] ?? [];
    const rowXml = rows
      .map((row, ri) => {
        if (row === null) return '';
        const cells = row
          .map((v, ci) => {
            const r = `${colName(ci)}${ri + 1}`;
            if (v === null) return '';
            if (typeof v === 'number') return `<c r="${r}"><v>${v}</v></c>`;
            if (typeof v === 'object') return `<c r="${r}" t="inlineStr"><is><t>${esc(v.inline)}</t></is></c>`;
            shared.push(v);
            return `<c r="${r}" t="s"><v>${shared.length - 1}</v></c>`;
          })
          .join('');
        return `<row r="${ri + 1}">${cells}</row>`;
      })
      .join('');
    files[`xl/worksheets/sheet${si + 1}.xml`] =
      `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
  });
  files['xl/workbook.xml'] =
    `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
      .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`;
  files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0"?><Relationships>${names
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('')}</Relationships>`;
  files['xl/sharedStrings.xml'] =
    `<?xml version="1.0"?><sst>${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`;
  return zip(files);
}

export function makeDocx(paragraphs: readonly string[]): Uint8Array {
  const body = paragraphs
    .map(
      (p) =>
        `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${p
          .split('\t')
          .map((part, i) => `${i ? '<w:r><w:tab/></w:r>' : ''}<w:r><w:t xml:space="preserve">${esc(part)}</w:t></w:r>`)
          .join('')}</w:p>`,
    )
    .join('');
  return zip({
    'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`,
  });
}

/** スライドごとの段落 */
export function makePptx(slides: readonly (readonly string[])[]): Uint8Array {
  const files: Record<string, string> = {};
  slides.forEach((paras, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] =
      `<?xml version="1.0"?><p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:txBody>${paras
        .map((t) => `<a:p><a:r><a:t>${esc(t)}</a:t></a:r></a:p>`)
        .join('')}<a:p/></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  });
  // 並びは presentation.xml の順（ファイル名の順と逆にして、それに従うことを確かめられるようにする）
  const order = slides.map((_, i) => i).reverse();
  files['ppt/presentation.xml'] = `<?xml version="1.0"?><p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>${order
    .map((i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
    .join('')}</p:sldIdLst></p:presentation>`;
  files['ppt/_rels/presentation.xml.rels'] = `<?xml version="1.0"?><Relationships>${slides
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="slide" Target="slides/slide${i + 1}.xml"/>`)
    .join('')}</Relationships>`;
  return zip(files);
}
