// 相手に出す文（L-…）：人が選んだ質問を、AI が相手に自然に聞く 1 通にしたもの。ルームの吹き出しと、いまのカードで同じ部品。
//   書いてもらっている（requested）→ 案（proposed：この文で OK・直す・別案を頼む）→ OK（approved：コピー → 送り済みにする → 元に戻す）
//   → 送った（sent：「この文への返事を貼る」で、この文への返事を貼る）。
//   別案を頼んだ（rejected）間は、前の文を薄く出す。AI のすることは、AI が動いているときだけ進行形（そうでなければ「AI の番」）。
// 下に点の札（何を確かめる文か。解決した点は ✓、返事待ちの点は ○）。返事は文に対して書き、どの点が解決したかは AI が振り分ける。
import { useState } from 'react';
import type { View, ViewIssue, ViewMessage } from '../../shared/model';
import { isPending } from '../../shared/sending';
import { aiDoing } from '../aiTurn';
import { useAiWorking } from '../context';
import { type LetterMessage, sendNote } from '../timeline';
import { formatDay } from '../when';
import { RedraftForm, redraftAsked, redraftOf, SendFlow } from './Decide';
import { AiNote, CopyButton, ThreadTag, useField, useRun, useWriting } from './parts';

/** 点の札（押すと、その点の質問のカードを開く）。解決した点は ✓、まだの点は ○ */
export function LetterPoints({ m }: { readonly m: LetterMessage }) {
  return (
    <span className="group-tags">
      {m.points.map((p) => (
        <ThreadTag key={p.item} item={p.item} about={p.about} mark={p.answered ? '✓' : '○'} />
      ))}
    </span>
  );
}

/** 文の本文（段落のまま。相手に出す文なので Markdown にしない） */
export function LetterText({ m }: { readonly m: LetterMessage }) {
  if (m.state === 'requested') return null;
  return <p className="bubble-text pre">{m.text}</p>;
}

/** 文の状態ごとの操作。`lead` は、画面の主ボタンをここに置くか（そうでなければ枠のボタン） */
export function LetterActions({
  m,
  issue,
  view,
  lead = true,
}: {
  readonly m: LetterMessage;
  readonly issue: ViewIssue;
  readonly view: View;
  readonly lead?: boolean;
}) {
  const active = useAiWorking(issue.id);
  const { live, busy, run } = useRun();
  const [mode, setMode] = useState<'view' | 'edit' | 'redraft' | 'reply'>('view');
  useWriting(`letter:${m.letter}`, mode !== 'view');
  const items = m.points.map((p) => p.item);
  const name = `${m.party}への文`;
  const main = lead ? 'btn primary' : 'btn second';
  switch (m.state) {
    case 'requested':
      return (
        <p className="state-mark">
          {aiDoing(active, `AI が文を書いています（${m.points.length} 点）`, `${m.points.length} 点で文を書く`)}
        </p>
      );
    case 'rejected':
    case 'proposed': {
      if (mode === 'edit') return <LetterEdit m={m} onDone={() => setMode('view')} />;
      if (mode === 'redraft')
        return (
          <RedraftForm toOp={(note) => redraftOf.letter(issue.id, m.letter, note)} onDone={() => setMode('view')} />
        );
      return (
        <>
          {/* 前の版で別案を頼んだ文（rejected）：AI を待たずに、このまま OK・直す・もう一度頼むができる */}
          {m.state === 'rejected' ? <p className="state-mark">別案を頼みました：{m.reason ?? '（理由なし）'}</p> : null}
          {redraftAsked(view, m.letter) ? (
            <p className="state-mark">別案を頼んでいます（{aiDoing(active, 'AI が作業中', '別案を書く')}）</p>
          ) : null}
          {live ? (
            <div className="actions">
              <button
                type="button"
                className={main}
                disabled={busy}
                aria-busy={busy}
                onClick={() => void run({ op: 'approve_letter', letter: m.letter })}
              >
                {m.state === 'rejected' ? 'この案のまま OK' : 'この文で OK'}
              </button>
              <button type="button" className="btn second" disabled={busy} onClick={() => setMode('edit')}>
                直す
              </button>
              <button type="button" className="btn second" disabled={busy} onClick={() => setMode('redraft')}>
                別案を頼む
              </button>
            </div>
          ) : (
            <p className="state-mark">AI が書いた文（まだ OK していない）</p>
          )}
        </>
      );
    }
    case 'approved': {
      const note = sendNote(issue, items, m.at);
      return (
        <>
          <p className="state-mark">未送</p>
          {note ? <AiNote title="送る前に（AI）" text={note} view={view} /> : null}
          <SendFlow
            text={m.text}
            name={name}
            mark={[{ op: 'mark_letter_sent', letter: m.letter }]}
            unmark={[{ op: 'unmark_letter_sent', letter: m.letter }]}
            tone={lead ? 'primary' : 'second'}
            compact
          />
        </>
      );
    }
    case 'sent': {
      const late = view.todo.some((t) => t.kind === 'nudge' && t.item !== null && items.includes(t.item));
      const waiting = m.points.some((p) => !p.answered && isPending(p.itemStatus));
      return (
        <>
          <p className="state-mark">✓ 送った{m.sentAt ? ` ${formatDay(m.sentAt)}` : ''}</p>
          {late && waiting ? (
            <div className="state-line">
              <span className="small warn-text">返事が遅れています</span>
              <CopyButton
                text={m.text}
                label="もう一度コピー"
                name={`${name}をもう一度コピー`}
                className="btn second compact"
              />
            </div>
          ) : null}
          {live && waiting && mode === 'reply' ? <LetterReply m={m} onDone={() => setMode('view')} /> : null}
          {live && waiting && mode !== 'reply' ? (
            <div className="actions">
              <button type="button" className={`${main} compact`} onClick={() => setMode('reply')}>
                この文への返事を貼る
              </button>
            </div>
          ) : null}
        </>
      );
    }
  }
}

