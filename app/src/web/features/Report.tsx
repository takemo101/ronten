// 現状のまとめ（`GET /api/report`。人に送る版：AI 向けの注意・本人あての文・内部の ID を除き、ID は題にしたもの）を取る部品。
// 決まったこと の頭は小さなメニュー（「Markdown をコピー」「ファイルに保存（.md）」）、いまの下（あらすじのそば）は「現状のまとめをコピー」。
// 取るのは押したとき。static（サーバーが無い）では出さず、サーバーにつながらない間は押せない。成功はボタンの文字が「コピーしました」に。
import { Check, ChevronDown, Copy, FileText } from 'lucide-react';
import { useState } from 'react';
import { useLive, useRonten, useRontenStore } from '../context';
import { Menu, useCopy } from './parts';

/** 押したときにまとめを取って `use` に渡す（取っている間は `busy`） */
function useReport() {
  const store = useRontenStore();
  const live = useLive();
  const offline = useRonten((s) => s.offline);
  const [busy, setBusy] = useState(false);
  const { copied, copy, manual } = useCopy();
  const fetched = async (use: (text: string) => unknown) => {
    setBusy(true);
    try {
      const text = await store.getState().report();
      if (text !== null) await use(text);
    } finally {
      setBusy(false);
    }
  };
  return { live, disabled: busy || offline, copied, copy, manual, fetched };
}

/** 決まったこと の頭：文字の小さなボタンのメニューで「Markdown をコピー」「ファイルに保存（.md）」 */
export function ReportMenu() {
  const { live, disabled, copied, copy, manual, fetched } = useReport();
  if (!live) return null;
  const save = (text: string) => {
    const d = new Date();
    const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `現状のまとめ-${day}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return (
    <>
      <Menu
        label={copied ? 'コピーしました' : '現状のまとめ'}
        className="btn quiet compact report-btn"
        disabled={disabled}
        button={
          copied ? (
            <>
              <Check className="ic-s" aria-hidden="true" />
              コピーしました
            </>
          ) : (
            <>
              <FileText className="ic-s" aria-hidden="true" />
              現状のまとめ
              <ChevronDown className="ic-s" aria-hidden="true" />
            </>
          )
        }
        choices={[
          { key: 'copy', label: 'Markdown をコピー', onSelect: () => void fetched(copy) },
          { key: 'save', label: 'ファイルに保存（.md）', onSelect: () => void fetched(save) },
        ]}
      />
      {manual}
    </>
  );
}

/** いまの下（あらすじのそば）：「現状のまとめをコピー」（小さな文字のボタン。主ボタンにしない） */
export function ReportCopy() {
  const { live, disabled, copied, copy, manual, fetched } = useReport();
  if (!live) return null;
  return (
    <>
      <button
        type="button"
        className="btn quiet compact report-btn"
        disabled={disabled}
        onClick={() => void fetched(copy)}
      >
        {copied ? <Check className="ic-s" aria-hidden="true" /> : <Copy className="ic-s" aria-hidden="true" />}
        {copied ? 'コピーしました' : '現状のまとめをコピー'}
      </button>
      {manual}
    </>
  );
}
