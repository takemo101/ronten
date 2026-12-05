// 決まったこと（ナレッジ）：論点ごとに、題（押すとルーム）・結論の要点 1 行・決まりの行。決まりのまだ無い確定した論点は結論を出す。
// 最後に「論点なし」（既存の一覧・資料から）。絞り込み：文字・タグ・札（有効・候補・社内だけ・置き換え済み。1 つ選ぶ）・区分・相手。
// 決まりの行を押すと、その場で開く：根拠・置き換えの履歴（新しい → 古い）・「ルームで見る」。有効な行の「…」に 直す・取り消す。
// 札「候補」では、論点ごとに候補のまとまり（ルーム・いまと同じ部品）を出す。
// 頭の「一覧｜図」で、論点とタグのつながりの図（KnowledgeMap）に切り替える（選んだ方をブラウザに覚える）。
import { ChevronRight, MoreHorizontal, Search } from 'lucide-react';
import { useState } from 'react';
import { FACT_STATE_LABELS } from '../../shared/labels';
import type { View, ViewFact } from '../../shared/model';
import { tagKey } from '../../shared/tags';
import { useLive, useRonten, useRontenStore } from '../context';
import {
  conclusionGist,
  FACT_SHOWS,
  factHistory,
  factParties,
  factShowCounts,
  type KnowledgeGroup,
  knowledgeGroups,
  NO_KNOWLEDGE_FILTER,
} from '../knowledge';
import type { KnowledgeView } from '../layout';
import { sameTag, tagGroups } from '../tags';
import { formatAt } from '../when';
import { FactEdit, FactMeta, FactReasonForm, FactsChooser } from './Facts';
import { KnowledgeMap } from './KnowledgeMap';
import { AiText, type Condition, Conditions, EvidenceFold, Menu } from './parts';

const VIEWS: readonly { readonly value: KnowledgeView; readonly label: string }[] = [
  { value: 'list', label: '一覧' },
  { value: 'map', label: '図' },
];

export function KnowledgePage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const filter = useRonten((s) => s.knowledge);
  const mode = useRonten((s) => s.knowledgeView);
  const groups = knowledgeGroups(view, filter);
  const counts = factShowCounts(view, filter);
  const parties = factParties(view);
  const { setKnowledge } = store.getState();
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
  ];

  return (
    <div className="page knowledge" data-view={mode}>
      <header className="page-head knowledge-head">
        <div>
          <h2 className="page-title">決まったこと</h2>
          <p className="muted">
            {mode === 'map'
              ? '論点とタグのつながり。点を押すと中身が出ます（タグの札は、その札の論点の一覧へ）。'
              : '論点ごとの結論と決まり。決まりを押すと、根拠と置き換えの履歴が出ます。'}
          </p>
        </div>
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
      </header>
      {mode === 'map' ? (
        <KnowledgeMap view={view} />
      ) : (
        <>
          <search className="filters knowledge-filters">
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
              <fieldset className="tag-row">
                <legend className="sr-only">決まりの状態</legend>
                {FACT_SHOWS.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    className="chip"
                    aria-pressed={filter.show === s.value}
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
                <legend className="sr-only">タグ</legend>
                {tagGroups(tags).map((g) => (
                  <div key={g.category ?? ''} className="tag-row">
                    <span className="tag-cat">{g.category ?? 'タグ'}</span>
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
          <Conditions conds={conds} onClear={() => setKnowledge(NO_KNOWLEDGE_FILTER)} />

          {groups.length === 0 ? (
            knowledgeGroups(view, NO_KNOWLEDGE_FILTER).length === 0 && view.facts.length === 0 ? (
              <p className="muted">まだ決まったことはありません。ルームで結論を確定すると、ここに出ます。</p>
            ) : (
              <div className="empty-line">
                <p className="muted">合う決まりがありません。</p>
                <button type="button" className="btn quiet compact" onClick={() => setKnowledge(NO_KNOWLEDGE_FILTER)}>
                  条件を外す
                </button>
              </div>
            )
          ) : null}
          <ul className="settled-list" aria-label="決まったことの一覧">
            {groups.map((g, i) => (
              <SettledEntry
                key={g.issue?.id ?? 'none'}
                group={g}
                view={view}
                choose={filter.show === 'proposed'}
                lead={i === 0}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** 論点 1 つのまとまり：題・結論の要点 1 行・決まりの行（決まりがまだなら結論）。論点なしは見出しだけ */
function SettledEntry({
  group,
  view,
  choose,
  lead,
}: {
  readonly group: KnowledgeGroup;
  readonly view: View;
  /** 候補のまとまりで出す（札「候補」） */
  readonly choose: boolean;
  readonly lead: boolean;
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
              <p>理由</p>
              <AiText view={view} text={c.why} />
            </div>
          ) : null}
        </>
      ) : shown ? (
        <p className="settled-gist">{conclusionGist(shown.text)}</p>
      ) : null}
      {issue?.phase === 'review' && review ? <p className="small warn-text pre">見直し：{review.note}</p> : null}
      {facts.length === 0 && c?.decidedAt ? <p className="small muted num">{formatAt(c.decidedAt)} に確定</p> : null}
      {facts.length === 0 ? null : choose ? (
        <FactsChooser facts={facts} view={view} lead={lead} />
      ) : (
        <ul className="fact-rows" aria-label={`${name}の決まり`}>
          {facts.map((f) => (
            <FactRow key={f.id} fact={f} view={view} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 決まりの 1 行：押すとその場で開く（根拠・置き換えの履歴・ルームで見る）。有効な行の「…」に 直す・取り消す */
function FactRow({ fact, view }: { readonly fact: ViewFact; readonly view: View }) {
  const store = useRontenStore();
  const live = useLive();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'none' | 'edit' | 'retire'>('none');
  const history = open ? factHistory(view, fact) : [];
  const issue = fact.issue;
  return (
    <li className="fact-row" data-state={fact.state} data-open={open ? '' : undefined} aria-label={`決まり ${fact.id}`}>
      <div className="fact-line">
        <button type="button" className="fact-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="pre fact-text">{fact.text}</span>
          <FactMeta fact={fact} />
        </button>
        {live && fact.state === 'active' ? (
          <Menu
            label={`${fact.id} の操作`}
            className="icon-btn"
            button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
            choices={[
              { key: 'edit', label: '直す', onSelect: () => setMode('edit') },
              { key: 'retire', label: '取り消す', onSelect: () => setMode('retire') },
            ]}
          />
        ) : null}
      </div>
      {mode === 'edit' ? <FactEdit fact={fact} view={view} onDone={() => setMode('none')} /> : null}
      {mode === 'retire' ? <FactReasonForm fact={fact.id} op="retire_fact" onDone={() => setMode('none')} /> : null}
      {open ? (
        <div className="fact-open">
          <EvidenceFold evidence={fact.evidence} />
          {history.length > 0 ? (
            <div className="small fact-history">
              <p className="muted">置き換えの履歴（新しい順）</p>
              <ol aria-label={`${fact.id} の置き換えの履歴`}>
                {history.map((h) => (
                  <li key={h.id} data-state={h.state} aria-current={h.id === fact.id ? 'true' : undefined}>
                    <span className="id">{h.id}</span> {h.text}
                    <span className="muted">（{FACT_STATE_LABELS[h.state]}）</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {issue ? (
            <button type="button" className="btn quiet compact" onClick={() => store.getState().openIssue(issue)}>
              ルームで見る
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
