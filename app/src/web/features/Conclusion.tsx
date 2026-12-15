// 論点の結論のカード（論点の列の頭と、きょうの「あなたの確認」で同じ形）。
//   無し：決定と返事待ちの数・「AI に結論の案を頼む」（ask_ai）／案：AI の文・合意・「結論にする」「直す」「違う」／
//   確定：緑の枠・確定日・合意。確定のあとに決定が変わったら「見直し」と「AI に見直しを頼む」。「…」の「確定を取り消す」（確かめのダイアログ）／
//   「違う」も確かめのダイアログ（理由は任意）／
//   却下：前の案と理由・「AI に結論の案を頼む」。
// 結論の文は Markdown で詳しくなる：きょうのカード（context）は最初の数行で畳み「続きを読む」。論点の欄では全部。
// AI に頼むボタンは、AI に聞ける画面（live）だけ。host では出さない（結論にする・直す・違う・確定を取り消すは人の op なので出す）。
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { isOpenAsk } from '../../shared/conversation';
import type { View, ViewIssue } from '../../shared/model';
import { useAiReach, useCanAct, useRontenStore } from '../context';
import { requiredText } from '../form';
import { conclusionMark } from '../issues';
import { allMessages } from '../names';
import { formatDay } from '../when';
import { AiText, FoldedText } from './AiText';
import { Field, useForm } from './Field';
import { Agreed, Crumb } from './Marks';
import { Menu } from './Menu';

/** AI に頼む文（ask_ai の本文。AI が読む） */
export const ASK_CONCLUSION = 'この論点の結論の案を、有効な決定から書いてください。';
const ASK_REVIEW = 'この論点の決定が、結論を確定したあとに変わりました。結論を見直してください。';

export function ConclusionCard({
  view,
  issue,
  primary = false,
  context = false,
}: {
  readonly view: View;
  readonly issue: ViewIssue;
  /** 「結論にする」を主ボタン（塗り）にする（画面に 1 つだけ） */
  readonly primary?: boolean;
  /** きょうのカード：頭に論点のパンくず */
  readonly context?: boolean;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const ask = useAiReach() === 'ask';
  const [form, setForm] = useState<'edit' | null>(null);
  const c = issue.conclusion;
  const mark = conclusionMark(issue);
  const asked = allMessages(view).some(
    (m) => isOpenAsk(m) && m.thread === null && m.material === null && m.issue === issue.id,
  );
  const askAi = (text: string) =>
    void store.getState().run({ op: 'ask_ai', thread: null, issue: issue.id, material: null, message: null, text });
  const confirm = (text?: string) =>
    store
      .getState()
      .act(
        { op: 'confirm_conclusion', issue: issue.id, ...(text === undefined ? {} : { text }) },
        { text: '結論にしました', about: issue.title, ops: [{ op: 'unconfirm_conclusion', issue: issue.id }] },
      );
  const reject = async () => {
    const sure = await store.getState().ask({
      title: '結論の案を違うとしますか？',
      lines: [`「${issue.title}」の結論の案を、違うとします。AI は理由を読んで、案を出し直せます。`],
      ok: '違うとする',
      reason: '違う理由（AI が読みます。省けます）',
    });
    if (sure.ok) void store.getState().run({ op: 'reject_conclusion', issue: issue.id, reason: sure.reason });
  };
  const unconfirm = async () => {
    const sure = await store.getState().ask({
      title: '結論の確定を取り消しますか？',
      lines: [`「${issue.title}」の結論を、案に戻します。要件定義書からも外れます。`],
      ok: '確定を取り消す',
      danger: true,
    });
    if (sure.ok) void store.getState().run({ op: 'unconfirm_conclusion', issue: issue.id });
  };
  const askButton = (text: string, label: string) =>
    !can || !ask ? null : asked ? (
      <p className="small muted">AI に頼みました（答え待ち）</p>
    ) : (
      <div className="actions">
        <button type="button" className="btn second compact" onClick={() => askAi(text)}>
          {label}
        </button>
      </div>
    );

  return (
    <section className="concl" data-st={mark} aria-label="論点の結論">
      {context ? <Crumb view={view} issue={issue.id} thread={null} /> : null}
      {c === null || c.state === 'rejected' ? (
        <>
          <p className="concl-head">論点の結論</p>
          <p className="muted">
            まだ結論はありません（決定 {issue.counts.active} 件・返事待ち {issue.counts.waiting}）。
          </p>
          {c?.state === 'rejected' ? (
            <details className="fold">
              <summary>違うとした案</summary>
              <AiText view={view} text={c.text} className="dim-text" />
              {c.reason ? <p className="small muted">理由：{c.reason}</p> : null}
            </details>
          ) : null}
          {askButton(ASK_CONCLUSION, 'AI に結論の案を頼む')}
        </>
      ) : (
        <>
          <p className="concl-head">
            {c.state === 'proposed' ? `AI が書いた結論の案（決定 ${c.decisions.length} 件から）` : '論点の結論'}
            {c.state === 'approved' && c.decidedAt ? (
              <span className="muted">{formatDay(c.decidedAt)} 確定</span>
            ) : null}
            {mark === 'review' ? (
              <span className="st" data-st="late">
                見直し
              </span>
            ) : null}
            {c.state === 'approved' && can ? (
              <span className="dec-more">
                <Menu
                  label="結論の操作"
                  className="icon-btn small-icon"
                  button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
                  choices={[
                    {
                      key: 'unconfirm',
                      label: '確定を取り消す（案に戻す）…',
                      onSelect: () => void unconfirm(),
                    },
                  ]}
                />
              </span>
            ) : null}
          </p>
          {context ? (
            <FoldedText view={view} text={c.text} className="concl-text" />
          ) : (
            <AiText view={view} text={c.text} className="concl-text" />
          )}
          <Agreed view={view} people={c.agreed} />
          {mark === 'review' ? (
            <>
              <p className="small warn-text">確定のあとに、この論点の決定が変わりました。</p>
              {askButton(ASK_REVIEW, 'AI に見直しを頼む')}
            </>
          ) : null}
          {c.state === 'proposed' && can && form === null ? (
            <div className="actions">
              <button type="button" className={primary ? 'btn primary' : 'btn second'} onClick={() => void confirm()}>
                結論にする
              </button>
              <button type="button" className="btn quiet" onClick={() => setForm('edit')}>
                直す
              </button>
              <button type="button" className="btn quiet" onClick={() => void reject()}>
                違う
              </button>
            </div>
          ) : null}
          {form === 'edit' ? (
            <ConclusionEdit
              initial={c.text}
              onCancel={() => setForm(null)}
              onSave={async (text) => {
                if (await confirm(text)) setForm(null);
              }}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

const conclusionForm = z.object({ text: requiredText('結論の文') });

function ConclusionEdit({
  initial,
  onCancel,
  onSave,
}: {
  readonly initial: string;
  readonly onCancel: () => void;
  readonly onSave: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState(initial);
  const form = useForm(conclusionForm, { text });
  return (
    <form
      ref={form.ref}
      className="sub-form"
      aria-label="結論を直す"
      noValidate
      onSubmit={form.onSubmit((v) => void onSave(v.text))}
    >
      <Field label="結論の文" hint="Markdown で書けます" error={form.errors.text}>
        {(c) => <textarea {...c} value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <div className="actions">
        <button type="submit" className="btn second">
          直して結論にする
        </button>
        <button type="button" className="btn quiet" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}
