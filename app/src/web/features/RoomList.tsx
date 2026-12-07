// 論点の一覧（チャットの一覧のように。1 論点 2 行）：1 行目に題と日付、2 行目にだれの番の印・札（手当てが要ること。2 つ＋「ほか n」）・
// 最後のやり取りの短い文。
// ひとことはルームの上で見る。並びは「あなたの番」→ 最近動いた順。まだ論点に入っていない質問があれば先頭に。
// 上に：文字で探す・「絞り込み」・「一覧を畳む」（広い画面）・だれの番の切り替え（件数つき。いつも同じ 5 つ・同じ順。0 件は薄く）・「絞り込み」（結論（まだ・案・確定・見直し）・保留・タグ・タグの一覧を畳んだ欄）・付いている条件（× で外す）。
// 条件は覚えない（開き直したら全部）。ルームを開いて一覧に戻っても残す（store）。
// 空のとき：論点がまだ無ければ探す欄・切り替えは出さず、次にすること（『資料から論点を洗い出して』のコピー）、絞り込みで 0 件なら「条件を外す」。
import { ListFilter, PanelLeftClose, Search } from 'lucide-react';
import { useState } from 'react';
import type { Turn, View } from '../../shared/model';
import { turnText } from '../aiTurn';
import { useRonten, useRontenStore } from '../context';
import {
  lastActivity,
  lastLine,
  type RoomFilter,
  roomFilterCount,
  roomOrder,
  rowFlags,
  STAGE_LABELS,
  STAGES,
  turnCounts,
} from '../rooms';
import type { RontenStore } from '../store';
import { sameTag } from '../tags';
import { formatDay } from '../when';
import { type Condition, Conditions, CopyButton, Flags, IssuesViewSwitch, TurnMark } from './parts';
import { TagsDialog } from './TagsDialog';

/** だれの番の切り替え：印と同じ語（一覧の欄は狭いので短い形。読み上げは長い形） */
const TURN_TABS: readonly { readonly turn: Turn | 'all'; readonly label: string; readonly name: string }[] = [
  { turn: 'all', label: 'すべて', name: 'すべて' },
  { turn: 'you', label: 'あなた', name: 'あなたの番' },
  { turn: 'ai', label: 'AI', name: 'AI の番' },
  { turn: 'them', label: '返事待ち', name: '返事待ち' },
  { turn: 'none', label: 'なし', name: 'やることなし' },
];

/** 保留：含める・除く・だけ（1 つだけ選ぶ） */
const PARKED: readonly { readonly value: RoomFilter['parked']; readonly label: string; readonly name: string }[] = [
  { value: 'include', label: '含める', name: '保留を含める' },
  { value: 'exclude', label: '除く', name: '保留を除く' },
  { value: 'only', label: 'だけ', name: '保留だけ' },
];

