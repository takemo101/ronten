// 論点の画面：一覧｜論点｜スレッド｜AI に聞く の 4 列（ボードを選んでいて論点を開いていなければ、ボード）。
// どの幅で何を並べ、何を畳む・引き出し・シートにするかは CSS の 1 か所（app.css の「論点の画面の幅の決まり」）：
//   広い幅：4 列（一覧と AI の欄は畳める）／中くらい：一覧｜論点｜スレッド（AI は右から出るシート）／
//   タブレット：論点｜スレッド（一覧は引き出し）／スマホ：1 つずつ（← で戻る。見せる列は store の pane。AI は下から出るシート）。
// 一覧・論点の列・AI の欄の幅は、境のつまみで変える（覚える）。
// 見せ方が「ボード」のときは、ボードから開いた論点の画面に一覧を出さない（論点｜スレッド｜AI の 3 列。幅の決まりは同じで、
// 一覧の引き出しの代わりに論点の頭の「← ボード」でボードへ戻る。0.1 と同じ）。
// 主ボタン（塗り）は 1 つ：結論の案があれば「結論にする」、無ければ開いているスレッドの最初の決定の案の「決定にする」。
// host（ホスト型）では AI の欄の代わりに、同じ場所にメモの欄（MemoPanel。狭い幅では論点の列の頭の「メモ」で開くシート）。
import { ArrowLeft, MoreHorizontal, NotebookPen, PanelLeftOpen, Pencil, Plus } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import type { IssueId } from '../../shared/ids';
import type { LinkType, View, ViewIssue, ViewLink, ViewThread } from '../../shared/model';
import { useAiReach, useCanAct, useRonten, useRontenStore } from '../context';
import { issueMemos, looseDecisions, primaryDecision, shownThread, threadsOf } from '../issuePage';
import { chapterLabel } from '../issues';
import { clampMid, clampSide, midDefault, sideDefault } from '../layout';
import { issueOf } from '../names';
import { AiPanel } from './AiPanel';
import { ConclusionCard } from './Conclusion';
import { DecisionCard } from './Decision';
import { Handle } from './Handle';
import { IssueBoard } from './IssueBoard';
import { IssueDialog } from './IssueDialog';
import { IssueList } from './IssueList';
import { IssueMaterials } from './IssueMaterials';
import { useLinkChoice } from './LinkCopy';
import { MemoPanel } from './MemoPanel';
import { Menu, type MenuChoice } from './Menu';
import { MemoCard } from './Messages';
import { ThreadCard } from './ThreadCard';
import { ThreadDialog } from './ThreadDialog';
import { ThreadPane } from './ThreadPane';

export function IssuesPage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const board = useRonten((s) => s.board);
  const opened = useRonten((s) => s.opened);
  const pane = useRonten((s) => s.pane);
  const selected = useRonten((s) => s.thread);
  const side = useRonten((s) => s.side);
  const listOpen = useRonten((s) => s.listOpen);
  const aiOpen = useRonten((s) => s.aiOpen);
  const fromBoard = useRonten((s) => s.side.view === 'board');
  const ai = useAiReach() !== 'none';
  if (board) {
    return (
      <>
        <IssueBoard view={view} />
        {aiOpen && ai ? <AiPanel view={view} thread={null} issue={null} /> : null}
      </>
    );
  }
  const issue = opened?.kind === 'issue' ? issueOf(view, opened.id) : null;
  const threads = threadsOf(view, opened, issue);
  const shown = shownThread(threads, selected);
  const primary = primaryDecision(view, issue, shown);
  const style = {
    '--side-w': side.width === null ? undefined : `${side.width}px`,
    '--mid-w': side.mid === null ? undefined : `${side.mid}px`,
    '--ai-w': side.ai === null ? undefined : `${side.ai}px`,
  } as CSSProperties;
  return (
    <div
      className="three"
      data-pane={pane}
      data-hidden={side.hidden ? '' : undefined}
      data-ai-hidden={side.aiHidden ? '' : undefined}
      data-list-open={listOpen ? '' : undefined}
      data-board={fromBoard ? '' : undefined}
      style={style}
    >
      {fromBoard ? null : (
        <>
          <IssueList view={view} />
          {listOpen ? (
            <button
              type="button"
              className="drawer-scrim"
              aria-label="一覧を閉じる"
              tabIndex={-1}
              onClick={() => store.getState().closeList()}
            />
          ) : null}
          <Handle
            label="一覧の幅"
            width={() => side.width ?? sideDefault()}
            set={(w) => store.getState().setSideWidth(w === null ? null : clampSide(w))}
            className="side-handle"
          />
        </>
      )}
      <section className="mid" aria-label="論点">
        {issue ? (
          <IssuePane view={view} issue={issue} threads={threads} shown={shown} />
        ) : opened?.kind === 'unsorted' ? (
          <UnsortedPane view={view} threads={threads} shown={shown} />
        ) : (
          <>
            <MidHead title={null} chapter={null} />
            <p className="guide">一覧から論点を選んでください。</p>
          </>
        )}
      </section>
      <Handle
        label="論点の列の幅"
        width={() => side.mid ?? midDefault()}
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
      {ai ? (
        <AiPanel view={view} thread={shown} issue={issue} docked />
      ) : (
        <MemoPanel view={view} thread={shown} issue={issue} />
      )}
    </div>
  );
}

