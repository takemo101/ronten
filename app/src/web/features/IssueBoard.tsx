// 論点のボード：論点を列（あなたの確認｜AI の番｜返事待ち｜結論の案｜確定）に並べて見る。列は view から導く（web/board.ts）。
// カードを押すとその論点を開く（論点の頭の「← ボード」でボードへ戻り、開いていた論点のカードが見える位置へ送る）。
// カードを動かして列を変えることはしない（決める操作は論点の画面のカードで）。
// 頭：「一覧｜ボード」・文字で探す・章（一覧と同じ条件を共有する）。列は横に並べ（入りきらなければ横にスクロール）、列の中だけ縦にスクロール。
// カード：題・章・（結論の案の列は）だれの番・（結論の案・確定の列は）結論の最初の数行（全部はカードを押して論点で読む）・
// スレッドの数・確認待ち・返事待ち（遅れ）・最後に動いた日。
import { Search } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { plainOf } from '../../shared/markdown';
import type { View, ViewIssue } from '../../shared/model';
import { aiTurn, BOARD_LABELS, type BoardColumn, boardLanes } from '../board';
import { useRonten, useRontenStore } from '../context';
import { chapterLabel, chaptersOf, filterIssues } from '../issues';
import { formatDay } from '../when';
import { IssuesViewSwitch } from './IssueList';

export function IssueBoard({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const query = useRonten((s) => s.query);
  const chapter = useRonten((s) => s.filter.chapter);
  const chapters = chaptersOf(view);
  const lanes = boardLanes(view, filterIssues(view, query, { show: 'all', chapter }));
  const unsorted = view.threads.filter((t) => t.issue === null).length;
  const root = useRef<HTMLElement>(null);
  // ボードへ戻ったとき：開いていた論点のカードが見える位置へ送り、そこに焦点を置く
  // biome-ignore lint/correctness/useExhaustiveDependencies: ボードを開いたときだけ動かす
  useLayoutEffect(() => {
    const opened = store.getState().opened;
    if (opened?.kind !== 'issue') return;
    const card = root.current?.querySelector<HTMLElement>(`.board-card[data-issue="${opened.id}"]`);
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    card?.focus({ preventScroll: true });
  }, []);
  return (
    <section ref={root} className="board" aria-label="論点のボード">
      <div className="board-head">
        <h2 className="side-title">
          論点 <span className="num muted">{view.issues.length}</span>
        </h2>
        <IssuesViewSwitch />
        <label className="search board-find">
          <Search className="ic-s" aria-hidden="true" />
          <span className="sr-only">論点を探す</span>
          <input
            type="search"
            value={query}
            placeholder="探す（題・相手の名前）"
            onChange={(e) => store.getState().setQuery(e.target.value)}
          />
        </label>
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
        {unsorted > 0 ? (
          <button type="button" className="btn quiet compact" onClick={() => store.getState().openUnsorted()}>
            未分類のスレッド（{unsorted}）
          </button>
        ) : null}
      </div>
      <div className="board-lanes">
        {lanes.map((lane) => (
          <section key={lane.column} className="lane" data-column={lane.column} aria-labelledby={`lane-${lane.column}`}>
            <h3 id={`lane-${lane.column}`} className="lane-head">
              {BOARD_LABELS[lane.column]}
              <span className="num lane-count">{lane.issues.length}</span>
            </h3>
            {lane.issues.length === 0 ? (
              <p className="lane-empty">なし</p>
            ) : (
              <ul className="lane-cards">
                {lane.issues.map((issue) => (
                  <li key={issue.id}>
                    <BoardCard view={view} issue={issue} column={lane.column} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

function BoardCard({
  view,
  issue,
  column,
}: {
  readonly view: View;
  readonly issue: ViewIssue;
  readonly column: BoardColumn;
}) {
  const store = useRontenStore();
  const c = issue.counts;
  return (
    <button
      type="button"
      className="board-card"
      title={issue.id}
      data-issue={issue.id}
      onClick={() => store.getState().openIssue(issue.id)}
    >
      <span className="board-title">{issue.title}</span>
      {issue.chapter === null ? null : <span className="tag">{chapterLabel(issue.chapter)}</span>}
      {column === 'proposed' ? (
        // 結論の案の列は、だれが動くかを列の名前で言えないので、だれの番の印を添える
        <span className="turn-mark" data-turn={aiTurn(view, issue) ? 'ai' : 'you'}>
          {aiTurn(view, issue) ? 'AI の番' : 'あなたの確認'}
        </span>
      ) : null}
      {(column === 'proposed' || column === 'settled') && issue.conclusion ? (
        <span className="board-concl small">{plainOf(issue.conclusion.text)}</span>
      ) : null}
      <span className="board-counts small">
        <span>スレッド {c.threads}</span>
        {c.pending > 0 ? <span className="pending-text">確認待ち {c.pending}</span> : null}
        {c.waiting > 0 ? (
          <span>
            返事待ち {c.waiting}
            {c.late > 0 ? <span className="warn-text">（遅れ {c.late}）</span> : null}
          </span>
        ) : null}
      </span>
      <span className="board-foot num">{formatDay(issue.activity)}</span>
    </button>
  );
}
