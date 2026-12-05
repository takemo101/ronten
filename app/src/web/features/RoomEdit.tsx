// ルームの「詳しく」と「直す」：右から出るシート（狭い幅では全画面）（判断 16：押すまで出さない）。
//   詳しく：頭（題の横に ID・ひとこと・状態の 1 行・タグ）の下に、同じ形の節を並べる（空の節は出さない）：
//   結論と決まり（結論の要点 1 行・有効な決まり・候補の数）／関係する論点（直せるときは外せる）／根拠（畳む）／経緯（ベルの変化の記録と同じ形）。
//   直す：題・タグ・期限は 1 つのフォームで保存は 1 つ。保留。結論を書く・取り消す。質問は 1 行ずつ（題・状態・相手）、押すと開いて直す。
// まだ論点に入っていない質問（未分類）の画面も、ここ。
import { ChevronRight, Tags, X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { clip, LINK_LABELS, STATUS_LABELS } from '../../shared/labels';
import {
  type HumanOp,
  ITEM_STATUSES,
  LINK_TYPES,
  type LinkType,
  type View,
  type ViewIssue,
  type ViewItem,
  type ViewLink,
} from '../../shared/model';
import { isPending } from '../../shared/sending';
import { useLive, useRonten, useRontenStore } from '../context';
import { conclusionGist } from '../knowledge';
import { itemFlags, logRounds, nextStep } from '../rooms';
import { addTags } from '../tags';
import { ConclusionForm, PartyOptions, RejectConclusionForm, ReplyForm } from './Decide';
import { FactMeta } from './Facts';
import {
  Dialog,
  EvidenceList,
  EvidenceWarn,
  Flags,
  IssueJump,
  MoreRow,
  RoundDays,
  StageMark,
  TagEditor,
  TagList,
  TurnMark,
  useField,
  useRun,
} from './parts';
import { RichText } from './RichText';
import { TagsDialog } from './TagsDialog';

/** 右のシート：詳しく（頭と、結論と決まり・関係・根拠・経緯をまとめて 1 つ）か、直す */
export type SheetTab = 'about' | 'edit';

/** 経緯を一度に見せる数（最後の「さらに n 件」で、次の分を足す） */
const LOG_STEP = 8;

/** 論点の詳しく・直すシート */
export function RoomSheet({
  issue,
  view,
  tab,
  onClose,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  readonly tab: SheetTab;
  readonly onClose: () => void;
}) {
  if (tab === 'edit') {
    return (
      <Dialog title={`${issue.title}（直す）`} variant="sheet" onClose={onClose}>
        <Edit issue={issue} view={view} />
      </Dialog>
    );
  }
  return (
    <Dialog title={issue.title} titleId={issue.id} variant="sheet" dismissOutside onClose={onClose}>
      <AboutHead issue={issue} />
      <div className="sheet-parts">
        <Settled issue={issue} view={view} />
        <Links issue={issue} />
        <EvidencePart issue={issue} />
        <History issue={issue} view={view} onLeave={onClose} />
      </div>
    </Dialog>
  );
}

/**
 * 詳しくの頭：ひとこと（ラベルなしのリード）と、状態の 1 行（段階・だれの番・次の一手・期限・タグ）。
 * やることなしの論点は、だれの番と次の一手を出さない（段階の言い直しなので）
 */
function AboutHead({ issue }: { readonly issue: ViewIssue }) {
  const next = nextStep(issue);
  return (
    <section className="about-head" aria-label="概要">
      {issue.gist ? <RichText text={issue.gist} className="about-gist" /> : null}
      <p className="about-state">
        <StageMark issue={issue} />
        {issue.turn === 'none' ? null : <TurnMark turn={issue.turn} issue={issue.id} />}
        {next ? <span className="about-next">次：{next}</span> : null}
        {issue.due ? <span className="about-due">期限：{issue.due}</span> : null}
        <TagList tags={issue.tags} />
      </p>
    </section>
  );
}

/** 詳しくの節：見出しは同じ形（節の間は細い線） */
function Part({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <section className="sheet-part" aria-label={label}>
      <h3 className="part-h">{label}</h3>
      {children}
    </section>
  );
}

/**
 * 結論と決まり：有効な決まりの箇条・決まりの候補の数。結論は要点（最初の段落を 1 行。全文はルームの結論のカード）を、
 * 案のときと、確定でも決まりにまだ分けていないときだけ（分けたあとは決まりが同じことを言うので出さない）。
 * 結論（却下は除く）も決まりも候補も無ければ出さない
 */
function Settled({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const facts = view.facts.filter((f) => f.issue === issue.id && f.state === 'active');
  const candidates = view.facts.filter((f) => f.issue === issue.id && f.state === 'proposed').length;
  const c = issue.conclusion;
  const gist = c && (c.state === 'proposed' || (c.state === 'approved' && facts.length === 0)) ? c : null;
  if (!gist && facts.length === 0 && candidates === 0) return null;
  return (
    <Part label="結論と決まり">
      {gist ? (
        <p className="about-conclusion" title={conclusionGist(gist.text)}>
          {gist.state === 'proposed' ? <span className="muted">案：</span> : null}
          {conclusionGist(gist.text)}
        </p>
      ) : null}
      {facts.length > 0 ? (
        <ul className="about-facts" aria-label="決まり">
          {facts.map((f) => (
            <li key={f.id}>
              <span>{f.text}</span>
              <FactMeta fact={f} />
            </li>
          ))}
        </ul>
      ) : null}
      {candidates > 0 ? <p className="small muted">決まりの候補 {candidates} 件（ルームで確かめる）</p> : null}
    </Part>
  );
}

const isStored = (type: ViewLink['type']): type is LinkType => (LINK_TYPES as readonly string[]).includes(type);

/** 関係する論点（あるときだけ。直せるときは外せる） */
function Links({ issue }: { readonly issue: ViewIssue }) {
  const { live, run } = useRun();
  if (issue.links.length === 0) return null;
  return (
    <Part label="関係する論点">
      <ul className="about-links">
        {issue.links.map((l) => {
          const type = l.type;
          return (
            <li key={`${l.dir}:${l.type}:${l.issue}`}>
              <p className="about-link">
                <span className="about-link-type">{LINK_LABELS[l.type]}</span>
                <IssueJump id={l.issue} title={l.title} />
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
              </p>
              {l.note ? <p className="small muted pre">{l.note}</p> : null}
            </li>
          );
        })}
      </ul>
    </Part>
  );
}

/** 根拠（あるときだけ）：見出しを押すと開く（畳んだままでも、照合していない・古い引用は見出しに出る） */
function EvidencePart({ issue }: { readonly issue: ViewIssue }) {
  const evidence = [
    ...(issue.conclusion?.evidence ?? []),
    ...issue.decided.flatMap((d) => d.evidence),
    ...issue.items.flatMap((i) => i.evidence),
  ];
  if (evidence.length === 0) return null;
  return (
    <section className="sheet-part" aria-label="根拠">
      <details className="part-fold">
        <summary className="part-h">
          <ChevronRight className="ic-s part-chev" aria-hidden="true" />
          根拠（{evidence.length}）
          <EvidenceWarn evidence={evidence} />
        </summary>
        <EvidenceList evidence={evidence} />
      </details>
    </section>
  );
}

/**
 * 経緯（あるときだけ。いちばん下）：ベルの変化の記録と同じ形（日ごとの見出し・だれの印と時刻・文は 2 行まで）。新しい順に 8 件ずつ。
 * 文の頭の、この論点自身の ID と題は外す（ほかの論点は題のリンク。押すとそのルームへ）
 */
function History({
  issue,
  view,
  onLeave,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  readonly onLeave: () => void;
}) {
  const [count, setCount] = useState(LOG_STEP);
  if (issue.log.length === 0) return null;
  return (
    <Part label="経緯">
      <div className="about-history">
        <RoundDays
          view={view}
          now={new Date()}
          level={4}
          onOpen={onLeave}
          rounds={logRounds(issue, count).map((r) => ({
            key: r.key,
            label: `往復 ${r.round}`,
            by: r.by,
            at: r.at,
            fresh: false,
            changes: r.texts,
          }))}
        />
        <MoreRow rest={issue.log.length - count} step={LOG_STEP} onMore={() => setCount(count + LOG_STEP)} />
      </div>
    </Part>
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
                      {STATUS_LABELS[item.status]}・{item.party ?? '聞く相手は未定'}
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
  const [mode, setMode] = useState<'menu' | 'write' | 'revoke'>('menu');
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
      <RejectConclusionForm
        issue={issue}
        label="取り消す理由（任意。AI が読みます）"
        submit="確定を取り消す"
        onDone={() => setMode('menu')}
      />
    );
  }
  return (
    <div className="actions">
      <button type="button" className="btn second" onClick={() => setMode('write')}>
        {c === null ? '結論を書いて確定' : '結論を直して確定'}
      </button>
      {c?.state === 'approved' ? (
        <button type="button" className="btn quiet" onClick={() => setMode('revoke')}>
          確定を取り消す
        </button>
      ) : null}
    </div>
  );
}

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
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <label className="select-field">
        <span>聞く相手</span>
        <select
          aria-label={`${item.id} の聞く相手`}
          value={item.party ?? ''}
          onChange={(e) =>
            void store.getState().run({ op: 'set_item_party', item: item.id, party: e.target.value || null })
          }
        >
          <PartyOptions view={view} none="未定" />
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
              <span>・{STATUS_LABELS[item.status]}</span>
              <span className="id"> {item.id}</span>
              <Flags types={itemFlags(item, true)} />
            </p>
            <TagList tags={item.tags} />
            {live && isPending(item.status) && item.party === view.internalParty ? (
              <ReplyForm item={item.id} party={item.party} internal />
            ) : null}
            {live ? <QuestionEdit item={item} view={view} /> : null}
          </li>
        ))}
      </ul>
    </article>
  );
}
