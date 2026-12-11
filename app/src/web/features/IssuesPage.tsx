// 論点：3 列（一覧・論点・スレッド）。広い幅（1100px〜）は 3 列を並べ、中くらい（761〜1099px）は 一覧＋（論点かスレッド）、
// 狭い幅（〜760px）は 1 列ずつ切り替える（← で戻る。見せる列は store の pane）。一覧と論点の列の幅は、境のつまみで変える（覚える）。
// 主ボタン（塗り）は 1 つ：結論の案があれば「結論にする」、無ければ開いているスレッドの最初の決定の案の「決定にする」。
import { ArrowLeft, PanelLeftOpen, Pencil } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import type { View, ViewIssue, ViewThread } from '../../shared/model';
import { useCanAct, useRonten, useRontenStore } from '../context';
import { chapterLabel } from '../issues';
import { clampMid, clampSide, MID_DEFAULT, sideDefault } from '../layout';
import { decisionOf, issueOf, threadOf } from '../names';
import { ConclusionCard } from './Conclusion';
import { DecisionCard } from './Decision';
import { IssueDialog } from './IssueDialog';
import { IssueList } from './IssueList';
import { AskList, Composer } from './Messages';
import { ThreadCard } from './ThreadCard';
import { ThreadPane } from './ThreadPane';

export function IssuesPage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const opened = useRonten((s) => s.opened);
  const pane = useRonten((s) => s.pane);
  const selected = useRonten((s) => s.thread);
  const side = useRonten((s) => s.side);
  const issue = opened?.kind === 'issue' ? issueOf(view, opened.id) : null;
  const threads: ViewThread[] =
    opened?.kind === 'unsorted'
      ? view.threads.filter((t) => t.issue === null)
      : issue
        ? issue.threads.flatMap((id) => threadOf(view, id) ?? [])
        : [];
  const shown = threads.find((t) => t.id === selected) ?? threads[0] ?? null;
  const primary =
    issue?.conclusion?.state === 'proposed'
      ? null
      : (shown?.decisions.find((id) => decisionOf(view, id)?.state === 'proposed') ?? null);
  const style = {
    '--side-w': side.width === null ? undefined : `${side.width}px`,
    '--mid-w': side.mid === null ? undefined : `${side.mid}px`,
  } as CSSProperties;
  return (
    <div className="three" data-pane={pane} data-hidden={side.hidden ? '' : undefined} style={style}>
      <IssueList view={view} />
      <Handle
        label="一覧の幅"
        width={() => side.width ?? sideDefault()}
        set={(w) => store.getState().setSideWidth(w === null ? null : clampSide(w))}
        className="side-handle"
      />
      <section className="mid" aria-label="論点">
        {issue ? (
          <IssuePane view={view} issue={issue} threads={threads} shown={shown} />
        ) : opened?.kind === 'unsorted' ? (
          <UnsortedPane view={view} threads={threads} shown={shown} />
        ) : (
          <p className="guide">一覧から論点を選んでください。</p>
        )}
      </section>
      <Handle
        label="論点の列の幅"
        width={() => side.mid ?? MID_DEFAULT}
        set={(w, room) => store.getState().setMidWidth(w === null ? null : clampMid(w, room))}
        className="mid-handle"
      />
      {shown ? (
        <ThreadPane key={shown.id} view={view} thread={shown} primary={primary} />
      ) : (
        <section className="chat" aria-label="スレッド">
          <p className="guide">{issue || opened ? 'この論点にはまだスレッドがありません。' : ''}</p>
        </section>
      )}
    </div>
  );
}

/** 論点の列の頭：（←）・（一覧を出す）・題・章・直す */
function MidHead({
  title,
  chapter,
  onEdit,
}: {
  readonly title: string;
  readonly chapter: string | null;
  readonly onEdit?: () => void;
}) {
  const store = useRontenStore();
  const hidden = useRonten((s) => s.side.hidden);
  return (
    <header className="mid-head">
      <button
        type="button"
        className="icon-btn back"
        aria-label="一覧へ戻る"
        title="一覧へ戻る"
        onClick={() => store.getState().back()}
      >
        <ArrowLeft className="ic" aria-hidden="true" />
      </button>
      {hidden ? (
        <button
          type="button"
          className="icon-btn side-show"
          aria-label="一覧を出す"
          title="一覧を出す"
          onClick={() => store.getState().toggleSide()}
        >
          <PanelLeftOpen className="ic-s" aria-hidden="true" />
        </button>
      ) : null}
      <div className="mid-title-wrap">
        <h2 className="mid-title">{title}</h2>
        {chapter === null ? null : <span className="tag">{chapterLabel(chapter)}</span>}
      </div>
      {onEdit ? (
        <button type="button" className="icon-btn" aria-label="論点を直す" title="論点を直す" onClick={onEdit}>
          <Pencil className="ic-s" aria-hidden="true" />
        </button>
      ) : null}
    </header>
  );
}

