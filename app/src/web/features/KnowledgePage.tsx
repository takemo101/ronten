// 決まったこと（ナレッジ）：論点ごとに、題（押すとルーム）・結論の要点 1 行・決まりの行。決まりのまだ無い確定した論点は結論を出す。
// 最後に「論点なし」（既存の一覧・資料から）。絞り込み（文字・状態（有効・見直し中・候補・置き換え済み。1 つ選ぶ。有効はいつも出して 0 件は薄く、
// ほかはあるときだけ）・区分・合意の相手（社内だけも、ここの 1 項目）・タグ）は「絞り込む」1 つに畳み、決まりが 10 件を超えるまで出さない。
// 候補・見直し中があるときは、それを見る札を頭に出す（絞り込みを出さないときも、あることが分かるように）。付いている条件は「条件：… ×」と「条件を外す」。
// 何も無いときは 1 文だけ。
// 決まりの行を押すと、その場で開く：根拠・置き換えの履歴（新しい → 古い）・「ルームで見る ›」。有効な行の「…」に 直す・無効にする。
// 札「候補」では、論点ごとに候補のまとまり（ルーム・いまと同じ部品）を出す。
// 頭の「一覧｜図」で、論点とタグのつながりの図（KnowledgeMap）に切り替える（選んだ方をブラウザに覚える）。図は確定した論点が 3 つ以上になるまで出さない。
// 題の横の「現状のまとめ」（live だけ）：押したときにサーバーから取り、Markdown をコピー・ファイルに保存。
// その横の「決まりを書く」（live だけ）：右から出るシート（狭い幅では全画面）で書く。一覧はシートの横に見えたまま。
// 書いたらシートを閉じ、一覧の書いた決まりの行へ移って短く光らせる。
import { Check, ChevronDown, ChevronRight, FileText, ListFilter, MoreHorizontal, PenLine, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FactId } from '../../shared/ids';
import { FACT_STATE_LABELS } from '../../shared/labels';
import type { View, ViewFact } from '../../shared/model';
import { tagKey } from '../../shared/tags';
import { useLive, useRonten, useRontenStore } from '../context';
import {
  conclusionGist,
  FACT_SHOWS,
  type FactShow,
  factHistory,
  factParties,
  factShowCounts,
  type KnowledgeGroup,
  knowledgeFilterCount,
  knowledgeGroups,
  knowledgeTools,
  NO_KNOWLEDGE_FILTER,
} from '../knowledge';
import type { KnowledgeView } from '../layout';
import { sameTag, tagGroups } from '../tags';
import { formatWhen } from '../when';
import { FactEdit, FactLine, FactMove, FactReasonForm, FactsChooser, FactWrite, ReviewMark } from './Facts';
import { KnowledgeMap } from './KnowledgeMap';
import { AiText, type Condition, Conditions, Dialog, EvidenceFold, Menu, useCopy } from './parts';

const VIEWS: readonly { readonly value: KnowledgeView; readonly label: string }[] = [
  { value: 'list', label: '一覧' },
  { value: 'map', label: '図' },
];

/** まれな状態のうち、あることを頭の札で知らせるもの（絞り込みを畳んでいても） */
const RARE_SHOWS: readonly FactShow[] = ['proposed', 'review'];

/** 状態の札の語（有効・見直し中・候補・置き換え済み） */
const showLabel = (s: FactShow): string => FACT_SHOWS.find((x) => x.value === s)?.label ?? s;

/** 書いた決まりの行を光らせる長さ（ミリ秒） */
const LIT_MS = 2000;

