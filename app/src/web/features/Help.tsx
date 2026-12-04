// 使い方：あなたがすること・エージェントに言うこと（その場でコピーできる）・言葉の説明（言葉の説明は、ここ 1 か所だけ。判断 16）。
// 色のモードはヘッダの半月のボタン。
import { useRontenStore } from '../context';
import { CopyButton, Dialog } from './parts';

const SAY: readonly { readonly words: string; readonly when: string }[] = [
  { words: '資料から論点を洗い出して', when: '始めるとき' },
  { words: '相手の返事を取り込んで（続けて返事を貼る）', when: '長い返事・いくつもの質問にまたがる返事が来たとき' },
  { words: '続けて', when: '画面で決めたあと' },
  { words: 'いまどうなってる？', when: '思い出したいとき' },
  { words: '前に決めたことを探して', when: '似た話が出たとき' },
];

const WORDS: readonly { readonly term: string; readonly means: string }[] = [
  { term: '論点', means: '決めなければならない事柄。1 つの論点が 1 つのルームで、聞くことが質問ごとのカードに並ぶ' },
  {
    term: '質問',
    means:
      '論点を決めるために、相手（か社内）に聞くこと。1 つの質問が 1 つのカードで、開くと返事などのやり取りが並ぶ。AI が文を作り、あなたが OK する',
  },
  {
    term: '返事',
    means: '相手（か社内）から来た答え。質問のカードの「返事を貼る」で、その質問への返事として貼る',
  },
  {
    term: '結論',
    means: '論点への答え。AI が案を出し、あなたが確定する。右の「AI に頼む」の「結論の案を頼む」で頼める',
  },
  {
    term: 'だれの番',
    means:
      'あなたの番・AI の番・相手待ち・やることなし。AI の番は、AI が動いているときだけ「AI が作業中」（止まっていたら、エージェントに『続けて』）。あなたの番のことが「いま」のカードに出る',
  },
  {
    term: 'AI に頼む',
    means:
      '質問の言い回しや、足りない確認事項などを AI に頼む欄。ルームでは右に、ほかの画面ではヘッダから開く。答えは同じ欄に出る',
  },
  {
    term: 'メモ',
    means: '覚え書き。「AI に頼む」欄で「メモとして残す」にして書く。頼みごとにはならない。相手には出ない',
  },
];

export function HelpDialog({ onClose }: { readonly onClose: () => void }) {
  const store = useRontenStore();
  return (
    <Dialog title="使い方" onClose={onClose}>
      <section className="help-part" aria-labelledby="help-you">
        <h3 id="help-you">あなたがすること</h3>
        <p>
          「いま」のカードに、次にすることが 1
          つ出ます。そのボタンを押すか、ルームで質問や結論をボタンで決めます。相手の返事・追加で聞くこと・AI
          に聞きたいことは、ルームの下の欄に書きます。送り済みにしたあとと、結論を確定したあとの 5
          秒は「元に戻す」で戻せます。確定した結論は、あとから「確定を取り消す」もできます。
        </p>
      </section>
      <section className="help-part" aria-labelledby="help-say">
        <h3 id="help-say">エージェントに言うこと</h3>
        <ul className="say-list">
          {SAY.map((s) => (
            <li key={s.words}>
              <span className="say">『{s.words}』</span>
              <span className="small muted">{s.when}</span>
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
          ルール（AI が守る決まり）を見る
        </button>
      </p>
    </Dialog>
  );
}
