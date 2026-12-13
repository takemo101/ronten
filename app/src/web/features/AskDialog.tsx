// 確かめるダイアログ（画面の真ん中のモーダル）：削除・確定の取り消し・却下・保存せずに閉じる・作った秘密を閉じる。
// 出すのは store.ask（答えを待つ Promise）。シート（サイドピーク）の上にも重ねて出せる（`<dialog>` の top layer）。
// 戻しにくい操作（danger）は、進めるボタンを赤に、最初のフォーカスを「やめる」に置く（Enter の押し違いで消さない）。
import { useEffect, useRef, useState } from 'react';
import { useRonten, useRontenStore } from '../context';
import type { Ask } from '../store';
import { Dialog } from './Dialog';

export function AskDialog() {
  const asking = useRonten((s) => s.asking);
  // 出すたびに作り直す（理由の欄・フォーカスを前の確かめから持ち越さない）
  return asking ? <AskBody key={`${asking.title}\n${asking.lines.join('\n')}`} ask={asking} /> : null;
}

function AskBody({ ask }: { readonly ask: Ask }) {
  const store = useRontenStore();
  const [reason, setReason] = useState('');
  const first = useRef<HTMLButtonElement | HTMLTextAreaElement | null>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const settle = (ok: boolean) =>
    store.getState().settleAsk(ok ? { ok: true, reason: reason.trim() === '' ? null : reason.trim() } : { ok: false });
  return (
    <Dialog title={ask.title} variant="confirm" onClose={() => settle(false)}>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          settle(true);
        }}
      >
        {ask.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {ask.reason ? (
          <label className="field">
            <span>{ask.reason}</span>
            <textarea
              ref={(el) => {
                if (!ask.danger) first.current = el;
              }}
              value={reason}
              rows={3}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        ) : null}
        <div className="ask-actions">
          <button
            type="button"
            className="btn quiet"
            ref={(el) => {
              if (ask.danger) first.current = el;
            }}
            onClick={() => settle(false)}
          >
            やめる
          </button>
          <button
            type="submit"
            className={ask.danger ? 'btn danger' : 'btn primary'}
            ref={(el) => {
              if (!ask.danger && !ask.reason) first.current = el;
            }}
          >
            {ask.ok}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
