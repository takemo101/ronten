// AI が答えたときの知らせ（live だけ）：お知らせのシートの頭の「AI が答えたら知らせる」（音・通知の切り替え・試しに鳴らす）と、
// 「いま」に一度だけ出す「知らせを受け取る」の案内（閉じたら二度と出さない）。知らせるかの判断と出し方は notify.ts。
import { BellRing, ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import { useNotifier, useRonten, useRontenStore } from '../context';
import type { NotifyPermission } from '../notify';

/** お知らせのシートの頭：畳んだ 1 行（今の知らせ方）。開くと、音・通知の切り替え・説明・試しに鳴らす */
export function NotifySetup({ project }: { readonly project: string }) {
  const notifier = useNotifier();
  const store = useRontenStore();
  const notify = useRonten((s) => s.notify);
  const [permission, setPermission] = useState<NotifyPermission>(() => notifier?.permission() ?? 'unsupported');
  const [mute, setMute] = useState(false);
  if (!notifier) return null;

  const switchPopup = async (on: boolean) => {
    if (!on) {
      store.getState().setNotify({ popup: false });
      return;
    }
    // オンにしたときに初めて許可を求める（拒まれていたら、ブラウザの設定で許可するよう案内する）
    const now = notifier.permission();
    const answer = now === 'default' ? await notifier.ask() : now;
    setPermission(answer);
    if (answer === 'granted') store.getState().setNotify({ popup: true });
  };

  return (
    <details className="notify-set">
      <summary>
        <ChevronRight className="ic-s part-chev" aria-hidden="true" />
        <BellRing className="ic-s notify-ic" aria-hidden="true" />
        <span className="notify-name">AI が答えたら知らせる</span>
        <span className="notify-state">
          {notify.sound && notify.popup ? '音と通知' : notify.sound ? '音' : notify.popup ? '通知' : 'オフ'}
        </span>
      </summary>
      <div className="notify-body">
        <label className="notify-check">
          <input
            type="checkbox"
            checked={notify.sound}
            onChange={(e) => {
              // 人が触ったこの時に、音の準備をする（ブラウザの自動再生の制限）
              if (e.target.checked) notifier.unlock();
              store.getState().setNotify({ sound: e.target.checked });
            }}
          />
          音で知らせる
        </label>
        <label className="notify-check">
          <input
            type="checkbox"
            checked={notify.popup}
            disabled={permission === 'unsupported'}
            onChange={(e) => void switchPopup(e.target.checked)}
          />
          通知で知らせる（画面を見ていないとき）
        </label>
        {permission === 'denied' ? (
          <p className="small notify-warn">
            通知がブラウザで止められています。アドレス欄の左の印（サイトの設定）で、通知を「許可」にしてください。
          </p>
        ) : null}
        {permission === 'unsupported' ? <p className="small muted">このブラウザでは通知を出せません。</p> : null}
        <p className="small muted">
          AI との接続が切れたとき（「AI 未接続」が 1
          分続いたとき）も知らせます。この画面を開いている間だけ知らせます（タブを閉じると届きません）。見ていないときは通知と音、見ているときは小さな音だけです。
        </p>
        <div className="notify-test">
          <button
            type="button"
            className="btn second compact"
            onClick={() => void notifier.test(project).then((ok) => setMute(!ok))}
          >
            試しに鳴らす
          </button>
          {mute ? (
            <span className="small notify-warn" role="status">
              音を出せませんでした。ブラウザがこのページの音を止めていないか確かめてください。
            </span>
          ) : null}
        </div>
      </div>
    </details>
  );
}

/** 「いま」の頭に一度だけ：知らせを受け取るか（「はじめに」を閉じたあと・まだ何もオンにしていないとき） */
export function NotifyHint() {
  const notifier = useNotifier();
  const store = useRontenStore();
  const show = useRonten((s) => s.notifyHint && !s.intro && !s.notify.sound && !s.notify.popup);
  if (!notifier || !show) return null;

  const accept = async () => {
    const s = store.getState();
    s.closeNotifyHint();
    notifier.unlock();
    s.setNotify({ sound: true });
    const now = notifier.permission();
    const answer = now === 'default' ? await notifier.ask() : now;
    if (answer === 'granted') store.getState().setNotify({ popup: true });
  };

  return (
    <section className="intro" aria-label="知らせの案内">
      <p>
        AI が答えたら、音と通知で
        <button type="button" className="btn quiet in-text" onClick={() => void accept()}>
          知らせを受け取る
        </button>
        ことができます。
      </p>
      <button
        type="button"
        className="icon-btn"
        aria-label="知らせの案内を閉じる"
        title="閉じる"
        onClick={() => store.getState().closeNotifyHint()}
      >
        <X className="ic-s" aria-hidden="true" />
      </button>
    </section>
  );
}