/** 論点の列の頭：（← 一覧へ）・（一覧を出す）か、ボードから開いたときは「← ボード」・題・章・直す・「…」（削除） */
function MidHead({
  title,
  chapter,
  onEdit,
  choices = [],
}: {
  readonly title: string | null;
  readonly chapter: string | null;
  readonly onEdit?: () => void;
  /** 「…」の選択肢（空なら出さない） */
  readonly choices?: readonly MenuChoice[];
}) {
  const store = useRontenStore();
  const boardFirst = useRonten((s) => s.side.view === 'board');
  // host：メモの欄を開く（畳んだ欄を出す・狭い幅ではシート）。AI に聞ける画面では、ヘッダの「AI に聞く」が同じ役
  const memo = useAiReach() === 'none';
  return (
    <header className="mid-head">
      {boardFirst ? (
        <button
          type="button"
          className="btn quiet compact board-back"
          aria-label="ボードへ戻る"
          title="ボードへ戻る"
          onClick={() => store.getState().toBoard()}
        >
          <ArrowLeft className="ic-s" aria-hidden="true" />
          ボード
        </button>
      ) : (
        <>
          <button
            type="button"
            className="icon-btn back"
            aria-label="一覧へ戻る"
            title="一覧へ戻る"
            onClick={() => store.getState().back()}
          >
            <ArrowLeft className="ic" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn side-show"
            aria-label="一覧を出す"
            title="一覧を出す"
            onClick={() => store.getState().showList()}
          >
            <PanelLeftOpen className="ic-s" aria-hidden="true" />
          </button>
        </>
      )}
      <div className="mid-title-wrap">
        {title === null ? null : <h2 className="mid-title">{title}</h2>}
        {chapter === null ? null : <span className="tag">{chapterLabel(chapter)}</span>}
      </div>
      {memo ? (
        <button
          type="button"
          className="btn quiet compact"
          aria-label="メモの欄を開く"
          title="メモの欄を開く"
          onClick={() => store.getState().openAi()}
        >
          <NotebookPen className="ic-s" aria-hidden="true" />
          メモ
        </button>
      ) : null}
      {onEdit ? (
        <button type="button" className="icon-btn" aria-label="論点を直す" title="論点を直す" onClick={onEdit}>
          <Pencil className="ic-s" aria-hidden="true" />
        </button>
      ) : null}
      {choices.length > 0 ? (
        <Menu
          label="論点の操作"
          className="icon-btn small-icon"
          button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
          choices={choices}
        />
      ) : null}
    </header>
  );
}

