// 変更の文（往復の記録・論点の経緯・画面の受信箱に出る、人と AI が読む短い文）の部品。
import { clip, issueLabel } from '../labels';
import { plainOf } from '../markdown';
import type { Issue, State } from '../model';
import { mustIssue } from './refs';

/** 変更の文に引く論点（null は未分類） */
export const issueText = (s: State, id: string | null): string =>
  id === null ? '未分類' : issueLabel(mustIssue(s, id));

export const placeLabel = (issue: Issue | null): string => (issue ? issueLabel(issue) : '未分類');

export const tagsLabel = (tags: readonly string[]): string =>
  tags.length ? tags.map((t) => `「${t}」`).join('・') : '（なし）';

export const quoted = (text: string, max = 60): string => `「${clip(text, max)}」`;

/** Markdown で書く文（結論・わかっていること・メモ・AI の答え）を、記号を外して引く */
export const quotedPlain = (text: string, max = 60): string => quoted(plainOf(text), max);
