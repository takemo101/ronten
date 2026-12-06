// 決まり（D-0001）の部品：決まりの 1 行（`FactLine`：文と、その下に小さく 区分・合意・外部の番号。ID は画面に出さず title に。
// ルーム・決まったこと・候補で同じ形）・候補のまとまり（ルーム・いま・決まったことの候補で同じ部品）・決まりを書く（文・出どころ・区分・
// 合意・合意した日）・直す（文・区分・合意）・却下／決まりを取り消す（理由）・別の論点へ移す（質問と同じ部品）・短い箇条（結論のカード・質問のスレッド）。
// 候補のまとまりは質問の案を選ぶまとまりと同じ形：チェック（既定はすべて）・「…」に直す・却下・別の論点へ移す・主ボタン 1 つ
// 「選んだ n 件を決まりにする」（承認のあと 5 秒「元に戻す」）。
import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { FactId } from '../../shared/ids';
import { clip } from '../../shared/labels';
import type { View, ViewFact } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { INTERNAL_ONLY } from '../knowledge';
import { outsideParties } from '../parties';
import { Menu, MoveForm, useRun, WriteField, WriteForm } from './parts';

/** 決まりの添え書き（文の下の小さい 1 行）：区分・合意（社内だけ）・外部の番号（REQ-0001 など。人が使う番号なので出す） */
export function FactMeta({ fact }: { readonly fact: ViewFact }) {
  return (
    <span className="fact-meta">
      <span>
        {fact.kind}・{fact.agreedWith === null ? INTERNAL_ONLY : `${fact.agreedWith}と合意`}
      </span>
      {fact.ext ? <span className="id">{fact.ext}</span> : null}
    </span>
  );
}

/** 見直し中の印：食い違いが付いた論点で見直している有効な決まり。押すとその論点のルームへ（見直し中でなければ出さない） */
export function ReviewMark({ fact }: { readonly fact: ViewFact }) {
  const store = useRontenStore();
  const issue = fact.reviewIn;
  const title = useRonten((s) => s.view?.issues.find((i) => i.id === issue)?.title ?? null);
  if (issue === null) return null;
  const where = title ? `「${clip(title, 20)}」` : 'その論点';
  return (
    <button
      type="button"
      className="flag review-mark"
      title={`${where}で見直し中（ルームへ）`}
      aria-label={`見直し中（${where}のルームへ）`}
      onClick={() => store.getState().openIssue(issue)}
    >
      見直し中
    </button>
  );
}

/**
 * 決まりの 1 行：文、その下に添え書き（区分・合意・外部の番号）。ID は title（ホバー）にだけ。
 * `children` は添え書きの下に足すもの（置き換える決まり など）。決まりを 1 行で出す所は、どこもこの部品
 */
export function FactLine({ fact, children }: { readonly fact: ViewFact; readonly children?: ReactNode }) {
  return (
    <span className="fact-body" title={fact.id}>
      <span className="pre fact-text">{fact.text}</span>
      <FactMeta fact={fact} />
      {children}
    </span>
  );
}

/** 置き換える候補の添え書き：「「…」を置き換える」（置き換える決まりの文。ID は title に） */
function SupersedesNote({ fact, view }: { readonly fact: ViewFact; readonly view: View }) {
  if (fact.supersedes.length === 0) return null;
  return (
    <span className="small muted fact-note">
      {fact.supersedes.map((id) => {
        const old = view.facts.find((f) => f.id === id);
        return (
          <span key={id} title={id}>
            {old ? `「${clip(old.text, 30)}」` : id}を置き換える
          </span>
        );
      })}
    </span>
  );
}

/**
 * 決まりの短い箇条（結論のカード・質問のスレッド）：カードの中の見出し（n）と、決まりの 1 行の並び。
 * `view` を渡すと、置き換える決まりも添える（結論の案の行）。`note` は見出しの下の小さな 1 行
 */
export function FactMini({
  facts,
  title,
  view,
  note,
}: {
  readonly facts: readonly ViewFact[];
  readonly title: string;
  readonly view?: View;
  readonly note?: string;
}) {
  if (facts.length === 0) return null;
  return (
    <div className="small fact-mini">
      <p className="tcard-over">
        {title}（{facts.length}）
      </p>
      {note ? <p className="muted">{note}</p> : null}
      <ul aria-label={title}>
        {facts.map((f) => (
          <li key={f.id}>{view ? <FactBody fact={f} view={view} /> : <FactLine fact={f} />}</li>
        ))}
      </ul>
    </div>
  );
}

