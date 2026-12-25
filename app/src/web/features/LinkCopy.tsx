// 「リンクをコピー」（host の画面だけ：手元の URL はほかの人の PC では開けない）：論点・スレッド・発言・資料の「…」の選択肢と、
// コピーした知らせの帯。リンクは画面の場所（shared/placeLink.ts）だけで、認証の情報は入れない。
import { X } from 'lucide-react';
import { useEffect } from 'react';
import { hashOf } from '../../shared/placeLink';
import { useHost, useRonten, useRontenStore } from '../context';

/** 知らせを出しておく時間 */
const COPIED_MS = 5000;

/** 「…」に足す「リンクをコピー」（host だけ。ほかの画面では空） */
export function useLinkChoice(record: { readonly id: string; readonly created: string }) {
  const store = useRontenStore();
  const host = useHost();
  const publishedAt = useRonten((s) => s.view?.host?.publishedAt ?? '');
  if (!host) return [];
  const copy = async () => {
    const url = `${location.origin}/${hashOf(record.id)}`;
    const unsettled = record.created > publishedAt;
    try {
      await navigator.clipboard.writeText(url);
      store.getState().setCopied({ url, ok: true, unsettled });
    } catch {
      // 写せない（権限が無い・フォーカスが外れた）：文を選べる形で出す
      store.getState().setCopied({ url, ok: false, unsettled });
    }
  };
  return [{ key: 'link', label: 'リンクをコピー', onSelect: () => void copy() }];
}

/** コピーした知らせ（写せたら 5 秒で消える。写せなかったら、選んでコピーできる URL を × で閉じるまで） */
export function CopiedBar() {
  const store = useRontenStore();
  const copied = useRonten((s) => s.copied);
  useEffect(() => {
    if (!copied?.ok) return;
    const timer = setTimeout(() => store.getState().setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied, store]);
  if (!copied) return null;
  return (
    <output className="toast">
      <span className="toast-text">
        {copied.ok ? 'リンクをコピーしました' : 'コピーできませんでした。下の URL を選んでコピーしてください'}
        {copied.ok ? null : (
          <input
            className="link-manual"
            aria-label="リンク"
            readOnly
            value={copied.url}
            onFocus={(e) => e.target.select()}
          />
        )}
        {copied.unsettled ? (
          <span className="toast-sub">
            ホストで足したばかりで、手元に取り込むと番号が変わることがあります。取り込んだあとのリンクを使うと確実です
          </span>
        ) : null}
      </span>
      {copied.ok ? null : (
        <button type="button" className="icon-btn" aria-label="閉じる" onClick={() => store.getState().setCopied(null)}>
          <X className="ic-s" aria-hidden="true" />
        </button>
      )}
    </output>
  );
}
