// 決定のカード（きょうの「あなたの確認」とスレッドの発言の下で同じ形）。
//   案（AI が読み取った）：文・区分・合意・「決定にする」「直す」（文・区分・合意を直して決定にする）「決定ではない」（理由は任意）。
//   確定：緑の枠と要件の番号・確定日。「…」の「確定を取り消す」。置き換え済み・却下・取り消し・取り下げは薄く、理由を添える。
// きょうでは、頭に論点 › スレッドのパンくずと、根拠の発言（発言者の名前・所属・役割と本文。引用に印）を出す。
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { PersonId } from '../../shared/ids';
import { DECISION_KINDS, type DecisionKind, type View, type ViewDecision } from '../../shared/model';
import { useCanAct, useRontenStore } from '../context';
import { allMessages, personDetail } from '../names';
import { formatDay } from '../when';
import { Agreed, Crumb, Quoted, Who } from './Marks';
import { Menu } from './Menu';

const STATE_HEADS: Readonly<Record<ViewDecision['state'], string>> = {
  proposed: 'AI が読み取った決定の案',
  active: '決定',
  superseded: '置き換えた決定',
  rejected: '決定ではないとした案',
  retired: '取り消した決定',
  withdrawn: 'AI が取り下げた案',
};

export function DecisionCard({
  view,
  decision: d,
  primary = false,
  context = false,
}: {
  readonly view: View;
  readonly decision: ViewDecision;
  /** 「決定にする」を主ボタン（塗り）にする（画面に 1 つだけ） */
  readonly primary?: boolean;
  /** きょうのカード：パンくずと根拠の発言を出す */
  readonly context?: boolean;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const [form, setForm] = useState<'edit' | 'reject' | 'retire' | null>(null);
  const source = d.message === null ? null : (allMessages(view).find((m) => m.id === d.message) ?? null);
  const confirm = (edits: { text?: string; kind?: DecisionKind; agreed?: PersonId[] } = {}) =>
    store
      .getState()
      .act(
        { op: 'confirm_decision', decision: d.id, ...edits },
        { text: '決定にしました', about: edits.text ?? d.text, ops: [{ op: 'unconfirm_decision', decision: d.id }] },
      );
  const dim = d.state !== 'proposed' && d.state !== 'active';
  return (
    <article className="dec" data-st={d.state} aria-label={STATE_HEADS[d.state]} title={d.id}>
      {context ? <Crumb view={view} issue={d.issue} thread={d.thread} /> : null}
      <div className="dec-head">
        <span>{STATE_HEADS[d.state]}</span>
        {d.label ? <span className="dec-label num">{d.label}</span> : null}
        <span className="dec-kind">{d.kind}</span>
        {d.state === 'active' && d.decidedAt ? <span className="muted">{formatDay(d.decidedAt)} 確定</span> : null}
        {d.state === 'active' && can ? (
          <span className="dec-more">
            <Menu
              label="決定の操作"
              className="icon-btn small-icon"
              button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
              choices={[{ key: 'retire', label: '確定を取り消す', onSelect: () => setForm('retire') }]}
            />
          </span>
        ) : null}
      </div>
      <p className="dec-text" data-dim={dim ? '' : undefined}>
        {d.text}
      </p>
      {context && source ? (
        <blockquote className="quote">
          <Who view={view} by={source.by} name={source.name} detail />
          <span className="quote-text pre">
            <Quoted text={source.text} quote={d.quote} />
          </span>
        </blockquote>
      ) : null}
      {d.reason ? <p className="small muted">理由：{d.reason}</p> : null}
      <Agreed view={view} people={d.agreed} />
      {d.state === 'proposed' && can && form === null ? (
        <div className="actions">
          <button type="button" className={primary ? 'btn primary' : 'btn second'} onClick={() => void confirm()}>
            決定にする
          </button>
          <button type="button" className="btn quiet" onClick={() => setForm('edit')}>
            直す
          </button>
          <button type="button" className="btn quiet" onClick={() => setForm('reject')}>
            決定ではない
          </button>
        </div>
      ) : null}
      {form === 'edit' ? (
        <DecisionEdit
          view={view}
          decision={d}
          onCancel={() => setForm(null)}
          onSave={async (edits) => {
            if (await confirm(edits)) setForm(null);
          }}
        />
      ) : null}
      {form === 'reject' || form === 'retire' ? (
        <ReasonForm
          label={form === 'reject' ? '決定ではない理由（AI が読みます。省けます）' : '取り消す理由（省けます）'}
          submit={form === 'reject' ? '決定ではないとする' : '確定を取り消す'}
          onCancel={() => setForm(null)}
          onSubmit={async (reason) => {
            const op =
              form === 'reject'
                ? ({ op: 'reject_decision', decision: d.id, reason } as const)
                : ({ op: 'retire_decision', decision: d.id, reason } as const);
            if (await store.getState().run(op)) setForm(null);
          }}
        />
      ) : null}
    </article>
  );
}

/** 直して決定にする：文・区分・合意した人 */
function DecisionEdit({
  view,
  decision,
  onCancel,
  onSave,
}: {
  readonly view: View;
  readonly decision: ViewDecision;
  readonly onCancel: () => void;
  readonly onSave: (edits: { text: string; kind: DecisionKind; agreed: PersonId[] }) => Promise<void>;
}) {
  const [text, setText] = useState(decision.text);
  const [kind, setKind] = useState<DecisionKind>(decision.kind);
  const [agreed, setAgreed] = useState<readonly PersonId[]>(decision.agreed);
  const ok = text.trim() !== '' && agreed.length > 0;
  return (
    <form
      className="sub-form"
      aria-label="決定を直す"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) void onSave({ text: text.trim(), kind, agreed: [...agreed] });
      }}
    >
      <label className="field">
        <span>決定の文</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="field">
        <span>区分</span>
        <select value={kind} onChange={(e) => setKind(DECISION_KINDS.find((k) => k === e.target.value) ?? kind)}>
          {DECISION_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="field">
        <legend>合意した人</legend>
        <div className="checks">
          {view.people.map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={agreed.includes(p.id)}
                onChange={(e) => setAgreed(e.target.checked ? [...agreed, p.id] : agreed.filter((x) => x !== p.id))}
              />
              {p.name}
              {personDetail(p) === '' ? null : <span className="muted small">（{personDetail(p)}）</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="actions">
        <button type="submit" className="btn second" disabled={!ok}>
          直して決定にする
        </button>
        <button type="button" className="btn quiet" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}

/** 理由（任意）を書いて送る小さな欄（決定ではない・取り消す・結論が違う） */
export function ReasonForm({
  label,
  submit,
  onCancel,
  onSubmit,
}: {
  readonly label: string;
  readonly submit: string;
  readonly onCancel: () => void;
  readonly onSubmit: (reason: string | null) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="sub-form"
      aria-label={submit}
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(reason.trim() === '' ? null : reason.trim());
      }}
    >
      <label className="field">
        <span>{label}</span>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn second">
          {submit}
        </button>
        <button type="button" className="btn quiet" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}