/** 決まりを直す（`edit_fact`。文・区分・合意。状態は変えない） */
export function FactEdit({
  fact,
  view,
  onDone,
}: {
  readonly fact: ViewFact;
  readonly view: View;
  readonly onDone: () => void;
}) {
  const { busy, run } = useRun();
  const [text, setText] = useState(fact.text);
  const [kind, setKind] = useState(fact.kind);
  const [party, setParty] = useState(fact.agreedWith ?? '');
  const kinds = view.factKinds.includes(fact.kind) ? view.factKinds : [...view.factKinds, fact.kind];
  const outside = outsideParties(view);
  const parties =
    fact.agreedWith === null || outside.includes(fact.agreedWith) ? outside : [...outside, fact.agreedWith];
  const changed = text !== fact.text || kind !== fact.kind || party !== (fact.agreedWith ?? '');
  return (
    <WriteForm
      name={`${fact.id} を直す`}
      submit="直す"
      ready={changed && text.trim() !== ''}
      busy={busy}
      onSubmit={async () => {
        if (await run({ op: 'edit_fact', fact: fact.id, text: text.trim(), kind, agreedWith: party || null })) onDone();
      }}
      onCancel={onDone}
    >
      <WriteField label="決まりの文" value={text} onChange={setText} />
      <div className="state-line">
        <label className="pick">
          <span className="pick-label">区分</span>
          <select aria-label="区分" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="pick">
          <span className="pick-label">合意</span>
          <select aria-label="合意" value={party} onChange={(e) => setParty(e.target.value)}>
            <option value="">{INTERNAL_ONLY}</option>
            {parties.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      </div>
    </WriteForm>
  );
}

/**
 * 決まりを書く（`add_fact`。決まったこと の頭）：人が書いた決まりは、そのまま有効。欄は 決まり・出どころ（どちらも必須）・
 * 区分（既定は先頭）・合意の相手（既定は、社内を除く確認先が 1 つならそれ、ほかは社内だけ）・合意した日（任意）。
 * 書けたら、書いた決まりの ID を返す
 */
export function FactWrite({
  view,
  onDone,
  onCancel,
}: {
  readonly view: View;
  readonly onDone: (id: FactId | undefined) => void;
  readonly onCancel: () => void;
}) {
  const store = useRontenStore();
  const { busy, run } = useRun();
  const outside = outsideParties(view);
  const [text, setText] = useState('');
  const [source, setSource] = useState('');
  const [kind, setKind] = useState(view.factKinds[0] ?? '');
  const [party, setParty] = useState(outside.length === 1 ? (outside[0] ?? '') : '');
  const [agreedAt, setAgreedAt] = useState('');
  return (
    <WriteForm
      name="決まりを書く"
      submit="決まりを書く"
      ready={text.trim() !== '' && source.trim() !== ''}
      blocked="決まりと出どころを書くと押せます"
      busy={busy}
      onSubmit={async () => {
        const before = new Set(store.getState().view?.facts.map((f) => f.id));
        const op = {
          op: 'add_fact',
          text: text.trim(),
          source: source.trim(),
          kind,
          agreedWith: party || null,
          ...(agreedAt ? { agreedAt } : {}),
        } as const;
        if (await run(op)) onDone(store.getState().view?.facts.find((f) => !before.has(f.id))?.id);
      }}
      onCancel={onCancel}
    >
      <WriteField label="決まり" value={text} onChange={setText} placeholder="例：予約できるのは 1 人 10 冊まで" />
      <WriteField
        label="出どころ"
        hint="必須"
        oneLine
        value={source}
        onChange={setSource}
        placeholder="例：12/02 の会議で口頭／メールで合意"
      />
      <div className="fact-write-picks">
        <label className="pick">
          <span className="pick-label">区分</span>
          <select aria-label="区分" value={kind} onChange={(e) => setKind(e.target.value)}>
            {view.factKinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="pick">
          <span className="pick-label">合意の相手</span>
          <select aria-label="合意の相手" value={party} onChange={(e) => setParty(e.target.value)}>
            <option value="">{INTERNAL_ONLY}</option>
            {outside.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="pick">
          <span className="pick-label">合意した日（任意）</span>
          <input type="date" aria-label="合意した日" value={agreedAt} onChange={(e) => setAgreedAt(e.target.value)} />
        </label>
      </div>
    </WriteForm>
  );
}

/** 候補を却下する（`reject_fact`）・有効な決まりを取り消す（`retire_fact`：間違っていた）。理由は任意 */
export function FactReasonForm({
  fact,
  op,
  onDone,
}: {
  readonly fact: FactId;
  readonly op: 'reject_fact' | 'retire_fact';
  readonly onDone: () => void;
}) {
  const { busy, run } = useRun();
  const [reason, setReason] = useState('');
  const submit = op === 'reject_fact' ? '却下する' : '決まりを取り消す';
  return (
    <WriteForm
      name={submit}
      submit={submit}
      ready
      busy={busy}
      onSubmit={async () => {
        const why = reason.trim();
        if (await run({ op, fact, ...(why ? { reason: why } : {}) })) onDone();
      }}
      onCancel={onDone}
    >
      <WriteField
        label={`${op === 'reject_fact' ? '却下の理由' : '取り消す理由'}（任意。AI が読みます）`}
        value={reason}
        onChange={setReason}
      />
    </WriteForm>
  );
}

/** 決まりを別の論点へ移す（`move_fact`。質問を移すのと同じ部品・同じ言葉。論点なしも選べる）。「…」から開く */
export function FactMove({
  fact,
  view,
  onDone,
}: {
  readonly fact: ViewFact;
  readonly view: View;
  readonly onDone: () => void;
}) {
  return (
    <MoveForm
      name={fact.id}
      current={fact.issue}
      view={view}
      toOp={(issue) => ({ op: 'move_fact', facts: [fact.id], issue })}
      onDone={onDone}
      onCancel={onDone}
    />
  );
}

/**
 * 決まりの候補のまとまり：チェックした候補を決まりにする（`approve_facts`。選ばなかった候補は候補のまま残る）。
 * 承認のあと 5 秒「元に戻す」（`undo_facts`）。行の操作（直す・却下・別の論点へ移す）は「…」に。欄を開いている間は、主ボタンを枠にする
 */
export function FactsChooser({
  facts,
  view,
  lead = true,
}: {
  readonly facts: readonly ViewFact[];
  readonly view: View;
  /** 画面の主ボタンをここに置くか（そうでなければ枠のボタン） */
  readonly lead?: boolean;
}) {
  const store = useRontenStore();
  const { live, busy, run } = useRun();
  const [off, setOff] = useState<ReadonlySet<FactId>>(new Set());
  const [open, setOpen] = useState<{ readonly id: FactId; readonly mode: 'edit' | 'reject' | 'move' } | null>(null);
  const chosen = facts.filter((f) => !off.has(f.id)).map((f) => f.id);
  const toggle = (id: FactId) => {
    const next = new Set(off);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOff(next);
  };
  return (
    <fieldset className="drafts facts">
      <legend className="sr-only">決まりにする候補を選ぶ</legend>
      <ol className="draft-points">
        {facts.map((f) =>
          open?.id === f.id ? (
            <li key={f.id} className="draft-point">
              {open.mode === 'edit' ? (
                <FactEdit fact={f} view={view} onDone={() => setOpen(null)} />
              ) : open.mode === 'move' ? (
                <FactMove fact={f} view={view} onDone={() => setOpen(null)} />
              ) : (
                <FactReasonForm fact={f.id} op="reject_fact" onDone={() => setOpen(null)} />
              )}
            </li>
          ) : (
            <li key={f.id} className="draft-point" aria-label={`候補 ${f.id}`}>
              {live ? (
                <label className="draft-check">
                  <input
                    type="checkbox"
                    checked={!off.has(f.id)}
                    onChange={() => toggle(f.id)}
                    aria-label={`${f.id} を決まりにする`}
                  />
                  <FactBody fact={f} view={view} />
                </label>
              ) : (
                <div className="draft-check">
                  <FactBody fact={f} view={view} />
                </div>
              )}
              {live ? (
                <Menu
                  label={`${f.id} の操作`}
                  className="icon-btn"
                  button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
                  choices={[
                    { key: 'edit', label: '直す', onSelect: () => setOpen({ id: f.id, mode: 'edit' }) },
                    { key: 'reject', label: '却下', onSelect: () => setOpen({ id: f.id, mode: 'reject' }) },
                    {
                      key: 'move',
                      label: f.issue === null ? '論点へ移す' : '別の論点へ移す',
                      onSelect: () => setOpen({ id: f.id, mode: 'move' }),
                    },
                  ]}
                />
              ) : null}
            </li>
          ),
        )}
      </ol>
      {live ? (
        <div className="actions">
          <button
            type="button"
            className={lead && open === null ? 'btn primary compact' : 'btn second compact'}
            disabled={busy || chosen.length === 0}
            aria-busy={busy}
            onClick={async () => {
              if (await run({ op: 'approve_facts', facts: chosen })) {
                // どの論点の候補か（論点なしの候補は、最初の決まりの文）
                const first = facts.find((f) => f.id === chosen[0]);
                const about = view.issues.find((i) => i.id === first?.issue)?.title ?? first?.text ?? null;
                store.getState().offerUndo('決まりにしました', [{ op: 'undo_facts', facts: chosen }], about);
              }
            }}
          >
            選んだ {chosen.length} 件を決まりにする
          </button>
          {chosen.length === 0 ? (
            <span className="small warn-text">1 つ以上選んでください</span>
          ) : chosen.length < facts.length ? (
            <span className="small muted">選ばなかった {facts.length - chosen.length} 件は、候補のまま残ります</span>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

/** 候補の行の中身：決まりの 1 行と、置き換える決まり */
function FactBody({ fact, view }: { readonly fact: ViewFact; readonly view: View }) {
  return (
    <FactLine fact={fact}>
      <SupersedesNote fact={fact} view={view} />
    </FactLine>
  );
}
