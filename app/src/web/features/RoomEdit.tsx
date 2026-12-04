// ルームの「詳しく」と「直す」：右から出るシート（狭い幅では全画面）に、タブで まとめる（判断 16：押すまで出さない）。
//   概要（ひとこと・進み具合・タグ・期限）／経緯／根拠／関係する論点（直せるときは外せる）／直す。
//   直す：題・タグ・期限は 1 つのフォームで保存は 1 つ。保留。結論を書く・取り消す。質問は 1 行ずつ（題・状態・相手）、押すと開いて直す。
// まだ論点に入っていない質問（未分類）の画面も、ここ。
import { Tags, X } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { clip, LINK_LABELS } from '../../shared/labels';
import {
  type HumanOp,
  ITEM_STATUSES,
  type ItemStatus,
  LINK_TYPES,
  type LinkType,
  type View,
  type ViewIssue,
  type ViewItem,
  type ViewLink,
} from '../../shared/model';
import { isPending } from '../../shared/sending';
import { useLive, useRonten, useRontenStore } from '../context';
import { addTags, formatAt, partyChoices, roomProgress } from '../derive';
import { ConclusionForm, RequestConclusion } from './Decide';
import { Dialog, EvidenceFold, IssueJump, PlainText, TagEditor, TagList, TurnMark, useField, useRun } from './parts';
import { TagsDialog } from './TagsDialog';

/** 画面の言葉の状態（質問・返事） */
const ITEM_STATUS_TEXT: Readonly<Record<ItemStatus, string>> = {
  open: 'まだ聞いていない',
  asking: '返事待ち',
  answered: '返事あり',
  resolved: '決着',
  dropped: '取り下げ',
};

export type SheetTab = 'about' | 'history' | 'evidence' | 'links' | 'edit';

const TAB_LABEL: Readonly<Record<SheetTab, string>> = {
  about: '概要',
  history: '経緯',
  evidence: '根拠',
  links: '関係',
  edit: '直す',
};

/** 論点の詳しく・直すシート */
export function RoomSheet({
  issue,
  view,
  tab: first,
  onClose,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  readonly tab: SheetTab;
  readonly onClose: () => void;
}) {
  const live = useLive();
  const [tab, setTab] = useState<SheetTab>(first);
  const id = useId();
  const evidence = [
    ...(issue.conclusion?.evidence ?? []),
    ...issue.decided.flatMap((d) => d.evidence),
    ...issue.items.flatMap((i) => i.evidence),
  ];
  const tabs: SheetTab[] = ['about', 'history', 'evidence', 'links', ...(live ? (['edit'] as const) : [])];
  const count: Partial<Record<SheetTab, number>> = {
    history: issue.log.length,
    evidence: evidence.length,
    links: issue.links.length,
  };
  return (
    <Dialog title={issue.title} variant="sheet" onClose={onClose}>
      <div className="tabs" role="tablist" aria-label="詳しく">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`${id}-${t}`}
            className="tab"
            aria-selected={tab === t}
            aria-controls={`${id}-panel`}
            onClick={() => setTab(t)}
          >
            {TAB_LABEL[t]}
            {count[t] ? <span className="num tab-count">{count[t]}</span> : null}
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'about' ? <About issue={issue} /> : null}
        {tab === 'history' ? <History issue={issue} view={view} /> : null}
        {tab === 'evidence' ? (
          evidence.length > 0 ? (
            <EvidenceFold evidence={evidence} open />
          ) : (
            <p className="muted">根拠はまだありません。</p>
          )
        ) : null}
        {tab === 'links' ? <Links issue={issue} /> : null}
        {tab === 'edit' ? <Edit issue={issue} view={view} /> : null}
      </div>
    </Dialog>
  );
}

