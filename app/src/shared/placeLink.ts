// 画面の場所を指すリンク：`<画面の URL>/#/<場所>`。場所は ID（I-003・S-012・M-0045・D-0007・A-002・P-001）か画面の名前。
// `#` の後ろはサーバーに送られないので、手元・ホスト・build の単体 HTML のどれでも同じ書き方で開ける。
// 書くのは CLI（open・find・show）・ホストの MCP・画面、読むのは画面（web/route.ts）。開く先の決め方もここ 1 か所。
import { ID_KINDS, type IdKind, type IssueId, idPattern, type MaterialId, type MessageId, type ThreadId } from './ids';
import type { View } from './model';

/** 名前で開ける画面：きょう・論点・ボード・未分類・資料・まとめ・まとめの図・人 */
export const LINK_PAGES = ['home', 'issues', 'board', 'unsorted', 'materials', 'report', 'map', 'people'] as const;
export type LinkPage = (typeof LINK_PAGES)[number];

export type PlaceLink =
  | { readonly kind: 'page'; readonly page: LinkPage }
  | { readonly kind: 'id'; readonly id: string; readonly of: IdKind };

const KINDS = Object.keys(ID_KINDS) as IdKind[];

/** 場所の文字（ID か画面の名前）を読む。どちらでもなければ null */
export function parsePlace(text: string): PlaceLink | null {
  const page = LINK_PAGES.find((p) => p === text);
  if (page) return { kind: 'page', page };
  const of = KINDS.find((k) => idPattern(k).test(text));
  return of ? { kind: 'id', id: text, of } : null;
}

/** URL の `#` から後ろ */
export const hashOf = (place: string): string => `#/${place}`;

/** `location.hash` から場所を読む（`#/` で始まらない・知らない場所は null） */
export const parseHash = (hash: string): PlaceLink | null => (hash.startsWith('#/') ? parsePlace(hash.slice(2)) : null);

/** ID を開いたときの行き先（メッセージはその発言、決定は根拠の発言のあるスレッド。無ければ論点） */
export type IdTarget =
  | { readonly kind: 'issue'; readonly issue: IssueId }
  | { readonly kind: 'thread'; readonly thread: ThreadId; readonly message: MessageId | null }
  | { readonly kind: 'material'; readonly material: MaterialId }
  | { readonly kind: 'people' };

const issueTarget = (view: View, id: string | null): IdTarget | null => {
  const issue = id === null ? undefined : view.issues.find((i) => i.id === id);
  return issue ? { kind: 'issue', issue: issue.id } : null;
};
const materialTarget = (view: View, id: string | null): IdTarget | null => {
  const material = id === null ? undefined : view.materials.find((m) => m.id === id);
  return material ? { kind: 'material', material: material.id } : null;
};

function messageTarget(view: View, id: string): IdTarget | null {
  for (const t of view.threads) {
    const m = t.messages.find((x) => x.id === id);
    if (m) return { kind: 'thread', thread: t.id, message: m.id };
  }
  const m = view.asks.find((x) => x.id === id);
  return m ? (materialTarget(view, m.material) ?? issueTarget(view, m.issue)) : null;
}

/** ID を開いたときの行き先。画面に出ていないもの（無い・削除した・まとめた論点・案件の全体の問い）は null */
export function idTarget(view: View, id: string): IdTarget | null {
  const link = parsePlace(id);
  if (link?.kind !== 'id') return null;
  switch (link.of) {
    case 'person':
      return view.people.some((p) => p.id === id) ? { kind: 'people' } : null;
    case 'issue':
      return issueTarget(view, id);
    case 'thread': {
      const thread = view.threads.find((t) => t.id === id);
      return thread ? { kind: 'thread', thread: thread.id, message: null } : null;
    }
    case 'message':
      return messageTarget(view, id);
    case 'decision': {
      const d = view.decisions.find((x) => x.id === id);
      if (!d) return null;
      const thread = view.threads.find((t) => t.id === d.thread);
      if (!thread) return issueTarget(view, d.issue);
      const basis = thread.messages.find((m) => m.id === d.message);
      return { kind: 'thread', thread: thread.id, message: basis?.id ?? null };
    }
    case 'material':
      return materialTarget(view, id);
  }
}

/** 開けない ID の理由（CLI の open と、画面がリンクを開けなかったときの知らせで同じ文） */
export const unopenable = (view: View, id: string): string =>
  view.trash.some((t) => t.id === id)
    ? `${id} は削除したものです。画面の「削除したもの」から戻すと開けます。`
    : `${id} は開けません。番号が違うか、削除・まとめた論点の中のものか、開く場所の無いものです。`;

/** ID → 画面の URL を作る（開けないものは undefined）。base は画面の URL（`http://127.0.0.1:4310`）。合言葉は入れない */
export const linker =
  (view: View, base: string) =>
  (id: string): string | undefined =>
    idTarget(view, id) === null ? undefined : `${base}/${hashOf(id)}`;