/** 文を直して OK する（`edit_letter`） */
function LetterEdit({ m, onDone }: { readonly m: LetterMessage; readonly onDone: () => void }) {
  const { busy, run } = useRun();
  const text = useField(m.text);
  return (
    <form
      className="sub-form"
      aria-label={`${m.letter} の文を直す`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run({ op: 'edit_letter', letter: m.letter, text: text.value.trim() })) {
          text.reset();
          onDone();
        }
      }}
    >
      <label className="field">
        <span>相手に出す文を直す</span>
        <textarea rows={5} value={text.value} onChange={(e) => text.set(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={busy || !text.value.trim()} aria-busy={busy}>
          直して OK
        </button>
        <button
          type="button"
          className="btn quiet"
          onClick={() => {
            text.reset();
            onDone();
          }}
        >
          閉じる
        </button>
      </div>
    </form>
  );
}

/** 送った文への返事を貼る（`reply_letter`）。どの点の答えかは選ばない（AI が振り分ける） */
function LetterReply({ m, onDone }: { readonly m: LetterMessage; readonly onDone: () => void }) {
  const { busy, run } = useRun();
  const [text, setText] = useState('');
  return (
    <form
      className="sub-form"
      aria-label={`${m.letter} への返事を貼る`}
      onSubmit={async (e) => {
        e.preventDefault();
        const body = text.trim();
        if (body && (await run({ op: 'reply_letter', letter: m.letter, text: body }))) {
          setText('');
          onDone();
        }
      }}
    >
      <label className="field">
        <span>{m.party}からの返事（貼る・書く。どの点の答えかは AI が振り分けます）</span>
        {/* biome-ignore lint/a11y/noAutofocus: 「この文への返事を貼る」を押して開いた欄なので、そのまま貼れる */}
        <textarea rows={4} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={busy || !text.trim()} aria-busy={busy}>
          返事を残す
        </button>
        <button type="button" className="btn quiet" onClick={onDone}>
          閉じる
        </button>
      </div>
    </form>
  );
}

/** 相手に出す文のカード：本文・コピー・OK／直す／別案・送り済みにする・この文への返事を貼る、と文への返事（解決・まだ） */
export function LetterCard({
  m,
  issue,
  view,
  lead,
}: {
  readonly m: LetterMessage;
  readonly issue: ViewIssue;
  readonly view: View;
  readonly lead: boolean;
}) {
  const replies = issue.timeline.filter(
    (x): x is Extract<ViewMessage, { kind: 'letter_reply' }> => x.kind === 'letter_reply' && x.letter === m.letter,
  );
  return (
    <li className="tcard tcard-letter" aria-label={`相手に出す文 ${m.letter}`}>
      <div className="tcard-head">
        <p className="tcard-over">
          {m.party}への文（{m.points.length} 点）
        </p>
        <div className="tcard-side">
          {m.state === 'requested' ? null : (
            <CopyButton text={m.text} label={`${m.letter} の文をコピー`} className="icon-btn tcard-copy" iconOnly />
          )}
        </div>
      </div>
      <LetterText m={m} />
      <LetterPoints m={m} />
      <LetterActions m={m} issue={issue} view={view} lead={lead} />
      {replies.map((r) => (
        <LetterReplyNote key={r.intake} r={r} m={m} issue={issue.id} />
      ))}
    </li>
  );
}

/** 文への返事：原文と、AI が振り分けた「解決」と「まだ」の点 */
export function LetterReplyNote({
  r,
  m,
  issue,
}: {
  readonly r: Extract<ViewMessage, { kind: 'letter_reply' }>;
  readonly m: LetterMessage;
  readonly issue: string;
}) {
  const active = useAiWorking(issue);
  const solved = new Set(r.resolved.map((x) => x.item));
  const rest = m.points.filter((p) => !p.answered && !solved.has(p.item));
  return (
    <section className="tlog-reply" aria-label={`文への返事 ${r.intake}`}>
      <p className="small muted">
        {r.from}・<span className="num">{formatDay(r.at)}</span>
      </p>
      <p className="pre">{r.text}</p>
      {!r.read ? (
        <p className="small muted">{aiDoing(active, 'AI が振り分け中', 'どの点の答えかを振り分ける')}</p>
      ) : (
        <>
          {r.resolved.length > 0 ? (
            <p className="point-line">
              <span className="small muted">解決：</span>
              {r.resolved.map((x) => (
                <ThreadTag key={x.item} item={x.item} about={x.about} mark="✓" />
              ))}
            </p>
          ) : null}
          {rest.length > 0 ? (
            <p className="point-line">
              <span className="small muted">まだ：</span>
              {rest.map((p) => (
                <ThreadTag key={p.item} item={p.item} about={p.about} mark="○" />
              ))}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