function About({ issue }: { readonly issue: ViewIssue }) {
  return (
    <dl className="facts">
      <div>
        <dt>だれの番</dt>
        <dd>
          <TurnMark turn={issue.turn} />
        </dd>
      </div>
      <div>
        <dt>次</dt>
        <dd>{issue.next}</dd>
      </div>
      <div>
        <dt>進み具合</dt>
        <dd>{roomProgress(issue)}</dd>
        <dd>
          <RequestConclusion issue={issue} />
        </dd>
      </div>
      {issue.gist ? (
        <div>
          <dt>ひとこと</dt>
          <dd className="pre">{issue.gist}</dd>
        </div>
      ) : null}
      {issue.conclusion?.state === 'approved' ? (
        <div>
          <dt>結論（確定）</dt>
          <dd className="pre">{issue.conclusion.text}</dd>
        </div>
      ) : null}
      {issue.due ? (
        <div>
          <dt>期限</dt>
          <dd>{issue.due}</dd>
        </div>
      ) : null}
      {issue.tags.length > 0 ? (
        <div>
          <dt>タグ</dt>
          <dd>
            <TagList tags={issue.tags} />
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function History({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  if (issue.log.length === 0) return <p className="muted">経緯はまだありません。</p>;
  return (
    <ol className="plain-list history">
      {[...issue.log].reverse().map((l, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 経緯は追記だけ
        <li key={i}>
          <p className="small muted num">
            {formatAt(l.at)}・{l.by === 'ai' ? 'AI' : 'あなた'}
          </p>
          <p className="pre">
            <PlainText view={view} text={l.text} />
          </p>
        </li>
      ))}
    </ol>
  );
}

const isStored = (type: ViewLink['type']): type is LinkType => (LINK_TYPES as readonly string[]).includes(type);

/** 関係する論点（直せるときは外せる） */
function Links({ issue }: { readonly issue: ViewIssue }) {
  const { live, run } = useRun();
  if (issue.links.length === 0) return <p className="muted">関係する論点はありません。</p>;
  return (
    <ul className="plain-list">
      {issue.links.map((l) => {
        const type = l.type;
        return (
          <li key={`${l.dir}:${l.type}:${l.issue}`}>
            <p className="small muted">{LINK_LABELS[l.type]}</p>
            <IssueJump id={l.issue} title={l.title} />
            {l.note ? <p className="small muted pre">{l.note}</p> : null}
            {live && isStored(type) ? (
              <button
                type="button"
                className="btn quiet compact"
                aria-label={`${l.title} との関係を外す`}
                onClick={() =>
                  void run(
                    l.dir === 'out'
                      ? { op: 'unlink', issue: issue.id, to: l.issue, type }
                      : { op: 'unlink', issue: l.issue, to: issue.id, type },
                  )
                }
              >
                外す
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Edit({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const [tags, setTags] = useState(false);
  return (
    <div className="edit-panel">
      <IssueForm issue={issue} />
      <ConclusionEdit issue={issue} />
      {issue.items.length > 0 ? (
        <section className="edit-items" aria-labelledby="edit-items-h">
          <h3 id="edit-items-h" className="part-h">
            質問
          </h3>
          <ul className="edit-qs">
            {issue.items.map((item) => (
              <li key={item.id}>
                <details className="edit-q">
                  <summary aria-label={`${item.id} を直す`}>
                    <span className="edit-q-title">{clip(item.text, 28)}</span>
                    <span className="edit-q-meta">
                      {ITEM_STATUS_TEXT[item.status]}・{item.party ?? '相手は未定'}
                    </span>
                  </summary>
                  <QuestionEdit item={item} view={view} />
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <button type="button" className="btn quiet" onClick={() => setTags(true)}>
        <Tags className="ic-s" aria-hidden="true" />
        タグの一覧
      </button>
      {tags ? <TagsDialog view={view} onClose={() => setTags(false)} /> : null}
    </div>
  );
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 題・タグ・期限を 1 つのフォームで（保存は 1 つ）。保留は、その場で切り替える */
function IssueForm({ issue }: { readonly issue: ViewIssue }) {
  const store = useRontenStore();
  const { busy, run } = useRun();
  const title = useField(issue.title);
  const due = useField(issue.due ?? '');
  const [tags, setTags] = useState<readonly string[] | null>(null);
  const shownTags = tags ?? issue.tags;
  const parked = issue.status === 'parked';
  const changed =
    (title.dirty && title.value.trim() !== '') || due.dirty || (tags !== null && !sameList(tags, issue.tags));
  return (
    <>
      <form
        className="sub-form issue-form"
        aria-label="題・タグ・期限"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = title.value.trim();
          const ops: HumanOp[] = [];
          if (title.dirty && name && name !== issue.title)
            ops.push({ op: 'rename_issue', issue: issue.id, title: name });
          if (tags !== null && !sameList(tags, issue.tags))
            ops.push({ op: 'set_issue_tags', issue: issue.id, tags: [...tags] });
          if (due.dirty) ops.push({ op: 'set_due', issue: issue.id, due: due.value.trim() || null });
          if (ops.length > 0 && (await store.getState().runAll(ops))) {
            title.reset();
            due.reset();
            setTags(null);
          }
        }}
      >
        <label className="field">
          <span>題</span>
          <input type="text" value={title.value} onChange={(e) => title.set(e.target.value)} />
        </label>
        <TagField tags={shownTags} onChange={setTags} />
        <label className="field">
          <span>期限（日付か、「12月上旬」などの文字）</span>
          <input type="text" value={due.value} onChange={(e) => due.set(e.target.value)} />
        </label>
        <div className="actions">
          <button type="submit" className="btn primary" disabled={busy || !changed} aria-busy={busy}>
            保存
          </button>
        </div>
      </form>
      <div className="actions">
        <button
          type="button"
          className="btn second"
          disabled={busy}
          onClick={() => void run({ op: 'park', issue: issue.id, parked: !parked })}
        >
          {parked ? '保留から戻す' : '保留にする'}
        </button>
      </div>
    </>
  );
}

/** フォームの中のタグ（外す・足すは、保存するまで送らない） */
function TagField({
  tags,
  onChange,
}: {
  readonly tags: readonly string[];
  readonly onChange: (tags: readonly string[]) => void;
}) {
  const known = useRonten((s) => s.view?.tags);
  const [text, setText] = useState('');
  const listId = useId();
  const add = () => {
    const next = addTags(tags, text);
    if (next.length !== tags.length) onChange(next);
    setText('');
  };
  return (
    <fieldset className="field tag-field">
      <legend>タグ</legend>
      <div className="tag-editor">
        {tags.map((t) => (
          <span key={t} className="tag removable">
            {t}
            <button
              type="button"
              className="tag-x"
              aria-label={`タグ「${t}」を外す`}
              onClick={() => onChange(tags.filter((x) => x !== t))}
            >
              <X aria-hidden="true" />
            </button>
          </span>
        ))}
        <label className="tag-add">
          <span className="sr-only">タグを足す</span>
          <input
            type="text"
            list={listId}
            placeholder="＋タグ（Enter）"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
          />
        </label>
        <datalist id={listId}>
          {(known ?? []).map((t) => (
            <option key={t.name} value={t.name} />
          ))}
        </datalist>
      </div>
    </fieldset>
  );
}

/** 結論を書いて（直して）確定する・確定した結論を取り消す（理由） */
function ConclusionEdit({ issue }: { readonly issue: ViewIssue }) {
  const { busy, run } = useRun();
  const [mode, setMode] = useState<'menu' | 'write' | 'revoke'>('menu');
  const [reason, setReason] = useState('');
  const c = issue.conclusion;
  if (mode === 'write') {
    return (
      <ConclusionForm
        issue={issue}
        submit={c === null ? 'この結論で確定' : '直して確定'}
        onCancel={() => setMode('menu')}
      />
    );
  }
  if (mode === 'revoke') {
    return (
      <form
        className="sub-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const why = reason.trim();
          if (await run({ op: 'reject_conclusion', issue: issue.id, ...(why ? { reason: why } : {}) })) {
            setReason('');
            setMode('menu');
          }
        }}
      >
        <label className="field">
          <span>取り消す理由（任意。AI が読みます）</span>
          <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="actions">
          <button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>
            結論を取り消す
          </button>
          <button type="button" className="btn quiet" onClick={() => setMode('menu')}>
            戻る
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="actions">
      <button type="button" className="btn second" onClick={() => setMode('write')}>
        {c === null ? '結論を書いて確定' : '結論を直して確定'}
      </button>
      {c?.state === 'approved' ? (
        <button type="button" className="btn quiet" onClick={() => setMode('revoke')}>
          結論を取り消す…
        </button>
      ) : null}
    </div>
  );
}

const NO_PARTY = '';

/** 質問の状態・聞く相手・タグ・別の論点へ移す */
function QuestionEdit({ item, view }: { readonly item: ViewItem; readonly view: View }) {
  const store = useRontenStore();
  const { busy, run } = useRun();
  const [target, setTarget] = useState('');
  const others = view.issues.filter((i) => i.id !== item.issue);
  return (
    <div className="edit-row">
      <label className="select-field">
        <span>状態</span>
        <select
          aria-label={`${item.id} の状態`}
          value={item.status}
          onChange={(e) => {
            // 選べるのは ITEM_STATUSES の値だけ：表から引く（型の断定をしない）
            const status = ITEM_STATUSES.find((s) => s === e.target.value);
            if (status) void store.getState().run({ op: 'set_item_status', item: item.id, status });
          }}
        >
          {ITEM_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ITEM_STATUS_TEXT[s]}
            </option>
          ))}
        </select>
      </label>
      <label className="select-field">
        <span>聞く相手</span>
        <select
          aria-label={`${item.id} の聞く相手`}
          value={item.party ?? NO_PARTY}
          onChange={(e) =>
            void store.getState().run({ op: 'set_item_party', item: item.id, party: e.target.value || null })
          }
        >
          <option value={NO_PARTY}>未定</option>
          {partyChoices(view).map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <TagEditor
        tags={item.tags}
        label={`${item.id} のタグ`}
        toOp={(tags) => ({ op: 'set_item_tags', item: item.id, tags })}
      />
      <form
        className="move-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!target) return;
          // 選ぶ欄の値（文字）から、移す先の論点を引く
          const to = target === 'none' ? null : view.issues.find((i) => i.id === target)?.id;
          if (to === undefined) return;
          if (await run({ op: 'move_item', id: item.id, issue: to })) setTarget('');
        }}
      >
        <label className="select-field">
          <span>{item.issue === null ? '論点へ移す' : '別の論点へ移す'}</span>
          <select aria-label={`${item.id} を移す先`} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">選ぶ…</option>
            {item.issue !== null ? <option value="none">どの論点にも入れない</option> : null}
            {others.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title}（{i.id}）
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn second" disabled={!target || busy} aria-busy={busy}>
          移す
        </button>
      </form>
    </div>
  );
}

/** まだ論点に入っていない質問：ふつうは AI が論点に入れる。自分で入れるときは「移す」 */
export function Unassigned({ view }: { readonly view: View }) {
  const live = useLive();
  return (
    <article className="reading" aria-labelledby="unassigned-title">
      <header className="reading-head">
        <h2 id="unassigned-title" className="reading-title">
          まだ論点に入っていない質問
        </h2>
        <p className="muted">ふつうは AI が論点に入れます。自分で入れるときは、移す先を選びます。</p>
      </header>
      {view.unassigned.length === 0 ? <p className="muted">ありません。</p> : null}
      <ul className="plain-list unassigned">
        {view.unassigned.map((item) => (
          <li key={item.id} aria-label={`質問 ${item.id}`}>
            <p className="pre">{item.draft?.text ?? item.text}</p>
            <p className="small muted">
              <span>{item.party ? `${item.party}へ` : '聞く相手は未定'}</span>
              <span>・{ITEM_STATUS_TEXT[item.status]}</span>
              <span className="id"> {item.id}</span>
            </p>
            <TagList tags={item.tags} />
            {live && isPending(item.status) && item.party === view.internalParty ? (
              <InternalAnswer item={item} />
            ) : null}
            {live ? <QuestionEdit item={item} view={view} /> : null}
          </li>
        ))}
      </ul>
    </article>
  );
}

/** 社内で決めた答えを書く（`write_reply`）。論点に入っていない社内の質問のため */
function InternalAnswer({ item }: { readonly item: ViewItem }) {
  const { busy, run } = useRun();
  const [text, setText] = useState('');
  return (
    <form
      className="sub-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const body = text.trim();
        if (body && (await run({ op: 'write_reply', item: item.id, text: body }))) setText('');
      }}
    >
      <label className="field">
        <span>社内で決めた答え</span>
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={busy || !text.trim()} aria-busy={busy}>
          答えを残す
        </button>
      </div>
    </form>
  );
}
