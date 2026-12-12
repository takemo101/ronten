// draw.io（.drawio）：ページごとに `[page N] ページ名` の見出しと、図形・線の文字（1 行＝表示の 1 行）を出す。
// 図形の文字は HTML（<br>・<div> など）を含むので、改行にしてからタグを外す。圧縮されたページ（deflate＋base64）も読む。
import { inflateSync, strFromU8 } from 'fflate';
import { readWithLibrary } from './fault';
import { decodeXml } from './ooxml';

/** XML の 5 つのほかに、図形の HTML でよく出る文字参照 */
const HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  yen: '¥',
  copy: '©',
};

/** 図形の文字（HTML のことがある）を、表示の行にする */
function labelLines(raw: string): string[] {
  const text = decodeXml(
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:div|p|li|tr|h\d)>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&(\w+);/g, (m, name: string) => HTML_ENTITIES[name] ?? m),
  ).replace(/\u00a0/g, ' ');
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/** 圧縮されたページ：base64 → raw deflate → URI エンコードの XML。ほどけなければ Unreadable */
function inflatePage(body: string): string {
  return readWithLibrary('圧縮されたページを展開できません', () => {
    const bytes = Uint8Array.from(atob(body.trim()), (c) => c.charCodeAt(0));
    return decodeURIComponent(strFromU8(inflateSync(bytes)));
  });
}

export function renderDrawio(xml: string): string[] {
  const lines: string[] = [];
  let page = 0;
  for (const m of xml.matchAll(/<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/g)) {
    page += 1;
    const name = decodeXml(/\bname\s*=\s*"([^"]*)"/.exec(m[1] ?? '')?.[1] ?? '');
    lines.push(`[page ${page}] ${name}`.trimEnd());
    const body = m[2] ?? '';
    const model = body.includes('<mxGraphModel') ? body : inflatePage(body);
    // UserObject は label、mxCell は value に文字を持つ。並びは図の定義の順
    for (const cell of model.matchAll(
      /<(?:UserObject|object)\b[^>]*?\blabel\s*=\s*"([^"]*)"|<mxCell\b[^>]*?\bvalue\s*=\s*"([^"]*)"/g,
    )) {
      lines.push(...labelLines(decodeXml(cell[1] ?? cell[2] ?? '')));
    }
  }
  return lines;
}
