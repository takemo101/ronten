// 論点のボード：論点を列に並べて見る（列は状態から導く。web/board.ts）。カードを押すとそのルームを開く（← でボードへ）。決める操作はルームで。
// 頭：「一覧｜ボード」・文字で探す・絞り込み（一覧と同じ条件を共有する）・付いている条件・まだ論点に入っていない質問。
// 列は横に並べ（入りきらなければ横にスクロール）、各列の中だけが縦にスクロールする。空の列は「なし」。
// カード：題・（見直しと、保留の列でない保留の論点は）結論の進み具合・（結論の案の列は）だれの番・次の一手・札（2 つまで）・タグ・期限（過ぎていれば注意の色）・最後に動いた日。
import { ListFilter, Search } from 'lucide-react';
import type { View, ViewIssue } from '../../shared/model';
import { BOARD_LABELS, type BoardColumn, boardLanes, isLate } from '../board';
import { useRonten, useRontenStore } from '../context';
import { lastActivity, nextStep, roomFilterCount, rowFlags } from '../rooms';
import { dateKey, formatDay, formatDue } from '../when';
import { Conditions, Flags, IssuesViewSwitch, StageMark, TagList, TurnMark } from './parts';
import { clearAll, FilterPanel, roomConditions } from './RoomList';

export function IssueBoard({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const query = useRonten((s) => s.query);
  const filter = useRonten((s) => s.roomFilter);
  const open = useRonten((s) => s.filterOpen);
  const lanes = boardLanes(view, query, filter);
  const used = roomFilterCount(filter);
  const shown = lanes.reduce((n, l) => n + l.issues.length, 0);
  const today = dateKey(new Date());
  const { setFilterOpen } = store.getState();

  return (
    <section className="board" aria-label="論点のボード">
      <search className="board-head">
        <div className="board-tools">
          <IssuesViewSwitch />
          <div className="filter-top board-find">
            <label className="search">
              <Search className="ic-s" aria-hidden="true" />
              <span className="sr-only">文字で探す</span>
              <input
                type="search"
                placeholder="文字で探す"
                value={query}
                onChange={(e) => store.getState().setQuery(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="icon-btn filter-btn"
              aria-label={used > 0 ? `絞り込み（条件 ${used}）` : '絞り込み'}
              title="絞り込み"
              aria-expanded={open}
              aria-controls="room-filter"
              onClick={() => setFilterOpen(!open)}
            >
              <ListFilter className="ic" aria-hidden="true" />
              {used > 0 ? (
                <span className="bell-count num" aria-hidden="true">
                  {used}
                </span>
              ) : null}
            </button>
          </div>
          {view.unassigned.length > 0 && !query && used === 0 ? (
            <button type="button" className="btn quiet compact" onClick={() => store.getState().openUnassigned()}>
              まだ論点に入っていない質問（{view.unassigned.length}）
            </button>
          ) : null}
        </div>
        {open ? <FilterPanel view={view} filter={filter} /> : null}
        <Conditions conds={roomConditions(filter, store)} onClear={store.getState().clearRoomFilter} />
      </search>
      {shown === 0 ? (
        <div className="empty muted">
          <p>合う論点がありません。</p>
          <button type="button" className="btn quiet compact" onClick={() => clearAll(store)}>
            条件を外す
          </button>
        </div>
      ) : (
        <div className="board-lanes">
          {lanes.map((lane) => (
            <section key={lane.column} className="lane" aria-labelledby={`lane-${lane.column}`}>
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
                      <BoardCard view={view} issue={issue} column={lane.column} today={today} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

function BoardCard({
  view,
  issue,
  column,
  today,
}: {
  readonly view: View;
  readonly issue: ViewIssue;
  readonly column: BoardColumn;
  readonly today: string;
}) {
  const store = useRontenStore();
  const parked = issue.status === 'parked';
  // 結論の進み具合の印は、列の名前で言えないときだけ：見直し（確定の列。札の「見直し」と 2 度言わない）と、保留の列でない保留（「確定・保留」など）
  const stage = issue.phase === 'review' || (parked && column !== 'parked');
  // 結論の案の列は、だれが動くか（あなた・AI）を列の名前で言えないので、だれの番の印を添える
  const turn = column === 'proposed' && issue.turn !== 'none';
  const flags = stage ? rowFlags(issue).filter((f) => f !== 'review') : rowFlags(issue);
  const next = nextStep(view, issue);
  return (
    <button
      type="button"
      className="board-card"
      data-turn={issue.turn}
      data-parked={parked ? '' : undefined}
      title={issue.id}
      onClick={() => store.getState().openIssue(issue.id)}
    >
      <span className="board-title">{issue.title}</span>
      {stage ? <StageMark issue={issue} /> : null}
      {turn ? <TurnMark turn={issue.turn} issue={issue.id} /> : null}
      {next ? <span className="board-next">{next}</span> : null}
      <Flags types={flags} max={2} />
      <TagList tags={issue.tags} />
      <span className="board-foot">
        {issue.due ? (
          <span className="board-due" data-late={isLate(issue, today) ? '' : undefined}>
            期限 <span className="num">{formatDue(issue.due)}</span>
          </span>
        ) : null}
        <span className="num board-time">{formatDay(lastActivity(issue))}</span>
      </span>
    </button>
  );
}
