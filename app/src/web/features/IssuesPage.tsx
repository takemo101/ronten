// 論点の画面：左に一覧、右にルーム（か、まだ論点に入っていない質問）。狭い画面では、一覧とルームを切り替える。
// 広い画面では、一覧の頭に「一覧を畳む」、一覧とルームの境の線に幅のつまみ（ドラッグ・← →・Home/End・ダブルクリックで既定。列は持たない）。幅と畳んだかは覚える。
// 一覧を畳んでいるときは、ルームの頭の左に「一覧を出す」（絞り込みの条件があれば数の札）。
// ルームは自分の中で、聞くこと（左）と AI に頼む（右）を別々にスクロールする（上の題は固定）。
// 見せ方がボードのときは、どの幅でも狭い画面の切り替えと同じ：ボード（pane が list）か、カードから開いたルーム（detail。← でボードへ）。
import { ArrowLeft, PanelLeftOpen } from 'lucide-react';
import { type CSSProperties, useRef, useState } from 'react';
import type { View } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { clampSide, SIDE_MIN, sideDefault, sideMax } from '../layout';
import { roomFilterCount } from '../rooms';
import { IssueBoard } from './IssueBoard';
import { Room } from './Room';
import { Unassigned } from './RoomEdit';
import { RoomList } from './RoomList';

/** つまみを ← → で動かす幅 */
const STEP = 16;

export function IssuesPage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const opened = useRonten((s) => s.opened);
  const pane = useRonten((s) => s.pane);
  const side = useRonten((s) => s.side);
  // ドラッグ中の幅（離したときに覚える）
  const [dragging, setDragging] = useState<number | null>(null);
  const board = useRonten((s) => s.issuesView === 'board') && view.issues.length > 0;
  const issue = opened?.kind === 'issue' ? view.issues.find((i) => i.id === opened.id) : undefined;
  // 覚えた幅が無ければ、CSS の既定（画面の 26%）に任せる
  const set = dragging ?? side.width;
  const width = set ?? sideDefault();

  const back = (
    <button type="button" className="btn quiet back" onClick={() => store.getState().back()}>
      <ArrowLeft className="ic-s" aria-hidden="true" />
      {board ? 'ボードへ' : '一覧へ'}
    </button>
  );
  const room = issue ? (
    <main className="room-pane" aria-label="論点のルーム">
      <Room key={issue.id} issue={issue} view={view} />
    </main>
  ) : (
    <main className="scroll" aria-label="論点のルーム">
      {back}
      {opened === null && (view.issues.length > 0 || view.unassigned.length > 0) ? (
        <p className="guide">左の一覧から、論点を選んでください。</p>
      ) : null}
      {opened?.kind === 'unassigned' ? <Unassigned view={view} /> : null}
      {opened?.kind === 'issue' ? (
        <p className="guide">
          この論点は、ほかの論点にまとめられたか、閉じられました。{board ? 'ボード' : '一覧'}から選び直してください。
        </p>
      ) : null}
    </main>
  );
  if (board) {
    return (
      <div className="split" data-mode="board" data-pane={pane}>
        {pane === 'detail' && opened !== null ? room : <IssueBoard view={view} />}
      </div>
    );
  }
  return (
    <div
      className="split"
      data-pane={pane}
      data-side={side.hidden ? 'hidden' : undefined}
      style={set === null ? undefined : ({ '--side-w': `${set}px` } as CSSProperties)}
    >
      <RoomList view={view} />
      {side.hidden ? <ShowList /> : <SideHandle width={width} onDrag={setDragging} />}
      {room}
    </div>
  );
}

/** 畳んだ一覧を出す（広い画面だけ。ルームの頭の左に重ねる。狭い画面では CSS で隠す） */
function ShowList() {
  const store = useRontenStore();
  const used = useRonten((s) => roomFilterCount(s.roomFilter));
  const name = used > 0 ? `一覧を出す（絞り込みの条件 ${used}）` : '一覧を出す';
  return (
    <button
      type="button"
      className="icon-btn side-show"
      aria-label={name}
      title={name}
      aria-expanded={false}
      aria-controls="room-list"
      onClick={() => store.getState().toggleSide()}
    >
      <PanelLeftOpen className="ic" aria-hidden="true" />
      {used > 0 ? (
        <span className="bell-count num" aria-hidden="true">
          {used}
        </span>
      ) : null}
    </button>
  );
}

/** 一覧とルームの境の線に重ねた幅のつまみ（列を持たない。AI に頼む欄のつまみと同じ形。狭い画面では CSS で隠す） */
function SideHandle({ width, onDrag }: { readonly width: number; readonly onDrag: (width: number | null) => void }) {
  const store = useRontenStore();
  // ドラッグを始めたときの指の位置と幅
  const start = useRef<{ readonly x: number; readonly width: number } | null>(null);
  const commit = (next: number | null) => store.getState().setSideWidth(next === null ? null : clampSide(next));

  return (
    // biome-ignore lint/a11y/useSemanticElements: 動かせるつまみ（フォーカスと値を持つ区切り）。hr はフォーカスを受けない
    <div
      role="separator"
      className="side-handle list-handle"
      tabIndex={0}
      aria-label="一覧の幅"
      aria-orientation="vertical"
      aria-controls="room-list"
      aria-valuenow={Math.min(width, sideMax())}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={sideMax()}
      title="ドラッグで幅を変える（ダブルクリックで元の幅）"
      onKeyDown={(e) => {
        const next =
          e.key === 'ArrowLeft'
            ? width - STEP
            : e.key === 'ArrowRight'
              ? width + STEP
              : e.key === 'Home'
                ? SIDE_MIN
                : e.key === 'End'
                  ? sideMax()
                  : null;
        if (next === null) return;
        e.preventDefault();
        commit(next);
      }}
      onDoubleClick={() => commit(null)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        // 引いている間もその場で幅を変える（離したときに覚える。AI に頼む欄のつまみと同じ）
        if (start.current) onDrag(clampSide(start.current.width + (e.clientX - start.current.x)));
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const moved = e.clientX - start.current.x;
        const from = start.current.width;
        start.current = null;
        onDrag(null);
        // 押しただけ（動かしていない）なら覚えない
        if (moved !== 0) commit(from + moved);
      }}
      onPointerCancel={() => {
        start.current = null;
        onDrag(null);
      }}
    />
  );
}
