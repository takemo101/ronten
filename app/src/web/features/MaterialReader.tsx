// 資料の読む画面：頭に題・元・論点（押すとその論点へ）・更新とだれが書いたか・種類の注記。本文の前に「もとにしたもの」と
// 「添付されたメッセージ」。本文と目次は MaterialBody.tsx。直すときはエディタ（MaterialEditor.tsx）に替わる。
// 「…」：題・論点を直す（MaterialDialog.tsx）・削除（元に戻せる。戻すのは一覧の下端の「削除したもの」からも）。
// 論点の欄の「資料」から開いたときは、頭に「← 論点」。
import { ArrowLeft, Bot, MoreHorizontal } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { View, ViewMaterial } from '../../shared/model';
import type { TextReply } from '../api';
import { useAiReach, useCanAct, useRonten, useRontenStore } from '../context';
import { KIND_NOTES } from '../materials';
import { decisionOf, issueOf, materialOf } from '../names';
import { formatDay } from '../when';
import { KindMark, MessageLink } from './Attachments';
import { DocTitleContext } from './Embeds';
import { useLinkChoice } from './LinkCopy';
import { MaterialBody } from './MaterialBody';
import { MaterialDialog } from './MaterialDialog';
import { MaterialEditor } from './MaterialEditor';
import { LintMarks } from './MaterialList';
import { Menu } from './Menu';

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