/** スレッドの一覧（動いた順）と、見出しの「＋ スレッドを足す」（その論点・未分類へ） */
function ThreadList({
  view,
  issue,
  threads,
  shown,
}: {
  readonly view: View;
  /** 足す先（null は未分類） */
  readonly issue: IssueId | null;
  readonly threads: readonly ViewThread[];
  readonly shown: ViewThread | null;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const [adding, setAdding] = useState(false);
  return (
    <section className="part" aria-label={issue === null ? '未分類のスレッド' : 'この論点のスレッド'}>
      <p className="part-h">
        スレッド <span className="num muted">{threads.length}</span>
        <span className="small muted">動いた順</span>
        {can ? (
          <>
            <span className="grow" />
            <button type="button" className="btn quiet compact" onClick={() => setAdding(true)}>
              <Plus className="ic-s" aria-hidden="true" />
              スレッドを足す
            </button>
          </>
        ) : null}
      </p>
      {threads.length === 0 ? (
        <p className="muted small">
          {issue === null ? '未分類のスレッドはありません。' : 'まだスレッドがありません。'}
        </p>
      ) : (
        <ul className="plain-list tight">
          {threads.map((t) => (
            <li key={t.id}>
              <ThreadCard view={view} thread={t} current={t.id === shown?.id} />
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <ThreadDialog
          view={view}
          thread={null}
          issue={issue}
          onClose={(id) => {
            setAdding(false);
            if (id) store.getState().openThread(id);
          }}
        />
      ) : null}
    </section>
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
  const store = useRontenStore();
  const can = useCanAct();
  const [editing, setEditing] = useState(false);
  const link = useLinkChoice(issue);
  const loose = looseDecisions(view, issue);
  const remove = async () => {
    const n = threads.length;
    const sure = await store.getState().ask({
      title: '論点を削除しますか？',
      lines: [
        `「${issue.title}」を削除します。${n > 0 ? `中のスレッド ${n} 件は未分類に戻ります。` : ''}`,
        '「削除したもの」から戻せます。',
      ],
      ok: '削除する',
      danger: true,
    });
    if (!sure.ok) return;
    void store
      .getState()
      .act(
        { op: 'delete_issue', issue: issue.id, reason: null },
        { text: '論点を削除しました', about: issue.title, ops: [{ op: 'restore_issue', issue: issue.id }] },
      );
  };
  // この論点のメモ（書くのは AI に聞く欄の「メモとして残す」。host はメモの欄）
  const memos = issueMemos(view, issue.id);
  return (
    <>
      <MidHead
        title={issue.title}
        chapter={issue.chapter}
        {...(can
          ? { onEdit: () => setEditing(true), choices: [...link, { key: 'delete', label: '削除', onSelect: remove }] }
          : {})}
      />
      <div className="mid-body">
        <ConclusionCard view={view} issue={issue} primary={issue.conclusion?.state === 'proposed'} />
        <RelatedIssues issue={issue} />
        <IssueMaterials view={view} issue={issue.id} />
        {loose.length > 0 ? (
          <section className="part" aria-label="スレッドの外の決定">
            <p className="part-h">スレッドの外の決定</p>
            {loose.map((d) => (
              <DecisionCard key={d.id} view={view} decision={d} />
            ))}
          </section>
        ) : null}
        {memos.length > 0 ? (
          <section className="part" aria-label="メモ">
            <p className="part-h">
              メモ <span className="num muted">{memos.length}</span>
              <span className="small muted">新しい順</span>
            </p>
            {memos.map((m) => (
              <MemoCard key={m.id} message={m} />
            ))}
          </section>
        ) : null}
        <ThreadList view={view} issue={issue.id} threads={threads} shown={shown} />
      </div>
      {editing ? <IssueDialog view={view} issue={issue} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

/** 関連の種類と向きの言い方（札）と、文にしたもの（読み上げ・title） */
const LINK_WORDS: Readonly<Record<LinkType, Readonly<Record<ViewLink['dir'], string>>>> = {
  relates: { out: '関連', in: '関連' },
  premise: { out: '前提', in: 'これが前提' },
  supersedes: { out: '置き換えた', in: '置き換えられた' },
};
const LINK_SENTENCES: Readonly<Record<LinkType, Readonly<Record<ViewLink['dir'], string>>>> = {
  relates: { out: 'この論点と関連がある', in: 'この論点と関連がある' },
  premise: { out: 'この論点は、これを前提にする', in: 'これは、この論点を前提にする' },
  supersedes: { out: 'この論点が、これを置き換えた', in: 'これが、この論点を置き換えた' },
};

/** 関係する論点：種類・向き・相手の題（押すとその論点へ）・なぜ。人は外せる（unlink。外すと AI が受け取る） */
function RelatedIssues({ issue }: { readonly issue: ViewIssue }) {
  const store = useRontenStore();
  const can = useCanAct();
  if (issue.links.length === 0) return null;
  const unlink = (l: ViewLink) => {
    // 保存した向き（from → to）の関連を外す
    const [from, to]: [IssueId, IssueId] = l.dir === 'out' ? [issue.id, l.issue] : [l.issue, issue.id];
    void store.getState().run({ op: 'unlink', issue: from, to });
  };
  return (
    <section className="part" aria-label="関係する論点">
      <p className="part-h">
        関係する論点 <span className="num muted">{issue.links.length}</span>
      </p>
      <ul className="plain-list tight related">
        {issue.links.map((l) => (
          <li key={`${l.dir}:${l.type}:${l.issue}`} className="related-row" title={l.issue}>
            <span className="link-tag" data-type={l.type} title={LINK_SENTENCES[l.type][l.dir]}>
              {LINK_WORDS[l.type][l.dir]}
            </span>
            <span className="related-main">
              <button type="button" className="jump" onClick={() => store.getState().openIssue(l.issue)}>
                {l.title}
              </button>
              <span className="small muted">{l.note}</span>
            </span>
            {can ? (
              <Menu
                label={`「${l.title}」との関連の操作`}
                className="icon-btn small-icon"
                button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
                choices={[{ key: 'unlink', label: '関連を外す', onSelect: () => unlink(l) }]}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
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
        <ThreadList view={view} issue={null} threads={threads} shown={shown} />
      </div>
    </>
  );
}
