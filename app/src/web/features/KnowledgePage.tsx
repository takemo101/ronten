// 決まったこと（ナレッジ）：確定・見直しの結論を、結論の文が主役の一覧で（文字・タグで探す）。
// 頭の「一覧｜図」で、論点とタグのつながりの図（KnowledgeMap）に切り替える（選んだ方をブラウザに覚える）。
// 付いているタグの条件は、論点の一覧と同じ「条件：… ×」「条件を外す」で外す。結論は Markdown で描く。
import { Search } from 'lucide-react';
import type { View, ViewIssue } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { knowledgeIssues, NO_KNOWLEDGE_FILTER } from '../knowledge';
import type { KnowledgeView } from '../layout';
import { sameTag, tagGroups } from '../tags';
import { formatAt } from '../when';
import { KnowledgeMap } from './KnowledgeMap';
import { AiText, Conditions } from './parts';

const VIEWS: readonly { readonly value: KnowledgeView; readonly label: string }[] = [
  { value: 'list', label: '一覧' },
  { value: 'map', label: '図' },
];

export function KnowledgePage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const filter = useRonten((s) => s.knowledge);
  const mode = useRonten((s) => s.knowledgeView);
  const shown = knowledgeIssues(view, filter);
  const { setKnowledge } = store.getState();
  // タグは、確定した結論を持つ論点のものだけ（件数つき。押しても行き止まりにならない）
  const tags = view.tags.flatMap((t) => {
    const n = knowledgeIssues(view, { text: '', tags: [t.name] }).length;
    return n > 0 ? [{ ...t, issues: n }] : [];
  });

  return (
    <div className="page knowledge" data-view={mode}>
      <header className="page-head knowledge-head">
        <div>
          <h2 className="page-title">決まったこと</h2>
          <p className="muted">
            {mode === 'map'
              ? '論点とタグのつながり。点を押すと中身が出ます（タグの札は、その札の論点の一覧へ）。'
              : '確定した結論。押すと、その論点を開きます。'}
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
          <Conditions
            conds={filter.tags.map((t) => ({
              key: `tag:${t}`,
              label: t,
              off: () => store.getState().toggleKnowledgeTag(t),
            }))}
            onClear={() => setKnowledge({ tags: [] })}
          />

          {shown.length === 0 ? (
            knowledgeIssues(view, NO_KNOWLEDGE_FILTER).length === 0 ? (
              <p className="muted">まだ決まったことはありません。ルームで結論を確定すると、ここに出ます。</p>
            ) : (
              <div className="empty-line">
                <p className="muted">合う結論がありません。</p>
                <button type="button" className="btn quiet compact" onClick={() => setKnowledge(NO_KNOWLEDGE_FILTER)}>
                  条件を外す
                </button>
              </div>
            )
          ) : null}
          <ul className="settled-list" aria-label="決まったことの一覧">
            {shown.map((issue) => (
              <SettledEntry key={issue.id} issue={issue} view={view} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function SettledEntry({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const store = useRontenStore();
  const c = issue.conclusion;
  const review = issue.autoFlags.find((f) => f.type === 'review');
  return (
    <li className="settled" data-phase={issue.phase}>
      <button type="button" className="jump settled-title" onClick={() => store.getState().openIssue(issue.id)}>
        <span>{issue.title}</span>
        <span className="id">{issue.id}</span>
      </button>
      {c ? <AiText view={view} text={c.text} className="settled-text" /> : null}
      {c?.why ? (
        <div className="small muted conclusion-why">
          <p>理由</p>
          <AiText view={view} text={c.why} />
        </div>
      ) : null}
      {issue.phase === 'review' && review ? <p className="small warn-text pre">見直し：{review.note}</p> : null}
      {c?.decidedAt ? <p className="small muted num">{formatAt(c.decidedAt)} に確定</p> : null}
    </li>
  );
}
