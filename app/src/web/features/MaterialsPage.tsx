// 資料のタブ：論点・人からもらった資料を AI が Markdown にした写し（考えの材料・参考。決定の根拠にはしない）を、一覧で選んで読む。
//   一覧：題・元（パス／説明）・関わる論点・更新・人が直した印。論点と文字で絞る。隠したものは下に畳む。
//   読む画面：頭に題・元・論点（押すとその論点へ）・更新とだれが書いたか。見出しが多ければ目次。本文は Markdown（図・表・数式も）。
//   直す：Markdown の入力とプレビューを切り替え、保存で edit_material（AI は次に読み直す）。隠す・戻す（hide_material・unhide_material）。
//   論点の欄の「資料」から開いたときは、頭に「← 論点」。
// 広い幅では「一覧｜読む画面」の 2 列、狭い幅（〜760px）では 1 つずつ（← で一覧へ）。AI に聞く欄は、ほかの画面と同じシート（対象に「この資料」）。
// 主ボタン（塗り）は直しているときの「保存」だけ。
import { ArrowLeft, Bot, FileText, MoreHorizontal, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { IssueId } from '../../shared/ids';
import type { View, ViewMaterial } from '../../shared/model';
import type { TextReply } from '../api';
import { useCanAct, useLive, useRonten, useRontenStore } from '../context';
import { headingsOf, lexRich } from '../markdown/lex';
import { filterMaterials, fromText, materialIssues } from '../materials';
import { issueOf, materialOf } from '../names';
import { formatDay } from '../when';
import { Menu } from './parts';
import { headingAnchor, RichText } from './RichText';

/** 目次を出す見出しの数（これより少なければ出さない） */
const TOC_MIN = 3;

export function MaterialsPage({ view }: { readonly view: View }) {
  const opened = useRonten((s) => s.material);
  const material = materialOf(view, opened);
  return (
    <div className="mats" data-pane={material ? 'read' : 'list'}>
      <MaterialList view={view} current={material?.id ?? null} />
      <section className="mat-read" aria-label="資料を読む">
        {material ? (
          <MaterialReader key={material.id} view={view} material={material} />
        ) : (
          <p className="guide">一覧から資料を選んでください。</p>
        )}
      </section>
    </div>
  );
}

function MaterialList({ view, current }: { readonly view: View; readonly current: string | null }) {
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
            まだ資料はありません。AI が論点の資料・人からもらった資料を Markdown にすると、ここに並びます。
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

/** 資料のカード（一覧と、論点の欄の「資料」の節）：題・元・関わる論点・更新・人が直した印 */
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
        <span className="num muted mat-day">{formatDay(m.updated)}</span>
      </span>
    </button>
  );
}

