// 資料の一覧（資料のタブの左）：論点と文字で絞る・隠したものは下に畳む。資料のカードは論点の欄の「資料」の節でも使う。
import { FileText, Search } from 'lucide-react';
import type { LintKind, View, ViewMaterial } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { filterMaterials, fromText, materialIssues } from '../materials';
import { issueOf, titledText } from '../names';
import { formatDay } from '../when';
import { KindMark } from './Attachments';

export function MaterialList({ view, current }: { readonly view: View; readonly current: string | null }) {
  const store = useRontenStore();
  const filter = useRonten((s) => s.materialFilter);
  const { shown, hidden } = filterMaterials(view, filter);
  const issues = materialIssues(view);
  return (
    <aside className="mat-side" aria-label="資料の一覧">
      <div className="mat-side-head">
        <h2 className="side-title">
          資料 <span className="num muted">{view.materials.filter((m) => !m.hidden).length}</span>
        </h2>
      </div>
      <div className="side-filter">
        <label className="search">
          <Search className="ic-s" aria-hidden="true" />
          <span className="sr-only">資料を探す</span>
          <input
            type="search"
            value={filter.query}
            placeholder="探す（題・元・論点）"
            onChange={(e) => store.getState().setMaterialFilter({ query: e.target.value })}
          />
        </label>
        {issues.length > 0 ? (
          <label className="inline-field">
            <span className="sr-only">論点で絞る</span>
            <select
              value={filter.issue ?? '*'}
              onChange={(e) =>
                store.getState().setMaterialFilter({
                  issue: issues.find((id) => id === e.target.value) ?? null,
                })
              }
            >
              <option value="*">すべての論点</option>
              {issues.map((id) => (
                <option key={id} value={id}>
                  {issueOf(view, id)?.title ?? id}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <div className="mat-rows">
        {view.materials.length === 0 ? (
          <p className="small muted empty-row">
            まだ資料はありません。AI が論点の資料・人からもらった資料を Markdown
            にしたり、頼まれて資料をまとめたりすると、ここに並びます。
          </p>
        ) : shown.length === 0 ? (
          <p className="small muted empty-row">合う資料はありません。</p>
        ) : null}
        <ul className="plain-list tight">
          {shown.map((m) => (
            <li key={m.id}>
              <MaterialCard
                view={view}
                material={m}
                current={m.id === current}
                onOpen={() => store.getState().openMaterial(m.id)}
              />
            </li>
          ))}
        </ul>
        {hidden.length > 0 ? (
          <details className="fold mat-hidden">
            <summary>
              隠した資料 <span className="num">{hidden.length}</span>
            </summary>
            <ul className="plain-list tight">
              {hidden.map((m) => (
                <li key={m.id}>
                  <MaterialCard
                    view={view}
                    material={m}
                    current={m.id === current}
                    onOpen={() => store.getState().openMaterial(m.id)}
                  />
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </aside>
  );
}

/** 資料の点検の印（一覧のカードと読む画面）。論点の無い資料は印にしない（きょうの「点検」にだけ出す） */
const LINT_MARKS: Readonly<Partial<Record<LintKind, string>>> = {
  'stale-summary': '古いかも',
  'changed-copy': '元が変わった',
};

/** 点検の印（古いかも・元が変わった）。理由は title に（ID は題・文の頭に読み替える） */
export function LintMarks({ view, material }: { readonly view: View; readonly material: ViewMaterial }) {
  return (
    <>
      {view.lint.flatMap((l) => {
        const label = l.target === material.id ? LINT_MARKS[l.kind] : undefined;
        if (label === undefined) return [];
        return [
          <span
            key={l.kind}
            className="mat-mark"
            data-mark="lint"
            title={l.reasons.map((r) => titledText(view, r)).join('\n')}
          >
            {label}
          </span>,
        ];
      })}
    </>
  );
}

/** 資料のカード（一覧と、論点の欄の「資料」の節）：題・元・関わる論点・種類の印・更新・人が直した印・点検の印 */
export function MaterialCard({
  view,
  material: m,
  current = false,
  onOpen,
  issues = true,
}: {
  readonly view: View;
  readonly material: ViewMaterial;
  readonly current?: boolean;
  readonly onOpen: () => void;
  /** 関わる論点を出すか（論点の欄では出さない） */
  readonly issues?: boolean;
}) {
  const titles = m.issues.flatMap((id) => issueOf(view, id)?.title ?? []);
  return (
    <button
      type="button"
      className="mat-card"
      aria-current={current ? 'true' : undefined}
      data-hidden={m.hidden ? '' : undefined}
      title={m.id}
      onClick={onOpen}
    >
      <span className="mat-card-top">
        <FileText className="ic-s mat-ic" aria-hidden="true" />
        <span className="mat-title">{m.title}</span>
      </span>
      <span className="mat-from small muted">{fromText(m)}</span>
      <span className="mat-meta small">
        <KindMark kind={m.kind} />
        {issues && titles.length > 0 ? <span className="mat-issues">{titles.join('・')}</span> : null}
        {m.edited ? (
          <span className="mat-mark" data-mark="edited" title="人が直したあと、AI はまだ読み直していません">
            人が直した
          </span>
        ) : null}
        {m.missing ? (
          <span className="mat-mark" data-mark="missing" title="本文のファイル（.ronten/materials/）が見つかりません">
            ファイルが無い
          </span>
        ) : null}
        <LintMarks view={view} material={m} />
        <span className="num muted mat-day">{formatDay(m.updated)}</span>
      </span>
    </button>
  );
}
