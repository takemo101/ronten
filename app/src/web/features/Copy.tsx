// 文をクリップボードへ写すボタン（下書き・質問・要件定義書・使い方の言い方）。写せないブラウザでは、文を選べる形で出す。
import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type CopyState = 'idle' | 'done' | 'manual';

/**
 * 文をクリップボードへ写す。`copied` は写せた直後 2 秒、写せないブラウザ（http の制限・権限）では `manual`（文を選べる形で出す）。
 */
function useCopy(onCopied?: () => void) {
  const [state, setState] = useState<CopyState>('idle');
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state === 'manual') area.current?.select();
    if (state !== 'done') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async (next: string) => {
    setText(next);
    if (!navigator.clipboard?.writeText) {
      setState('manual');
      return;
    }
    try {
      await navigator.clipboard.writeText(next);
      setState('done');
      onCopied?.();
    } catch {
      // 権限が無い・フォーカスが外れた：文を選べる形で出す
      setState('manual');
    }
  };
  const manual =
    state === 'manual' ? (
      <label className="copy-manual">
        <span className="small muted">コピーできませんでした。下の文を選んでコピーしてください。</span>
        <textarea ref={area} readOnly rows={Math.min(8, text.split('\n').length + 1)} value={text} />
      </label>
    ) : null;
  return { copied: state === 'done', copy, manual };
}

/** 文をクリップボードへ写すボタン。成功は、ボタンの文字が「コピーしました」に変わるだけ（静かな成功） */
export function CopyButton({
  text,
  label,
  name,
  className = 'btn second compact',
  onCopied,
}: {
  readonly text: string;
  readonly label: string;
  /** 読み上げの名前（省くと label） */
  readonly name?: string;
  readonly className?: string;
  /** 写せたとき（作った秘密を写したか、を覚える） */
  readonly onCopied?: () => void;
}) {
  const { copied, copy, manual } = useCopy(onCopied);
  return (
    <>
      <button type="button" className={className} aria-label={name} onClick={() => void copy(text)}>
        {copied ? <Check className="ic-s" aria-hidden="true" /> : <Copy className="ic-s" aria-hidden="true" />}
        {copied ? 'コピーしました' : label}
      </button>
      {manual}
    </>
  );
}