/** 本文を読む（資料が直されたら読み直す。読み直している間は前の本文を出したまま） */
function useMaterialText(m: ViewMaterial): TextReply | null {
  const store = useRontenStore();
  const [reply, setReply] = useState<TextReply | null>(null);
  const version = `${m.updated}|${m.hash}|${m.lines}|${m.edited}|${m.missing}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 資料と、その版（更新・ハッシュ・行の数・直した印）が変わったときだけ読み直す
  useEffect(() => {
    let live = true;
    void store
      .getState()
      .loadMaterial(m.id)
      .then((r) => {
        if (live) setReply(r);
      });
    return () => {
      live = false;
    };
  }, [m.id, version]);
  return reply;
}

function MaterialReader({ view, material: m }: { readonly view: View; readonly material: ViewMaterial }) {
  const store = useRontenStore();
  const can = useCanAct();
  const live = useLive();
  const from = useRonten((s) => s.materialFrom);
  const reply = useMaterialText(m);
  const [editing, setEditing] = useState(false);
  const back = from === null ? null : issueOf(view, from);
  const text = reply?.ok ? reply.text : null;
  const outline = `mat-${m.id}`;
  const hide = () =>
    void store.getState().act(
      { op: 'hide_material', material: m.id },
      {
        text: '資料を隠しました',
        about: m.title,
        ops: [{ op: 'unhide_material', material: m.id }],
      },
    );
  return (
    <>
      <header className="mat-head">
        <div className="mat-head-row">
          {back ? (
            <button
              type="button"
              className="btn quiet compact board-back"
              title={`論点「${back.title}」へ戻る`}
              onClick={() => store.getState().openIssue(back.id)}
            >
              <ArrowLeft className="ic-s" aria-hidden="true" />
              論点
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn back"
              aria-label="一覧へ戻る"
              title="一覧へ戻る"
              onClick={() => store.getState().closeMaterial()}
            >
              <ArrowLeft className="ic" aria-hidden="true" />
            </button>
          )}
          <h2 className="mat-head-title">{m.title}</h2>
          {live ? (
            <button
              type="button"
              className="btn quiet compact"
              aria-label="この資料について AI に聞く"
              title="この資料について AI に聞く"
              onClick={() => store.getState().openAi('material')}
            >
              <Bot className="ic-s" aria-hidden="true" />
              AI に聞く
            </button>
          ) : null}
          {can && !editing ? (
            <button
              type="button"
              className="btn second compact"
              disabled={text === null}
              onClick={() => setEditing(true)}
            >
              直す
            </button>
          ) : null}
          {can ? (
            <Menu
              label="資料の操作"
              className="icon-btn small-icon"
              button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
              choices={[
                m.hidden
                  ? {
                      key: 'unhide',
                      label: '隠すのをやめる',
                      onSelect: () => void store.getState().run({ op: 'unhide_material', material: m.id }),
                    }
                  : { key: 'hide', label: '隠す', onSelect: hide },
              ]}
            />
          ) : null}
        </div>
        <dl className="mat-facts small">
          <div>
            <dt>元</dt>
            <dd>
              {m.from.path ? <code className="mat-path">{m.from.path}</code> : null}
              {m.from.path && m.from.note ? '・' : null}
              {m.from.note}
            </dd>
          </div>
          {m.issues.length > 0 ? (
            <div>
              <dt>論点</dt>
              <dd className="mat-issue-links">
                {m.issues.map((id) => {
                  const issue = issueOf(view, id);
                  return issue ? (
                    <button
                      key={id}
                      type="button"
                      className="jump"
                      title={id}
                      onClick={() => store.getState().openIssue(issue.id)}
                    >
                      {issue.title}
                    </button>
                  ) : null;
                })}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>更新</dt>
            <dd>
              <span className="num">{formatDay(m.updated)}</span>・{m.by === 'ai' ? 'AI が書いた' : 'あなたが直した'}
              {m.edited ? (
                <span className="mat-mark" data-mark="edited">
                  AI はまだ読み直していません
                </span>
              ) : null}
            </dd>
          </div>
        </dl>
        <p className="mat-note small muted">
          AI が元の資料を写したものです。決定の根拠にはしません（根拠は発言と元の資料）。
        </p>
        {m.hidden ? (
          <p className="mat-hidden-note small">
            隠した資料です{m.reason ? `（AI が取り下げた理由：${m.reason}）` : ''}。
          </p>
        ) : null}
        {m.missing ? <p className="small warn-text">本文のファイル（.ronten/materials/）が見つかりません。</p> : null}
      </header>
      <div className="mat-body">
        {reply === null ? (
          <p className="muted">読み込んでいます…</p>
        ) : !reply.ok ? (
          <p className="warn-text" role="alert">
            本文を読めません：{reply.error}
          </p>
        ) : editing ? (
          <MaterialEditor id={m.id} initial={reply.text} outline={outline} onDone={() => setEditing(false)} />
        ) : (
          <MaterialBody text={reply.text} outline={outline} />
        )}
      </div>
    </>
  );
}

/** 本文と、見出しが多いときの目次（押すとその見出しへ） */
function MaterialBody({ text, outline }: { readonly text: string; readonly outline: string }) {
  const headings = useMemo(() => headingsOf(lexRich(text)).filter((h) => h.depth <= 3), [text]);
  return (
    <>
      {headings.length >= TOC_MIN ? (
        <details className="fold mat-toc">
          <summary>
            目次 <span className="num">{headings.length}</span>
          </summary>
          <ol className="toc-list">
            {headings.map((h) => (
              <li key={h.index} data-depth={h.depth}>
                <button
                  type="button"
                  className="toc-link"
                  onClick={() =>
                    document
                      .getElementById(headingAnchor(outline, h.index))
                      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                  }
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <RichText text={text} outline={outline} className="mat-text" />
    </>
  );
}

/** 直す：Markdown の入力とプレビューを切り替える。保存で edit_material（本文の全体） */
function MaterialEditor({
  id,
  initial,
  outline,
  onDone,
}: {
  readonly id: ViewMaterial['id'];
  readonly initial: string;
  readonly outline: string;
  readonly onDone: () => void;
}) {
  const store = useRontenStore();
  const pending = useRonten((s) => s.pending > 0);
  const [text, setText] = useState(initial);
  const [preview, setPreview] = useState(false);
  const empty = text.trim() === '';
  return (
    <form
      className="sub-form mat-edit"
      aria-label="資料を直す"
      onSubmit={(e) => {
        e.preventDefault();
        if (empty || pending) return;
        void store
          .getState()
          .run({ op: 'edit_material', material: id, text })
          .then((ok) => {
            if (ok) onDone();
          });
      }}
    >
      <fieldset className="seg" aria-label="書く・プレビュー">
        <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
          書く
        </button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
          プレビュー
        </button>
      </fieldset>
      {preview ? (
        <div className="mat-preview">
          <RichText text={text} outline={`${outline}-preview`} className="mat-text" />
        </div>
      ) : (
        <label className="field">
          <span className="field-head">
            本文<span className="field-hint">Markdown で書けます。保存すると AI が読み直します</span>
          </span>
          <textarea className="mat-input" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      )}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={empty || pending || text === initial}>
          保存
        </button>
        <button type="button" className="btn quiet" onClick={onDone}>
          やめる
        </button>
      </div>
    </form>
  );
}

/** 論点の欄の「資料」の節：その論点に関わる資料（隠したものは除く）。押すと資料のタブの読む画面（頭に「← 論点」） */
export function IssueMaterials({ view, issue }: { readonly view: View; readonly issue: IssueId }) {
  const store = useRontenStore();
  const list = view.materials.filter((m) => !m.hidden && m.issues.includes(issue));
  if (list.length === 0) return null;
  return (
    <section className="part" aria-label="資料">
      <p className="part-h">
        資料 <span className="num muted">{list.length}</span>
        <span className="small muted">AI が Markdown にした写し</span>
      </p>
      <ul className="plain-list tight">
        {list.map((m) => (
          <li key={m.id}>
            <MaterialCard
              view={view}
              material={m}
              issues={false}
              onOpen={() => store.getState().openMaterial(m.id, issue)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
