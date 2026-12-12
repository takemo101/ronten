// 削除したもの（論点の一覧・資料の一覧の下端と、ボードの頭の「削除したもの（n）」から開く。TrashLink）：種類ごと（論点・
// スレッド・メッセージ・資料）に、題・文の頭・だれが（人／AI）・いつ・理由・「戻す」（restore_*）。view.trash に入っているものは全部戻せる。
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { type HumanOp, TRASH_KIND_LABELS, TRASH_KINDS, type View, type ViewTrash } from '../../shared/model';
import { useCanAct, useRonten, useRontenStore } from '../context';
import { formatWhen } from '../when';
import { Dialog } from './Dialog';

/** 戻す op（種類ごと） */
function restoreOp(t: ViewTrash): HumanOp {
  switch (t.kind) {
    case 'issue':
      return { op: 'restore_issue', issue: t.id };
    case 'thread':
      return { op: 'restore_thread', thread: t.id };
    case 'message':
      return { op: 'restore_message', message: t.id };
    case 'material':
      return { op: 'restore_material', material: t.id };
  }
}

/** 削除したものの 1 行：題・だれが・いつ・理由（論点は未分類に戻したスレッドの数）・「戻す」（ダイアログと、きょうの「AI が削除したもの」） */
export function TrashRow({ item: t }: { readonly item: ViewTrash }) {
  const store = useRontenStore();
  const can = useCanAct();
  const pending = useRonten((s) => s.pending > 0);
  return (
    <li className="trash-row" title={t.id}>
      <span className="trash-main">
        <span className="trash-title">{t.title}</span>
        <span className="small muted">
          {t.deleted.by === 'ai' ? 'AI が' : '人が'}削除・{formatWhen(t.deleted.at, new Date())}
          {t.deleted.reason ? `・理由：${t.deleted.reason}` : ''}
          {t.threads > 0 ? `・スレッド ${t.threads} 件を未分類に戻した` : ''}
        </span>
      </span>
      {can ? (
        <button
          type="button"
          className="btn quiet compact"
          aria-label={`「${t.title}」を戻す`}
          disabled={pending}
          onClick={() => void store.getState().run(restoreOp(t))}
        >
          戻す
        </button>
      ) : null}
    </li>
  );
}

/** 「削除したもの（n）」：押すとダイアログ。削除したものが無ければ出さない（一覧の下端・ボードの頭に置く） */
export function TrashLink({ view, className }: { readonly view: View; readonly className?: string }) {
  const [open, setOpen] = useState(false);
  if (view.trash.length === 0) return null;
  return (
    <>
      <button type="button" className={`btn quiet compact ${className ?? ''}`} onClick={() => setOpen(true)}>
        <Trash2 className="ic-s" aria-hidden="true" />
        削除したもの（{view.trash.length}）
      </button>
      {open ? <TrashDialog view={view} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function TrashDialog({ view, onClose }: { readonly view: View; readonly onClose: () => void }) {
  return (
    <Dialog title="削除したもの" onClose={onClose} variant="sheet">
      {view.trash.length === 0 ? (
        <p className="muted">削除したものはありません。</p>
      ) : (
        <div className="trash">
          {TRASH_KINDS.map((kind) => {
            const label = TRASH_KIND_LABELS[kind];
            const list = view.trash.filter((t) => t.kind === kind);
            return list.length === 0 ? null : (
              <section key={kind} className="part" aria-label={`削除した${label}`}>
                <p className="part-h">
                  {label} <span className="num muted">{list.length}</span>
                </p>
                <ul className="plain-list">
                  {list.map((t) => (
                    <TrashRow key={`${t.kind}:${t.id}`} item={t} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
