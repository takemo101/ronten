// 変更の文（往復の記録・画面の受信箱に出る、人と AI が読む短い文）の部品。
import { clip, issueLabel, materialLabel, personLabel, threadLabel } from '../labels';
import { plainOf } from '../markdown';
import type { Message, State } from '../model';
import { mustIssue, mustMaterial, mustPerson, mustThread } from './refs';

/** 変更の文に引く論点（null は未分類） */
export const issueText = (s: State, id: string | null): string =>
  id === null ? '未分類' : issueLabel(mustIssue(s, id));

export const threadText = (s: State, id: string): string => threadLabel(mustThread(s, id));

export const personText = (s: State, id: string): string => personLabel(mustPerson(s, id));

export const materialText = (s: State, id: string): string => `資料 ${materialLabel(mustMaterial(s, id))}`;

/** 変更の文に引く発言（`M-0016（小林「一覧は、電話した…」）`。発言者は名簿の人・名簿に無い名前・どちらも無ければ AI） */
export const messageText = (s: State, m: Pick<Message, 'id' | 'by' | 'name' | 'text'>): string =>
  `${m.id}（${m.by !== null ? mustPerson(s, m.by).name : (m.name ?? 'AI')}${quotedPlain(m.text, 30)}）`;

/** 人の列（`P-002「山田」・P-003「佐藤」`） */
export const peopleText = (s: State, ids: readonly string[]): string => ids.map((id) => personText(s, id)).join('・');

export const quoted = (text: string, max = 40): string => `「${clip(text, max)}」`;

/** Markdown で書く文（結論・AI の注記）を、記号を外して引く */
export const quotedPlain = (text: string, max = 40): string => quoted(plainOf(text), max);

/** スレッドを移した文（`S-001「…」を I-002「…」に移した`・`…を未分類に戻した`） */
export const movedText = (s: State, thread: string, issue: string | null): string =>
  `${threadText(s, thread)}を${issue === null ? '未分類に戻した' : ` ${issueText(s, issue)}に移した`}`;