export function KnowledgePage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const live = useLive();
  const filter = useRonten((s) => s.knowledge);
  const tools = knowledgeTools(view);
  // 図は、確定した論点が 3 つ以上になるまで出さない（覚えた見せ方が図でも、一覧にする）
  const remembered = useRonten((s) => s.knowledgeView);
  const mode = tools.map ? remembered : 'list';
  const [filtering, setFiltering] = useState(false);
  const [writing, setWriting] = useState(false);
  const [lit, setLit] = useState<FactId | null>(null);
  useEffect(() => {
    if (lit === null) return;
    const timer = setTimeout(() => setLit(null), LIT_MS);
    return () => clearTimeout(timer);
  }, [lit]);
  const groups = knowledgeGroups(view, filter);
  const counts = factShowCounts(view, filter);
  const parties = factParties(view);
  const { setKnowledge } = store.getState();
  /** 書いた決まりを一覧で見せる：図なら一覧へ、今の絞り込みで出なければ絞り込みを外す */
  const reveal = (id: FactId) => {
    const { view: next, knowledge } = store.getState();
    if (mode === 'map') store.getState().setKnowledgeView('list');
    const shown = next && knowledgeGroups(next, knowledge).some((g) => g.facts.some((f) => f.id === id));
    if (!shown) setKnowledge(NO_KNOWLEDGE_FILTER);
    setLit(id);
  };
  // 何も無い（決まりも、確定した論点も無い）：絞り込みを出さず 1 文だけ
  const empty = view.facts.length === 0 && knowledgeGroups(view, NO_KNOWLEDGE_FILTER).length === 0;
  // タグは、論点・質問のタグに、決まりにだけ付いたタグを足したもの。今の札で出るもののあるものだけ（件数つき。押しても行き止まりにならない）
  const known = new Set(view.tags.map((t) => tagKey(t.name)));
  const factOnly = [...new Set(view.facts.flatMap((f) => f.tags))].flatMap((name) => {
    const key = tagKey(name);
    if (known.has(key)) return [];
    known.add(key);
    return [{ name, issues: 0, items: 0 }];
  });
  const tags = [...view.tags, ...factOnly].flatMap((t) => {
    const n = knowledgeGroups(view, { ...NO_KNOWLEDGE_FILTER, show: filter.show, tags: [t.name] }).length;
    return n > 0 ? [{ ...t, issues: n }] : [];
  });
  const conds: Condition[] = [
    ...filter.tags.map((t) => ({ key: `tag:${t}`, label: t, off: () => store.getState().toggleKnowledgeTag(t) })),
    ...(filter.kind === null
      ? []
      : [{ key: 'kind', label: `区分 ${filter.kind}`, off: () => setKnowledge({ kind: null }) }]),
    ...(filter.party === null
      ? []
      : [{ key: 'party', label: `合意 ${filter.party}`, off: () => setKnowledge({ party: null }) }]),
    ...(filter.show === 'active'
      ? []
      : [{ key: 'show', label: showLabel(filter.show), off: () => setKnowledge({ show: 'active' }) }]),
    ...(filter.text.trim() === ''
      ? []
      : [{ key: 'text', label: `「${filter.text.trim()}」`, off: () => setKnowledge({ text: '' }) }]),
  ];
  const used = knowledgeFilterCount(filter);
  // 候補・見直し中（まれな状態）：あれば、それを見る札を頭に出す（絞り込みを畳んでいても、あることが分かる）
  const rare = RARE_SHOWS.filter((s) => counts[s] > 0 && filter.show !== s);

  return (
    <div className="page knowledge" data-view={mode}>
      <header className="page-head knowledge-head">
        <div className="knowledge-title">
          <h2 className="page-title">決まったこと</h2>
          <ReportMenu />
          {live ? (
            <button
              type="button"
              className="btn quiet compact report-btn"
              aria-expanded={writing}
              onClick={() => setWriting(true)}
            >
              <PenLine className="ic-s" aria-hidden="true" />
              決まりを書く
            </button>
          ) : null}
        </div>
        {tools.map ? (
          <fieldset className="segments view-switch">
            <legend className="sr-only">見せ方</legend>
            {VIEWS.map((v) => (
              <button
                key={v.value}
                type="button"
                className="segment"
                aria-pressed={mode === v.value}
                onClick={() => store.getState().setKnowledgeView(v.value)}
              >
                {v.label}
              </button>
            ))}
          </fieldset>
        ) : null}
        <p className="muted knowledge-lead">
          {tools.map ? '論点ごとの結論と決まり。図では、論点とタグのつながりが見えます。' : '論点ごとの結論と決まり。'}
        </p>
        {writing ? (
          <Dialog title="決まりを書く" variant="sheet" onClose={() => setWriting(false)}>
            <p className="muted small">書いた決まりはすぐ有効になります。出どころは根拠として残ります。</p>
            <FactWrite
              view={view}
              onCancel={() => setWriting(false)}
              onDone={(id) => {
                setWriting(false);
                if (id) reveal(id);
              }}
            />
          </Dialog>
        ) : null}
      </header>
      {mode === 'map' ? (
        <KnowledgeMap view={view} />
      ) : empty ? (
        <p className="muted">まだ決まったことはありません。ルームで結論を確定すると、ここに出ます。</p>
      ) : (
        <>
          {tools.filter || rare.length > 0 ? (
            <div className="knowledge-tools">
              {tools.filter ? (
                <button
                  type="button"
                  className="btn quiet compact"
                  aria-expanded={filtering}
                  aria-controls="knowledge-filter"
                  aria-label={used > 0 ? `絞り込む（条件 ${used}）` : '絞り込む'}
                  onClick={() => setFiltering(!filtering)}
                >
                  <ListFilter className="ic-s" aria-hidden="true" />
                  絞り込む
                  {used > 0 ? <span className="num chip-count">{used}</span> : null}
                </button>
              ) : null}
              {rare.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip"
                  aria-label={`${showLabel(s)} ${counts[s]} 件を見る`}
                  onClick={() => setKnowledge({ show: s })}
                >
                  {showLabel(s)}
                  <span className="num chip-count">{counts[s]}</span>
                </button>
              ))}
            </div>
          ) : null}
          {tools.filter && filtering ? (
            <search id="knowledge-filter" className="filters knowledge-filters">
              <label className="search">
                <Search className="ic-s" aria-hidden="true" />
                <span className="sr-only">決まったことを文字で探す</span>
                <input
                  type="search"
                  placeholder="文字で探す"
                  value={filter.text}
                  onChange={(e) => setKnowledge({ text: e.target.value })}
                />
              </label>
              <div className="fact-filter">
                <fieldset className="fact-shows">
                  <legend className="sr-only">決まりの状態</legend>
                  {FACT_SHOWS.filter((s) => s.main || counts[s.value] > 0 || filter.show === s.value).map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className="chip"
                      aria-pressed={filter.show === s.value}
                      data-empty={counts[s.value] === 0 ? '' : undefined}
                      onClick={() => setKnowledge({ show: s.value })}
                    >
                      {s.label}
                      <span className="num chip-count">{counts[s.value]}</span>
                    </button>
                  ))}
                </fieldset>
                <label className="pick">
                  <span className="pick-label">区分</span>
                  <select
                    aria-label="区分で絞る"
                    value={filter.kind ?? ''}
                    onChange={(e) => setKnowledge({ kind: e.target.value || null })}
                  >
                    <option value="">すべて</option>
                    {view.factKinds.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
                {parties.length > 0 ? (
                  <label className="pick">
                    <span className="pick-label">合意の相手</span>
                    <select
                      aria-label="合意の相手で絞る"
                      value={filter.party ?? ''}
                      onChange={(e) => setKnowledge({ party: e.target.value || null })}
                    >
                      <option value="">すべて</option>
                      {parties.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              {tags.length > 0 ? (
                <fieldset className="tag-groups">
                  <legend className="pick-label">タグ</legend>
                  {tagGroups(tags).map((g) => (
                    <div key={g.category ?? ''} className="tag-row">
                      {g.category ? <span className="tag-cat">{g.category}</span> : null}
                      {g.tags.map((t) => (
                        <button
                          key={t.name}
                          type="button"
                          className="chip"
                          aria-pressed={filter.tags.some((s) => sameTag(s, t.name))}
                          aria-label={`タグ ${t.name}`}
                          onClick={() => store.getState().toggleKnowledgeTag(t.name)}
                        >
                          {t.label}
                          <span className="num chip-count">{t.issues}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </fieldset>
              ) : null}
            </search>
          ) : null}
          <Conditions conds={conds} onClear={() => setKnowledge(NO_KNOWLEDGE_FILTER)} />

          {groups.length === 0 ? (
            <div className="empty-line">
              <p className="muted">合う決まりがありません。</p>
              <button type="button" className="btn quiet compact" onClick={() => setKnowledge(NO_KNOWLEDGE_FILTER)}>
                条件を外す
              </button>
            </div>
          ) : null}
          <ul className="settled-list" aria-label="決まったことの一覧">
            {groups.map((g, i) => (
              <SettledEntry
                key={g.issue?.id ?? 'none'}
                group={g}
                view={view}
                choose={filter.show === 'proposed'}
                lead={i === 0}
                lit={lit}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * 現状のまとめ（`GET /api/report`）：文字の小さなボタンのメニューで「Markdown をコピー」「ファイルに保存（.md）」。
 * 取るのは押したとき。static（サーバーが無い）では出さず、サーバーにつながらない間は押せない
 */
function ReportMenu() {
  const store = useRontenStore();
  const live = useLive();
  const offline = useRonten((s) => s.offline);
  const [busy, setBusy] = useState(false);
  const { copied, copy, manual } = useCopy();
  if (!live) return null;
  const fetched = async (use: (text: string) => unknown) => {
    setBusy(true);
    try {
      const text = await store.getState().report();
      if (text !== null) await use(text);
    } finally {
      setBusy(false);
    }
  };
  const save = (text: string) => {
    const d = new Date();
    const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `現状のまとめ-${day}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return (
    <>
      <Menu
        label={copied ? 'コピーしました' : '現状のまとめ'}
        className="btn quiet compact report-btn"
        disabled={busy || offline}
        button={
          copied ? (
            <>
              <Check className="ic-s" aria-hidden="true" />
              コピーしました
            </>
          ) : (
            <>
              <FileText className="ic-s" aria-hidden="true" />
              現状のまとめ
              <ChevronDown className="ic-s" aria-hidden="true" />
            </>
          )
        }
        choices={[
          { key: 'copy', label: 'Markdown をコピー', onSelect: () => void fetched(copy) },
          { key: 'save', label: 'ファイルに保存（.md）', onSelect: () => void fetched(save) },
        ]}
      />
      {manual}
    </>
  );
}

/** 論点 1 つのまとまり：題・結論の要点 1 行・決まりの行（決まりがまだなら結論）。論点なしは見出しだけ */
function SettledEntry({
  group,
  view,
  choose,
  lead,
  lit,
}: {
  readonly group: KnowledgeGroup;
  readonly view: View;
  /** 候補のまとまりで出す（札「候補」） */
  readonly choose: boolean;
  readonly lead: boolean;
  /** 今書いた決まり（その行を光らせる） */
  readonly lit: FactId | null;
}) {
  const store = useRontenStore();
  const { issue, facts } = group;
  const c = issue?.conclusion;
  const shown = c && c.state !== 'rejected' ? c : null;
  const review = issue?.autoFlags.find((f) => f.type === 'review');
  const name = issue ? issue.title : '論点なし';
  return (
    <li className="settled" data-phase={issue?.phase} aria-label={name}>
      {issue ? (
        <button type="button" className="jump settled-title" onClick={() => store.getState().openIssue(issue.id)}>
          <span>{issue.title}</span>
          <span className="id">{issue.id}</span>
        </button>
      ) : (
        <p className="settled-title muted">論点なし（資料・既存の一覧から）</p>
      )}
      {facts.length === 0 && c ? (
        <>
          <AiText view={view} text={c.text} className="settled-text" />
          {c.why ? (
            <div className="small muted conclusion-why">
              <p className="tcard-over">理由</p>
              <AiText view={view} text={c.why} />
            </div>
          ) : null}
        </>
      ) : shown ? (
        <p className="settled-gist">{conclusionGist(shown.text)}</p>
      ) : null}
      {issue?.phase === 'review' && review ? <p className="small warn-text pre">見直し：{review.note}</p> : null}
      {facts.length === 0 && c?.decidedAt ? (
        <p className="small muted num">{formatWhen(c.decidedAt, new Date())} に確定</p>
      ) : null}
      {facts.length === 0 ? null : choose ? (
        <FactsChooser facts={facts} view={view} lead={lead} />
      ) : (
        <ul className="fact-rows" aria-label={`${name}の決まり`}>
          {facts.map((f) => (
            <FactRow key={f.id} fact={f} view={view} lit={lit === f.id} />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * 決まりの 1 行：押すとその場で開く（根拠・置き換えの履歴・ルームで見る ›）。有効な行の「…」に 直す・無効にする・別の論点へ移す、
 * 置き換え済みの行の「…」に 別の論点へ移す。`lit` は今書いた行（そこへ移って光らせる）
 */
function FactRow({ fact, view, lit }: { readonly fact: ViewFact; readonly view: View; readonly lit: boolean }) {
  const store = useRontenStore();
  const live = useLive();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'none' | 'edit' | 'retire' | 'move'>('none');
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (lit) ref.current?.scrollIntoView({ block: 'center' });
  }, [lit]);
  const history = open ? factHistory(view, fact) : [];
  const issue = fact.issue;
  return (
    <li
      ref={ref}
      className="fact-row"
      data-state={fact.state}
      data-open={open ? '' : undefined}
      data-lit={lit ? '' : undefined}
      aria-label={`決まり ${fact.id}`}
    >
      <div className="fact-line">
        <button type="button" className="fact-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <FactLine fact={fact} />
        </button>
        <ReviewMark fact={fact} />
        {live && (fact.state === 'active' || fact.state === 'superseded') ? (
          <Menu
            label={`${fact.id} の操作`}
            className="icon-btn"
            button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
            choices={[
              ...(fact.state === 'active'
                ? [
                    { key: 'edit', label: '直す', onSelect: () => setMode('edit') },
                    { key: 'retire', label: '無効にする', onSelect: () => setMode('retire') },
                  ]
                : []),
              {
                key: 'move',
                label: fact.issue === null ? '論点へ移す' : '別の論点へ移す',
                onSelect: () => setMode('move'),
              },
            ]}
          />
        ) : null}
      </div>
      {mode === 'edit' ? <FactEdit fact={fact} view={view} onDone={() => setMode('none')} /> : null}
      {mode === 'retire' ? <FactReasonForm fact={fact.id} op="retire_fact" onDone={() => setMode('none')} /> : null}
      {mode === 'move' ? <FactMove fact={fact} view={view} onDone={() => setMode('none')} /> : null}
      {open ? (
        <div className="fact-open">
          <EvidenceFold evidence={fact.evidence} />
          {history.length > 0 ? (
            <div className="small fact-history">
              <p className="tcard-over">置き換えの履歴（新しい順）</p>
              <ol aria-label={`${fact.id} の置き換えの履歴`}>
                {history.map((h) => (
                  <li key={h.id} data-state={h.state} aria-current={h.id === fact.id ? 'true' : undefined}>
                    {h.text}
                    <span className="muted">（{FACT_STATE_LABELS[h.state]}）</span> <span className="id">{h.id}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {issue ? (
            <button type="button" className="jump" onClick={() => store.getState().openIssue(issue)}>
              ルームで見る
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
