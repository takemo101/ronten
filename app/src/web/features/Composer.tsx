// ルームの下の入力欄。閉じた形は 1 行（「…」のメニューと「相手の返事を書く・貼る…」。書きかけがあれば、その頭）。押すと開く：
//   上の行（何を書くか：相手の返事・追加で聞く の 2 つ ＋「…」に AI に聞く・メモ／宛先：返事先・追加先・確認先）、書く欄（2〜12 行）、
//   下の行（ヒントと、書き方ごとの送信ボタン：返事を残す・質問をためる・AI に聞く・メモする）。600px 以下は下からのシート。
// 返事先は、返事待ちの点がある送った文と、返事待ちの単独の質問（返事済みは出さない）。候補が 2 つ以上なら自動で選ばない：
// 「どれへの返事？」を選ぶまで送れない（質問の札で絞っているときは、その質問を入れたものを選んでおく）。候補が 1 つならそれ。
// 吹き出しの「返事を書く」から開いたときは、その先に決めて開く（変えるのは小さなボタン）。
// 書きかけは論点ごとに覚える（別の論点へ移っても、開き直しても戻る。送ったら消す）。Enter は改行、Cmd/Ctrl+Enter で送る。
import { MoreHorizontal, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { HumanOp, View, ViewIssue } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { itemLabel, outsideParties, partyChoices, replyChoices } from '../derive';
import { Menu, useRun } from './parts';

type Mode = 'reply' | 'followup' | 'ask' | 'note';

const MAIN_MODES: readonly { readonly mode: Mode; readonly label: string }[] = [
  { mode: 'reply', label: '相手の返事' },
  { mode: 'followup', label: '追加で聞く' },
];

const MORE_MODES: readonly { readonly mode: Mode; readonly label: string }[] = [
  { mode: 'ask', label: 'AI に聞く' },
  { mode: 'note', label: 'メモ' },
];

const SUBMIT: Readonly<Record<Mode, string>> = {
  reply: '返事を残す',
  followup: '質問をためる',
  ask: 'AI に聞く',
  note: 'メモする',
};

export function Composer({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const store = useRontenStore();
  const { busy, run } = useRun();
  const thread = useRonten((s) => s.thread);
  const replyTo = useRonten((s) => s.replyTo);
  const [mode, setMode] = useState<Mode>('reply');
  const [open, setOpen] = useState(false);
  const [text, setTextState] = useState(() => store.getState().draftOf(issue.id));
  const [picked, setPicked] = useState('');
  // 吹き出しから決めた返事先（選び直すまで、選ぶ欄を出さない）
  const [fixed, setFixed] = useState(false);
  const [about, setAbout] = useState('');
  const outside = outsideParties(view);
  const [party, setParty] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const setText = (next: string) => {
    setTextState(next);
    store.getState().setDraft(issue.id, next);
  };

  const targets = replyChoices(issue, view.internalParty);
  // 返す先：選んだもの → 候補が 1 つならそれ → 絞っている質問を入れたもの（ほかは自動で選ばない）
  const target =
    targets.find((t) => t.id === picked) ??
    (targets.length === 1 ? targets[0] : thread ? targets.find((t) => t.items.some((id) => id === thread)) : undefined);
  const pinned = fixed && target !== undefined && target.id === picked;

  // 吹き出しの「返事を書く」：この論点のものなら、その先に決めて開く
  useEffect(() => {
    if (!replyTo || replyTo.issue !== issue.id) return;
    setMode('reply');
    setPicked(replyTo.id);
    setFixed(true);
    setOpen(true);
    store.getState().setReplyTo(null);
  }, [replyTo, issue.id, store]);
  // だれに聞く：選んだもの → 社内を除いた確認先が 1 つならそれ → あとで決める
  const to = party ?? (outside.length === 1 ? (outside[0] ?? '') : '');
  const internal = mode === 'reply' && target?.party === view.internalParty;

  const label =
    mode === 'reply'
      ? internal
        ? '社内で決めた答え'
        : '相手の返事'
      : mode === 'followup'
        ? '追加で聞くこと'
        : mode === 'ask'
          ? 'AI に聞くこと'
          : 'メモ';
  const placeholder =
    mode === 'reply'
      ? internal
        ? '社内で決めた答えを書く'
        : '相手の返事を貼る・書く'
      : mode === 'followup'
        ? '追加で聞くことを書く'
        : mode === 'ask'
          ? 'AI に聞くことを書く'
          : 'メモを書く';

  const op = (body: string): HumanOp | null => {
    switch (mode) {
      case 'reply':
        if (!target) return null;
        return target.kind === 'letter'
          ? { op: 'reply_letter', letter: target.id, text: body }
          : { op: 'write_reply', item: target.id, text: body };
      case 'followup': {
        // 選ぶ欄の値（文字）から、この論点の質問を引く
        const aboutItem = issue.items.find((i) => i.id === about);
        if (aboutItem) return { op: 'ask_followup', issue: issue.id, text: body, item: aboutItem.id };
        return { op: 'ask_followup', issue: issue.id, text: body, ...(to ? { party: to } : {}) };
      }
      case 'ask':
        return { op: 'memo', issue: issue.id, text: body, ask: true };
      case 'note':
        return { op: 'memo', issue: issue.id, text: body, ask: false };
    }
  };
  const ready = text.trim() !== '' && (mode !== 'reply' || target !== undefined);
  const hint =
    mode === 'reply' && targets.length === 0
      ? '返事を書ける質問がありません。'
      : mode === 'reply' && target === undefined
        ? 'どれへの返事かを選ぶと押せます。'
        : text.trim() === ''
          ? '書くと押せます。'
          : mode === 'ask' && !view.ai.live
            ? '答えは、エージェントに『続けて』と言うとここに出ます。'
            : mode === 'followup'
              ? 'ためた質問は「まだ送っていない」になります。送るのは、その吹き出しから。'
              : 'Cmd/Ctrl+Enter でも送れます。';

  // 開いたら、書く欄へ
  useEffect(() => {
    if (open) area.current?.focus();
  }, [open]);

  const start = (next: Mode) => {
    setMode(next);
    setOpen(true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      form.current?.requestSubmit();
    }
  };

  const more = (
    <Menu
      label="ほかの書き方"
      className={`btn quiet compact composer-more${mode === 'ask' || mode === 'note' ? ' on' : ''}`}
      up
      button={
        mode === 'ask' || mode === 'note' ? (
          <span>{mode === 'ask' ? 'AI に聞く' : 'メモ'}</span>
        ) : (
          <MoreHorizontal className="ic-s" aria-hidden="true" />
        )
      }
      choices={MORE_MODES.map((m) => ({
        key: m.mode,
        label: m.label,
        checked: mode === m.mode,
        onSelect: () => start(m.mode),
      }))}
    />
  );

  return (
    <form
      ref={form}
      className="composer"
      aria-label="やり取りに書く"
      data-open={open ? '' : undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        const next = ready ? op(text.trim()) : null;
        if (next && (await run(next))) {
          setText('');
          setPicked('');
          setFixed(false);
          setAbout('');
        }
      }}
    >
      {!open ? (
        <div className="composer-closed">
          {more}
          <button
            type="button"
            className="composer-start"
            onClick={() => start(mode === 'reply' || mode === 'followup' ? mode : 'reply')}
          >
            {text ? `書きかけ：${text.slice(0, 30)}` : '相手の返事を書く・貼る…'}
          </button>
        </div>
      ) : (
        <>
          <div className="composer-top">
            <fieldset className="segments composer-modes">
              <legend className="sr-only">何を書くか</legend>
              {MAIN_MODES.map((m) => (
                <button
                  key={m.mode}
                  type="button"
                  className="segment"
                  aria-pressed={mode === m.mode}
                  onClick={() => setMode(m.mode)}
                >
                  {m.label}
                </button>
              ))}
            </fieldset>
            {more}
            <div className="composer-to">
              {mode === 'reply' && target && (pinned || targets.length === 1) ? (
                <p className="to-text">
                  返事先：{target.label}
                  {pinned && targets.length > 1 ? (
                    <button type="button" className="btn quiet compact" onClick={() => setFixed(false)}>
                      変える
                    </button>
                  ) : null}
                </p>
              ) : null}
              {mode === 'reply' && targets.length > 1 && !pinned ? (
                <label className="to-pick">
                  <span>返事先：</span>
                  <select aria-label="返事先" value={target?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
                    <option value="">どれへの返事？</option>
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {mode === 'followup' && issue.items.length > 0 ? (
                <label className="to-pick">
                  <span>追加先：</span>
                  <select aria-label="追加先" value={about} onChange={(e) => setAbout(e.target.value)}>
                    <option value="">この論点への新しい質問</option>
                    {issue.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {itemLabel(i.id, i.text)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {mode === 'followup' && !about ? (
                <label className="to-pick">
                  <span>確認先：</span>
                  <select aria-label="確認先" value={to} onChange={(e) => setParty(e.target.value)}>
                    <option value="">あとで決める</option>
                    {partyChoices(view).map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
            <button
              type="button"
              className="icon-btn composer-close"
              aria-label="書く欄を閉じる"
              title="閉じる（書いた文は残ります）"
              onClick={() => setOpen(false)}
            >
              <X className="ic-s" aria-hidden="true" />
            </button>
          </div>
          <label className="field composer-field">
            <span className="sr-only">{label}</span>
            <textarea
              ref={area}
              rows={2}
              placeholder={placeholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
          </label>
          <div className="composer-foot">
            <p className="composer-hint">{hint}</p>
            <button type="submit" className="btn primary" disabled={busy || !ready} aria-busy={busy}>
              {SUBMIT[mode]}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
