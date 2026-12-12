// 資料を「行の列」に描く（docs/design.md「資料の行」）。根拠の行番号は、この行の番号（1 始まり）。
import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SourceKind } from '../shared';
import { renderDrawio } from './drawio';
import { Unreadable } from './fault';
import { errnoOf } from './files';
import { renderDocx, renderPptx, renderXlsx } from './ooxml';

export type Rendered =
  | { readonly readable: true; readonly lines: readonly string[] }
  | { readonly readable: false; readonly reason: string };

const TEXT_EXTENSIONS = new Set(
  (
    'md markdown txt text csv tsv json jsonl yaml yml toml ini cfg conf env html htm xml xhtml mmd mermaid svg ' +
    'puml plantuml rst adoc org tex log sql graphql gql ts tsx js jsx mjs cjs css scss less py rb go rs java kt kts swift ' +
    'c h cc cpp hpp cs php pl sh bash zsh ps1 bat vue svelte properties gradle tf hcl proto'
  ).split(' '),
);

export function kindOf(file: string): SourceKind {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (ext === 'docx' || ext === 'pptx' || ext === 'pdf' || ext === 'drawio') return ext;
  return TEXT_EXTENSIONS.has(ext) ? 'text' : 'binary';
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const shiftJis = new TextDecoder('shift_jis');

/** UTF-8 として読めなければ Shift_JIS */
export function decodeText(data: Uint8Array): string {
  let text: string;
  try {
    text = utf8.decode(data);
  } catch {
    // 想定内：UTF-8 でない文字の並び（fatal の TextDecoder が投げるのはこれだけ）。日本の資料の古い文字コードとして読み直す
    //（Shift_JIS の decoder は fatal でないので、読めない文字は置き換えの文字になり、投げない）
    text = shiftJis.decode(data);
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** pdftotext（外のコマンド）の失敗は、無い・PDF が壊れているなど、どれも資料の側の想定する失敗：読めない資料にする */
function renderPdf(file: string): Rendered {
  try {
    const out = cp.execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], {
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { readable: true, lines: splitLines(out.toString('utf8').replace(/\f/g, '')) };
  } catch (e) {
    if (errnoOf(e) === 'ENOENT') return { readable: false, reason: 'pdftotext が無いため PDF を読めません' };
    return { readable: false, reason: `pdftotext が失敗しました：${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * 描く。壊れた・未対応のファイル（Unreadable）は readable: false（理由つき）に縮退する（設計原則 5）。
 * それ以外の例外は ronten の不具合（Defect）なので、縮退させずに上げる
 */
export function renderFile(file: string, kind: SourceKind, data?: Uint8Array): Rendered {
  if (kind === 'binary') return { readable: false, reason: 'この種類のファイルは読めません' };
  if (kind === 'pdf') return renderPdf(file);
  const bytes = data ?? fs.readFileSync(file);
  try {
    switch (kind) {
      case 'text':
        return { readable: true, lines: splitLines(decodeText(bytes)) };
      case 'xlsx':
        return { readable: true, lines: renderXlsx(bytes) };
      case 'docx':
        return { readable: true, lines: renderDocx(bytes) };
      case 'pptx':
        return { readable: true, lines: renderPptx(bytes) };
      case 'drawio':
        return { readable: true, lines: renderDrawio(decodeText(bytes)) };
    }
  } catch (e) {
    if (e instanceof Unreadable) return { readable: false, reason: `ファイルを開けません：${e.message}` };
    throw e;
  }
}