function IssuePane({
  view,
  issue,
  threads,
  shown,
}: {
  readonly view: View;
  readonly issue: ViewIssue;
  readonly threads: readonly ViewThread[];
  readonly shown: ViewThread | null;
}) {
  const can = useCanAct();
  const [editing, setEditing] = useState(false);
  // スレッドの外の決定（資料・会議の記憶から）
  const loose = issue.decisions.flatMap((id) => {
    const d = decisionOf(view, id);
    return d && d.thread === null ? [d] : [];
  });
  const asks = view.asks.filter((m) => m.issue === issue.id);
  return (
    <>
      <MidHead title={issue.title} chapter={issue.chapter} {...(can ? { onEdit: () => setEditing(true) } : {})} />
      <div className="mid-body">
        <ConclusionCard view={view} issue={issue} primary={issue.conclusion?.state === 'proposed'} />
        {loose.length > 0 ? (
          <section className="part" aria-label="スレッドの外の決定">
            <p className="part-h">スレッドの外の決定</p>
            {loose.map((d) => (
              <DecisionCard key={d.id} view={view} decision={d} />
            ))}
          </section>
        ) : null}
        <section className="part" aria-label="この論点のスレッド">
          <p className="part-h">
            スレッド <span className="num muted">{threads.length}</span>
          </p>
          <ul className="plain-list tight">
            {threads.map((t) => (
              <li key={t.id}>
                <ThreadCard view={view} thread={t} current={t.id === shown?.id} />
              </li>
            ))}
          </ul>
        </section>
        {asks.length > 0 || can ? (
          <details className="part fold" open={asks.length > 0}>
            <summary>この論点について AI に聞く{asks.length > 0 ? `（${asks.length}）` : ''}</summary>
            <AskList view={view} asks={asks} />
            <Composer key={issue.id} view={view} thread={null} issue={issue.id} about="この論点" />
          </details>
        ) : null}
      </div>
      {editing ? <IssueDialog view={view} issue={issue} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function UnsortedPane({
  view,
  threads,
  shown,
}: {
  readonly view: View;
  readonly threads: readonly ViewThread[];
  readonly shown: ViewThread | null;
}) {
  return (
    <>
      <MidHead title="未分類のスレッド" chapter={null} />
      <div className="mid-body">
        <p className="small muted">AI が論点に振り分けます。スレッドの頭の「論点」で、自分で移すこともできます。</p>
        <ul className="plain-list tight">
          {threads.map((t) => (
            <li key={t.id}>
              <ThreadCard view={view} thread={t} current={t.id === shown?.id} />
            </li>
          ))}
        </ul>
        {threads.length === 0 ? <p className="muted">未分類のスレッドはありません。</p> : null}
      </div>
    </>
  );
}

/** 列の幅のつまみ：引いて変える・矢印のキーで 16px ずつ・ダブルクリックで既定に戻す（覚える） */
function Handle({
  label,
  width,
  set,
  className,
}: {
  readonly label: string;
  readonly width: () => number;
  /** 新しい幅（null は既定）と、列が並ぶ所の幅 */
  readonly set: (width: number | null, room: number) => void;
  readonly className: string;
}) {
  const start = useRef<{ readonly x: number; readonly w: number; readonly room: number } | null>(null);
  const roomOf = (el: HTMLElement) => el.parentElement?.clientWidth ?? window.innerWidth;
  return (
    // biome-ignore lint/a11y/useSemanticElements: 引いて動かすつまみ（hr は動かせない）。値と矢印のキーは separator の作法
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width())}
      tabIndex={0}
      className={`handle ${className}`}
      title={`${label}（引いて変える・ダブルクリックで戻す）`}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width(), room: roomOf(e.currentTarget) };
      }}
      onPointerMove={(e: PointerEvent<HTMLDivElement>) => {
        const s = start.current;
        if (s) set(s.w + e.clientX - s.x, s.room);
      }}
      onPointerUp={(e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        start.current = null;
      }}
      onDoubleClick={(e) => set(null, roomOf(e.currentTarget))}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
        if (step === 0) return;
        e.preventDefault();
        set(width() + step, roomOf(e.currentTarget));
      }}
    />
  );
}