export function RoomList({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const query = useRonten((s) => s.query);
  const filter = useRonten((s) => s.roomFilter);
  const open = useRonten((s) => s.filterOpen);
  const opened = useRonten((s) => s.opened);
  const rooms = roomOrder(view, query, filter);
  const counts = turnCounts(view, query, filter);
  const used = roomFilterCount(filter);
  const { setRoomFilter, setFilterOpen } = store.getState();
  // 論点がまだ無い案件では、探す・絞る欄を出さない（0 の数を並べない）
  const blank = view.issues.length === 0;

  return (
    <aside id="room-list" className="side" aria-label="論点の一覧">
      {blank ? null : (
        <search className="filters">
          <IssuesViewSwitch />
          <div className="filter-top">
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
            <button
              type="button"
              className="icon-btn side-hide"
              aria-label="一覧を畳む"
              title="一覧を畳む"
              aria-expanded={true}
              aria-controls="room-list"
              onClick={() => store.getState().toggleSide()}
            >
              <PanelLeftClose className="ic" aria-hidden="true" />
            </button>
          </div>
          <fieldset className="segments turn-tabs">
            <legend className="sr-only">だれの番</legend>
            {TURN_TABS.map((t) => (
              <button
                key={t.turn}
                type="button"
                className="segment"
                aria-pressed={filter.turn === t.turn}
                data-empty={counts[t.turn] === 0 ? '' : undefined}
                aria-label={`${t.name} ${counts[t.turn]}`}
                title={t.name}
                onClick={() => setRoomFilter({ turn: t.turn })}
              >
                {t.label}
                <span className="num seg-count">{counts[t.turn]}</span>
              </button>
            ))}
          </fieldset>
          {open ? <FilterPanel view={view} filter={filter} /> : null}
          <Conditions conds={roomConditions(filter, store)} onClear={store.getState().clearRoomFilter} />
        </search>
      )}

      <ul className="rows">
        {view.unassigned.length > 0 && !query && used === 0 ? (
          <li>
            <button
              type="button"
              className="row"
              aria-current={opened?.kind === 'unassigned' ? 'true' : undefined}
              onClick={() => store.getState().openUnassigned()}
            >
              <span className="row-title">まだ論点に入っていない質問（{view.unassigned.length}）</span>
            </button>
          </li>
        ) : null}
        {rooms.map((issue) => {
          const last = lastLine(view, issue);
          return (
            <li key={issue.id}>
              <button
                type="button"
                className="row"
                data-row={issue.id}
                data-turn={issue.turn}
                aria-current={opened?.kind === 'issue' && opened.id === issue.id ? 'true' : undefined}
                onClick={() => store.getState().openIssue(issue.id)}
              >
                <span className="row-top">
                  <span className="row-title">{issue.title}</span>
                  <span className="row-time num">{formatDay(lastActivity(issue))}</span>
                </span>
                <span className="row-next">
                  <TurnMark turn={issue.turn} issue={issue.id} />
                  {issue.status === 'parked' ? <span>保留</span> : null}
                  <Flags types={rowFlags(issue)} max={2} />
                  {last ? <span className="row-last">{last}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
        {rooms.length === 0 ? (
          <li className="empty muted">
            {view.issues.length === 0 ? (
              <>
                <p>まだ論点はありません。エージェントに『資料から論点を洗い出して』と頼んでください。</p>
                <CopyButton
                  text="資料から論点を洗い出して"
                  label="『資料から論点を洗い出して』をコピー"
                  className="btn second compact"
                />
              </>
            ) : (
              <>
                <p>合う論点がありません。</p>
                <button type="button" className="btn quiet compact" onClick={() => clearAll(store)}>
                  条件を外す
                </button>
              </>
            )}
          </li>
        ) : null}
      </ul>
    </aside>
  );
}

/** 畳める欄：結論（まだ・案・確定・見直し。複数可）・保留（含める／除く／だけ）・タグ（押して選ぶ。複数はすべて付いているもの）・タグの一覧（一覧とボードで同じ） */
export function FilterPanel({ view, filter }: { readonly view: View; readonly filter: RoomFilter }) {
  const store = useRontenStore();
  const [tags, setTags] = useState(false);
  const { setRoomFilter, toggleRoomTag } = store.getState();
  return (
    <fieldset id="room-filter" className="filter-panel">
      <legend className="sr-only">絞り込み</legend>
      <fieldset className="filter-row">
        <legend>結論</legend>
        {STAGES.map((s) => {
          const on = filter.stages.includes(s);
          return (
            <button
              key={s}
              type="button"
              className="chip"
              aria-pressed={on}
              onClick={() =>
                setRoomFilter({ stages: on ? filter.stages.filter((x) => x !== s) : [...filter.stages, s] })
              }
            >
              {STAGE_LABELS[s]}
            </button>
          );
        })}
      </fieldset>
      <fieldset className="filter-row">
        <legend>保留</legend>
        <div className="segments">
          {PARKED.map((p) => (
            <button
              key={p.value}
              type="button"
              className="segment"
              aria-pressed={filter.parked === p.value}
              aria-label={p.name}
              onClick={() => setRoomFilter({ parked: p.value })}
            >
              {p.label}
            </button>
          ))}
        </div>
      </fieldset>
      {view.tags.length > 0 ? (
        <fieldset className="filter-row">
          <legend>タグ</legend>
          {view.tags.map((t) => (
            <button
              key={t.name}
              type="button"
              className="chip"
              aria-pressed={filter.tags.some((x) => sameTag(x, t.name))}
              aria-label={`タグ ${t.name}`}
              onClick={() => toggleRoomTag(t.name)}
            >
              {t.name}
            </button>
          ))}
        </fieldset>
      ) : null}
      <button type="button" className="btn quiet compact" onClick={() => setTags(true)}>
        タグの一覧（名前を変える・まとめる）
      </button>
      {tags ? <TagsDialog view={view} onClose={() => setTags(false)} /> : null}
    </fieldset>
  );
}

/** 文字で探すのと、絞り込みの条件をどちらも外す */
export function clearAll(store: RontenStore): void {
  store.getState().setQuery('');
  store.getState().clearRoomFilter();
}

/** 付いている条件：「条件：あなたの番 × 予約 ×」（一覧とボードで同じ） */
export function roomConditions(filter: RoomFilter, store: RontenStore): Condition[] {
  const { setRoomFilter, toggleRoomTag } = store.getState();
  return [
    ...(filter.turn === 'all'
      ? []
      : [{ key: 'turn', label: turnText(filter.turn, false), off: () => setRoomFilter({ turn: 'all' }) }]),
    ...filter.stages.map((s) => ({
      key: `stage:${s}`,
      label: `結論 ${STAGE_LABELS[s]}`,
      off: () => setRoomFilter({ stages: filter.stages.filter((x) => x !== s) }),
    })),
    ...(filter.parked === 'include'
      ? []
      : [
          {
            key: 'parked',
            label: filter.parked === 'exclude' ? '保留を除く' : '保留だけ',
            off: () => setRoomFilter({ parked: 'include' }),
          },
        ]),
    ...filter.tags.map((t) => ({ key: `tag:${t}`, label: t, off: () => toggleRoomTag(t) })),
  ];
}
