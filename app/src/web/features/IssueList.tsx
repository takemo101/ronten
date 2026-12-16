// 論点の一覧（左の列。タブレットの幅では引き出し）：「一覧｜ボード」・文字で探す・絞り込み（確認待ち・返事待ち・結論なし・結論あり）・章。
// 先頭に「未分類のスレッド（n）」。行は題・結論の状態・スレッドの数・返事待ちの数・確認待ちの数。論点を足す（シート）。
// 畳む（広い幅）と閉じる（引き出し）のボタンは両方置き、どちらを出すかは CSS（幅の決まり）が決める。
import { LayoutGrid, List, PanelLeftClose, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { View } from '../../shared/model';
import { useCanAct, useRonten, useRontenStore } from '../context';
import { unsortedThreads } from '../issuePage';
import {
  CONCLUSION_MARK_LABELS,
  conclusionMark,
  filterIssues,
  type IssueShow,
  SHOW_LABELS,
  showCounts,
} from '../issues';
import type { IssuesView } from '../layout';
import { IssueDialog } from './IssueDialog';
import { IssueFind } from './IssueFind';
import { TrashLink } from './TrashDialog';

const SHOWS: readonly IssueShow[] = ['all', 'pending', 'waiting', 'none', 'done'];

const VIEWS: readonly (readonly [IssuesView, string, typeof List])[] = [
  ['list', '一覧', List],
  ['board', 'ボード', LayoutGrid],
];

/** 論点の画面の「一覧｜ボード」（覚える）。印と字。狭い一覧の頭では字を隠して印だけ（CSS） */
export function IssuesViewSwitch() {
  const store = useRontenStore();
  const board = useRonten((s) => s.board);
  return (
    <fieldset className="seg view-switch" aria-label="論点の見せ方">
      {VIEWS.map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          title={label}
          aria-pressed={(value === 'board') === board}
          onClick={() => store.getState().setIssuesView(value)}
        >
          <Icon className="ic-s" aria-hidden="true" />
          <span className="view-text">{label}</span>
        </button>
      ))}
    </fieldset>
  );
}

export function IssueList({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const can = useCanAct();
  const query = useRonten((s) => s.query);
  const filter = useRonten((s) => s.filter);
  const opened = useRonten((s) => s.opened);
  const [adding, setAdding] = useState(false);
  const issues = filterIssues(view, query, filter);
  const counts = showCounts(view, query, filter.chapter);
  const unsorted = unsortedThreads(view).length;
  return (
    <nav className="side" aria-label="論点の一覧">
      <div className="side-head">
        <h2 className="side-title">
          論点 <span className="num muted">{view.issues.length}</span>
        </h2>
        <IssuesViewSwitch />
        {can ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="論点を足す"
            title="論点を足す"
            onClick={() => setAdding(true)}
          >
            <Plus className="ic-s" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="icon-btn side-hide"
          aria-label="一覧を畳む"
          title="一覧を畳む"
          onClick={() => store.getState().toggleSide()}
        >
          <PanelLeftClose className="ic-s" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-btn side-close"
          aria-label="一覧を閉じる"
          title="一覧を閉じる"
          onClick={() => store.getState().closeList()}
        >
          <X className="ic-s" aria-hidden="true" />
        </button>
      </div>
      <div className="side-filter">
        <IssueFind view={view} className="search">
          <fieldset className="chips" aria-label="絞り込み">
            {SHOWS.map((s) => (
              <button
                key={s}
                type="button"
                className="chip"
                aria-pressed={filter.show === s}
                onClick={() => store.getState().setFilter({ show: s })}
              >
                {SHOW_LABELS[s]}
                <span className="chip-count num">{counts[s]}</span>
              </button>
            ))}
          </fieldset>
        </IssueFind>
      </div>
      <ul className="rows">
        {unsorted > 0 ? (
          <li>
            <button
              type="button"
              className="row-btn unsorted-row"
              aria-current={opened?.kind === 'unsorted' ? 'true' : undefined}
              onClick={() => store.getState().openUnsorted()}
            >
              <span className="row-title">未分類のスレッド（{unsorted}）</span>
            </button>
          </li>
        ) : null}
        {issues.map((i) => {
          const mark = conclusionMark(i);
          return (
            <li key={i.id}>
              <button
                type="button"
                className="row-btn"
                title={i.id}
                aria-current={opened?.kind === 'issue' && opened.id === i.id ? 'true' : undefined}
                onClick={() => store.getState().openIssue(i.id)}
              >
                <span className="row-main">
                  <span className="row-title">{i.title}</span>
                  <span className="row-sub small">
                    <span className="concl-mark" data-mark={mark}>
                      {CONCLUSION_MARK_LABELS[mark]}
                    </span>
                    <span className="muted">スレッド {i.counts.threads}</span>
                    {i.counts.waiting > 0 ? (
                      <span className="muted">
                        返事待ち {i.counts.waiting}
                        {i.counts.late > 0 ? <span className="warn-text">（遅れ {i.counts.late}）</span> : null}
                      </span>
                    ) : null}
                  </span>
                </span>
                {i.counts.pending > 0 ? (
                  <span className="count num" title="あなたの確認待ち">
                    {i.counts.pending}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
        {issues.length === 0 ? <li className="small muted empty-row">合う論点がありません</li> : null}
      </ul>
      {view.trash.length > 0 ? (
        <div className="side-foot">
          <TrashLink view={view} />
        </div>
      ) : null}
      {adding ? <IssueDialog view={view} issue={null} onClose={() => setAdding(false)} /> : null}
    </nav>
  );
}