export function MaterialReader({
  view,
  material: m,
  editing,
  setEditing,
}: {
  readonly view: View;
  readonly material: ViewMaterial;
  readonly editing: boolean;
  readonly setEditing: (on: boolean) => void;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const ask = useAiReach() === 'ask';
  const from = useRonten((s) => s.materialFrom);
  const reply = useMaterialText(m);
  const back = from === null ? null : issueOf(view, from);
  const text = reply?.ok ? reply.text : null;
  const outline = `mat-${m.id}`;
  const [meta, setMeta] = useState(false);
  const link = useLinkChoice(m);
  const saveText = useCallback(
    (body: string) => store.getState().run({ op: 'edit_material', material: m.id, text: body }),
    [store, m.id],
  );
  const remove = async () => {
    const sure = await store.getState().ask({
      title: '資料を削除しますか？',
      lines: [`「${m.title}」を削除します。`, '「削除したもの」から戻せます。'],
      ok: '削除する',
      danger: true,
    });
    if (!sure.ok) return;
    void store.getState().act(
      { op: 'delete_material', material: m.id, reason: null },
      {
        text: '資料を削除しました',
        about: m.title,
        ops: [{ op: 'restore_material', material: m.id }],
      },
    );
  };
  if (editing && reply?.ok) {
    return (
      <MaterialEditor
        onSave={saveText}
        title={m.title}
        initial={reply.text}
        outline={outline}
        onDone={() => setEditing(false)}
      />
    );
  }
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
          {ask ? (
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
          {can ? (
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
                ...link,
                { key: 'meta', label: '題・論点を直す', onSelect: () => setMeta(true) },
                { key: 'delete', label: '削除', onSelect: remove },
              ]}
            />
          ) : null}
          {meta ? (
            <MaterialDialog
              view={view}
              name="題・論点を直す"
              submit="直す"
              initial={{ title: m.title, issues: m.issues }}
              onSubmit={async ({ title, issues }) => {
                const done = await store
                  .getState()
                  .run({ op: 'update_material', material: m.id, title, issues: [...issues] });
                if (done) setMeta(false);
              }}
              onClose={() => setMeta(false)}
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
              <span className="num">{formatDay(m.updated)}</span>・
              {m.by === 'ai' ? 'AI が書いた' : m.kind === 'written' ? '人が書いた' : 'あなたが直した'}
              {m.edited ? (
                <span className="mat-mark" data-mark="edited">
                  AI はまだ読み直していません
                </span>
              ) : null}
              <LintMarks view={view} material={m} />
            </dd>
          </div>
        </dl>
        <p className="mat-note small muted">
          <KindMark kind={m.kind} />
          {KIND_NOTES[m.kind]}決定の根拠にはしません（根拠は発言と元の資料）。
        </p>
        {m.missing ? <p className="small warn-text">本文のファイル（.ronten/materials/）が見つかりません。</p> : null}
      </header>
      <div className="mat-body">
        <MaterialLinks view={view} material={m} />
        {reply === null ? (
          <p className="muted">読み込んでいます…</p>
        ) : !reply.ok ? (
          <p className="warn-text" role="alert">
            本文を読めません：{reply.error}
          </p>
        ) : (
          <DocTitleContext value={m.title}>
            <MaterialBody text={reply.text} outline={outline} />
          </DocTitleContext>
        )}
      </div>
    </>
  );
}

/**
 * 本文の前の 2 つの畳んだ節：「もとにしたもの」（発言は 論点 › スレッドと発言の頭・決定は文と R 番号・資料は題。押すとそこへ。
 * ホストでは、写しに入れなかった AI との会話を「AI との会話 n 件（ホストには出さない）」の 1 行で）と
 * 「添付されたメッセージ」（押すとスレッドのその発言へ・外す）。どちらも無ければ出さない
 */
function MaterialLinks({ view, material: m }: { readonly view: View; readonly material: ViewMaterial }) {
  const store = useRontenStore();
  const can = useCanAct();
  const { messages, decisions, materials } = m.basis;
  const basis = messages.length + decisions.length + materials.length + m.conversationBasis;
  if (basis === 0 && m.attached.length === 0) return null;
  return (
    <div className="mat-links">
      {basis > 0 ? (
        <details className="fold mat-basis">
          <summary>
            もとにしたもの <span className="num">{basis}</span>
          </summary>
          <ul className="plain-list tight" aria-label="もとにしたもの">
            {messages.map((id) => (
              <li key={id}>
                <MessageLink view={view} id={id} />
              </li>
            ))}
            {decisions.map((id) => {
              const d = decisionOf(view, id);
              return (
                <li key={id}>
                  {d ? (
                    <button
                      type="button"
                      className="ref-row"
                      title={d.id}
                      onClick={() => store.getState().openIssue(d.issue)}
                    >
                      <span className="ref-crumb small muted">
                        決定{d.label ? <span className="num">（{d.label}）</span> : null}・
                        {issueOf(view, d.issue)?.title ?? ''}
                      </span>
                      <span className="ref-text">{d.text}</span>
                    </button>
                  ) : (
                    <span className="ref-row small muted">見つからない決定</span>
                  )}
                </li>
              );
            })}
            {materials.map((id) => {
              const a = materialOf(view, id);
              return (
                <li key={id}>
                  {a ? (
                    <button
                      type="button"
                      className="ref-row"
                      title={a.id}
                      onClick={() => store.getState().openMaterial(a.id)}
                    >
                      <span className="ref-crumb small muted">資料</span>
                      <span className="ref-text">
                        {a.title} <KindMark kind={a.kind} />
                      </span>
                    </button>
                  ) : (
                    <span className="ref-row small muted">見つからない資料</span>
                  )}
                </li>
              );
            })}
            {m.conversationBasis > 0 ? (
              <li>
                <span className="ref-row">
                  <span className="ref-crumb small muted">AI との会話</span>
                  <span className="ref-text muted">
                    {m.conversationBasis} 件（ホストには出さない。手元の画面で見られます）
                  </span>
                </span>
              </li>
            ) : null}
          </ul>
        </details>
      ) : null}
      {m.attached.length > 0 ? (
        <details className="fold mat-attached" open>
          <summary>
            添付されたメッセージ <span className="num">{m.attached.length}</span>
          </summary>
          <ul className="plain-list tight" aria-label="添付されたメッセージ">
            {m.attached.map((id) => (
              <li key={id} className="ref-item">
                <MessageLink view={view} id={id} />
                {can ? (
                  <button
                    type="button"
                    className="btn quiet compact"
                    aria-label="このメッセージから外す"
                    onClick={() =>
                      void store.getState().act(
                        { op: 'detach_material', material: m.id, message: id },
                        {
                          text: '添付を外しました',
                          about: m.title,
                          ops: [{ op: 'attach_material', material: m.id, message: id }],
                        },
                      )
                    }
                  >
                    外す
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
