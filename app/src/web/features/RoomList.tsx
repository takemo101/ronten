// 論点の一覧（チャットの一覧のように。1 論点 2 行）：1 行目に題と日付、2 行目にだれの番の印と最後のやり取りの短い文。
// ひとことはルームの上で見る。並びは「あなたの番」→ 最近動いた順。まだ論点に入っていない質問があれば先頭に。
// 上に：文字で探す・だれの番の切り替え（件数つき。常に出す）・「絞り込み」（段階・保留・タグ・タグの一覧を畳んだ欄）・付いている条件（× で外す）。
// 条件は覚えない（開き直したら全部）。ルームを開いて一覧に戻っても残す（store）。
import { ListFilter, Search, X } from 'lucide-react';
import { useState } from 'react';
import type { Turn, View } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import {
  formatDay,
  lastActivity,
  messageLine,
  type RoomFilter,
  roomFilterCount,
  roomOrder,
  STAGE_LABELS,
  STAGES,
  sameTag,
  turnCounts,
} from '../derive';
import { TurnMark } from './parts';
import { TagsDialog } from './TagsDialog';

const TURN_TABS: readonly { readonly turn: Turn | 'all'; readonly label: string }[] = [
  { turn: 'all', label: 'すべて' },
  { turn: 'you', label: 'あなた' },
  { turn: 'ai', label: 'AI' },
  { turn: 'them', label: '相手' },
  { turn: 'none', label: '済' },
];

/** 保留の札：除く・だけ（どちらか 1 つ。もう一度押すと外れる。何も選んでいない＝含める） */
const PARKED: readonly { readonly value: 'exclude' | 'only'; readonly label: string }[] = [
  { value: 'exclude', label: '保留を除く' },
  { value: 'only', label: '保留だけ' },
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

  return (
    <aside id="room-list" className="side" aria-label="論点の一覧">
      <search className="filters">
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
        </div>
        <fieldset className="segments turn-tabs">
          <legend className="sr-only">だれの番</legend>
          {TURN_TABS.map((t) => (
            <button
              key={t.turn}
              type="button"
              className="segment"
              aria-pressed={filter.turn === t.turn}
              onClick={() => setRoomFilter({ turn: t.turn })}
            >
              {t.label}
              <span className="num seg-count">{counts[t.turn]}</span>
            </button>
          ))}
        </fieldset>
        {open ? <FilterPanel view={view} filter={filter} /> : null}
        <Conditions filter={filter} />
      </search>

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
          const last = issue.timeline.at(-1);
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
                  <TurnMark turn={issue.turn} />
                  {issue.status === 'parked' ? <span>保留</span> : null}
                  {last ? <span className="row-last">{messageLine(last)}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
        {rooms.length === 0 ? <li className="empty muted">合う論点がありません。</li> : null}
      </ul>
    </aside>
  );
}

/** 畳める欄：段階（3 つ＋見直し。複数可）・保留（含める／除く／だけ）・タグ（押して選ぶ。複数はすべて付いているもの）・タグの一覧 */
function FilterPanel({ view, filter }: { readonly view: View; readonly filter: RoomFilter }) {
  const store = useRontenStore();
  const [tags, setTags] = useState(false);
  const { setRoomFilter, toggleRoomTag } = store.getState();
  return (
    <fieldset id="room-filter" className="filter-panel">
      <legend className="sr-only">絞り込み</legend>
      <fieldset className="filter-row">
        <legend>段階</legend>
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
        {PARKED.map((p) => {
          const on = filter.parked === p.value;
          return (
            <button
              key={p.value}
              type="button"
              className="chip"
              aria-pressed={on}
              onClick={() => setRoomFilter({ parked: on ? 'include' : p.value })}
            >
              {p.label}
            </button>
          );
        })}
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

const TURN_LABEL: Readonly<Record<Turn, string>> = { you: 'あなた', ai: 'AI', them: '相手', none: '済' };

/** 付いている条件：「条件：あなた × 予約 ×」。× で 1 つ外し、「条件を外す」で全部 */
function Conditions({ filter }: { readonly filter: RoomFilter }) {
  const store = useRontenStore();
  const { setRoomFilter, toggleRoomTag, clearRoomFilter } = store.getState();
  const conds: { readonly key: string; readonly label: string; readonly off: () => void }[] = [
    ...(filter.turn === 'all'
      ? []
      : [{ key: 'turn', label: TURN_LABEL[filter.turn], off: () => setRoomFilter({ turn: 'all' }) }]),
    ...filter.stages.map((s) => ({
      key: `stage:${s}`,
      label: STAGE_LABELS[s],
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
  if (conds.length === 0) return null;
  return (
    <p className="conditions">
      <span className="small muted">条件：</span>
      {conds.map((c) => (
        <button key={c.key} type="button" className="cond" aria-label={`条件「${c.label}」を外す`} onClick={c.off}>
          {c.label}
          <X className="ic-s" aria-hidden="true" />
        </button>
      ))}
      <button type="button" className="btn quiet compact" onClick={clearRoomFilter}>
        条件を外す
      </button>
    </p>
  );
}
