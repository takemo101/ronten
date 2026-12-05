// 返事の取り消し：画面で書いた・貼った返事（取り込み `T-…`）を、押し間違いとして取り消す（`withdraw_reply`）。記録は消さず印を付ける。
// 貼ったあとの 5 秒の「元に戻す」も、ここで作る（貼った返事は op の前後の view の差から取る）。
// 吹き出しの「…」の「この返事を取り消す」→ 見直しになることを 1 行で言い、理由（任意）→「取り消す」（5 秒は「元に戻す」）。
// 取り消した返事は、薄く打ち消し線にして「取り消した（理由）」と「戻す」（`restore_reply`。あとから戻す語は「元に戻す」と分ける）。
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { IntakeId } from '../../shared/ids';
import { useRonten, useRontenStore } from '../context';
import { Menu, useRun } from './parts';

/** op の前と後の view の差から、新しく増えた取り込み（いま貼った返事）。無ければ null */
export function addedIntake(
  before: readonly { readonly id: IntakeId }[],
  after: readonly { readonly id: IntakeId }[],
): IntakeId | null {
  const had = new Set(before.map((t) => t.id));
  return after.find((t) => !had.has(t.id))?.id ?? null;
}

/** 取り消しの印（取り消した返事のとき「取り消した（理由）」と「戻す」）か、「…」の「この返事を取り消す」 */
export function ReplyWithdraw({ intake }: { readonly intake: IntakeId }) {
  const store = useRontenStore();
  const t = useRonten((s) => s.view?.intakes.find((x) => x.id === intake) ?? null);
  const { live, busy, run } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!t || !live) return null;
  if (t.withdrawn) {
    return (
      <p className="withdrawn-note small">
        <span className="muted">取り消した{t.withdrawn.reason ? `（${t.withdrawn.reason}）` : ''}</span>
        <button
          type="button"
          className="btn quiet compact"
          disabled={busy}
          onClick={() => void run({ op: 'restore_reply', intake })}
        >
          戻す
        </button>
      </p>
    );
  }
  if (!open) {
    return (
      <div className="withdraw-menu">
        <Menu
          label={`${intake} の返事の操作`}
          className="icon-btn"
          button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
          choices={[{ key: 'withdraw', label: 'この返事を取り消す', onSelect: () => setOpen(true) }]}
        />
      </div>
    );
  }
  return (
    <form
      className="sub-form"
      aria-label={`${intake} の返事を取り消す`}
      onSubmit={async (e) => {
        e.preventDefault();
        const why = reason.trim();
        if (await run({ op: 'withdraw_reply', intake, ...(why ? { reason: why } : {}) })) {
          setOpen(false);
          setReason('');
          store.getState().offerUndo('返事を取り消しました', [{ op: 'restore_reply', intake }]);
        }
      }}
    >
      <p className="small warn-text">この返事からの答えと、それを根拠にした結論は見直しになります</p>
      <label className="field">
        <span>理由（任意）</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy} aria-busy={busy}>
          取り消す
        </button>
        <button type="button" className="btn quiet compact" onClick={() => setOpen(false)}>
          閉じる
        </button>
      </div>
    </form>
  );
}
