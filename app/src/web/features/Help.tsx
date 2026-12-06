// 使い方：あなたがすること・エージェントに言うこと（その場でコピーできる）・言葉の説明（言葉の説明は、ここ 1 か所だけ。判断 16）。
// 色のモードはヘッダの半月のボタン。
import { useRontenStore } from '../context';
import { CopyButton, Dialog } from './parts';

const SAY: readonly { readonly words: string; readonly when: string }[] = [
  { words: '資料から論点を洗い出して', when: '始めるとき' },
  { words: '相手の返事を取り込んで（続けて返事を貼る）', when: '長い返事・いくつもの質問にまたがる返事が来たとき' },
  { words: '続けて', when: '画面で決めたあと' },
  { words: '論点ボードを開いて', when: '画面が「画面のサーバー停止」になったとき' },
  { words: 'いまどうなってる？', when: '思い出したいとき' },
  { words: '前に決めたことを探して', when: '似た話が出たとき' },
];

/** 人が覚える言葉（7 つ）。ほかの言葉は、使う所の字面で分かるようにする（ここに足さない） */
const WORDS: readonly { readonly term: string; readonly means: string }[] = [
  { term: '論点', means: '決めなければならない事柄。1 つの論点が 1 つのルームで、聞くことが質問ごとのカードに並ぶ' },
  {
    term: '質問',
    means:
      '論点を決めるために、相手（か社内）に聞くこと。AI が文を作り、あなたが OK して送る。カードの札は「まだ」「返事待ち」「済み」の 3 つ。聞く必要がなくなったら「…」の「聞かない」、要らない質問は「削除」',
  },
  {
    term: '返事',
    means:
      '相手から来た答え。質問のカードの「返事を貼る」で残す（社内で決める質問は「答えを書く」）。押し間違えたら、返事の「…」の「この返事を取り消す」',
  },
  {
    term: '結論',
    means:
      '論点への答え。AI が案を出し、あなたが「確定する」。案のカードの「決まったこと」の行も、確定 1 回で一緒に決まる（行を直す・外すなら「直して確定」）。それまでにわかったことは「わかってきたこと」に並ぶ',
  },
  {
    term: '決まったこと',
    means:
      '確定した結論の 1 行ずつの決まり。「決まったこと」の画面で一覧になり、会議やメールで決まったことは「決まりを書く」で足せる。新しい返事とぶつかったら「見直し中」になり、ルームで「新しい方を採る」か「今の決まりのままにする」を選ぶ',
  },
  {
    term: 'だれの番',
    means:
      'あなたの番・AI の番・返事待ち・やることなし。あなたの番のことが「いま」のカードに出る。AI の番で止まっていたら、エージェントに『続けて』',
  },
  {
    term: 'AI に頼む',
    means:
      '質問の言い回し・足りない聞くこと・結論の案などを AI に頼む欄。ルームでは右（狭い幅では下の 1 行）に、ほかの画面ではヘッダから開く。答えは同じ欄に出る',
  },
];

export function HelpDialog({ onClose }: { readonly onClose: () => void }) {
  const store = useRontenStore();
  return (
    <Dialog title="使い方" variant="sheet" dismissOutside onClose={onClose}>
      <section className="help-part" aria-labelledby="help-you">
        <h3 id="help-you">あなたがすること</h3>
        <p>
          {
            '「いま」のカードに、次にすることが 1 つ出ます。そのボタンを押すか、ルームで質問のカード・結論のカードのボタンで決めます。結論は「確定する」1 回で、カードの「決まったこと」の行も決まります。新しい返事が今の決まりとぶつかったら、ルームの上で「新しい方を採る」か「今の決まりのままにする」を選びます。相手の返事は質問のカードの「返事を貼る」、追加で聞くことは「＋ 質問を足す」、AI に頼むことは「AI に頼む」の欄に書きます。押した直後の 5 秒は、画面の下の「元に戻す」で戻せます。あとから戻すときは「取り消す」（確定を取り消す・決まりを取り消す・この返事を取り消す・削除を取り消す など）です。'
          }
        </p>
      </section>
      <section className="help-part" aria-labelledby="help-say">
        <h3 id="help-say">エージェントに言うこと</h3>
        <ul className="say-list">
          {SAY.map((s) => (
            <li key={s.words}>
              <span className="say-text">
                <span className="say">『{s.words}』</span>
                <span className="small muted">{s.when}</span>
              </span>
              <CopyButton
                text={s.words}
                label="コピー"
                name={`『${s.words}』をコピー`}
                className="btn second compact"
              />
            </li>
          ))}
        </ul>
      </section>
      <section className="help-part" aria-labelledby="help-words">
        <h3 id="help-words">言葉</h3>
        <dl className="word-list">
          {WORDS.map((w) => (
            <div key={w.term}>
              <dt>{w.term}</dt>
              <dd>{w.means}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p>
        <button
          type="button"
          className="btn quiet"
          onClick={() => {
            store.getState().go('rules');
            onClose();
          }}
        >
          ルール（AI が守る、この案件の作業の約束）を見る
        </button>
      </p>
    </Dialog>
  );
}
