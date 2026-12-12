// 論点を探す欄：文字で探す・（間に置くもの）・章。論点の一覧とボードで同じ条件を共有する（store の query と filter.chapter）。
// 章が 1 つしか無ければ、章の欄は出さない。
import { Search } from 'lucide-react';
import type { ReactNode } from 'react';
import type { View } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { chapterLabel, chaptersOf } from '../issues';

export function IssueFind({
  view,
  className,
  children,
}: {
  readonly view: View;
  /** 探す欄の class（ボードは幅の違う `search board-find`） */
  readonly className: string;
  /** 探す欄と章の間に置くもの（一覧の絞り込みの札） */
  readonly children?: ReactNode;
}) {
  const store = useRontenStore();
  const query = useRonten((s) => s.query);
  const chapter = useRonten((s) => s.filter.chapter);
  const chapters = chaptersOf(view);
  return (
    <>
      <label className={className}>
        <Search className="ic-s" aria-hidden="true" />
        <span className="sr-only">論点を探す</span>
        <input
          type="search"
          value={query}
          placeholder="探す（題・相手の名前）"
          onChange={(e) => store.getState().setQuery(e.target.value)}
        />
      </label>
      {children}
      {chapters.length > 1 ? (
        <label className="inline-field">
          <span className="sr-only">章</span>
          <select
            value={chapter ?? '*'}
            onChange={(e) => store.getState().setFilter({ chapter: e.target.value === '*' ? null : e.target.value })}
          >
            <option value="*">すべての章</option>
            {chapters.map((c) => (
              <option key={c} value={c}>
                {chapterLabel(c)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </>
  );
}
