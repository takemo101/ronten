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

const WORDS: readonly { readonly term: string; readonly means: string }[] = [
  { term: '論点', means: '決めなければならない事柄。1 つの論点が 1 つのルームで、聞くことが質問ごとのカードに並ぶ' },
  {
    term: '質問',
    means:
      '論点を決めるために、相手（か社内）に聞くこと。1 つの質問が 1 つのカードで、開くと返事などのやり取りが並ぶ。AI が文を作り、あなたが OK する',
  },
  {
    term: '返事',
    means:
      '相手から来た答え。質問のカードの「返事を貼る」で、その質問への返事として残す（文で送ったものは、文のカードの「この文への返事を貼る」）。社内で決める質問は「答えを書く」',
  },
  {
    term: '結論',
    means: '論点への答え。AI が案を出し、あなたが確定する。「AI に頼む」の欄の「結論の案を頼む」で頼める',
  },
  {
    term: 'わかっていること',
    means:
      '論点の中で、返事などから決まった事柄（論点の材料）。決まりとは別。「決まったこと」は、論点ごとの結論と決まりの一覧（ヘッダの画面）',
  },
  {
    term: '決まり',
    means:
      '論点から独立した 1 行の決まったこと（D-0001。根拠の引用つき）。区分（確定・進める前提 など）と、合意した相手を添える。AI が結論や資料から候補を出し、あなたが承認すると有効になる。会議やメールで決まったことは、決まったこと の「決まりを書く」で直接書ける（出どころを添える。そのまま有効）。間違っていたら「…」の「無効にする」',
  },
  {
    term: '候補',
    means:
      'AI が出した決まりの案。あなたが承認するまで効かない。チェックして「選んだ n 件を決まりにする」（5 秒は「元に戻す」）。要らないものは「…」の「却下」',
  },
  {
    term: '社内だけ',
    means: '相手と合意していない（社内で決めただけの）決まり。相手に確かめる必要がないか、気にかける',
  },
  {
    term: '見直し中',
    means:
      '新しい回答や候補とぶつかって、食い違いの論点で見直している決まり。決まりのままで効くが、印「見直し中」を押すとその論点のルームで、どちらを採るか決められる（論点が確定・閉じると消える）',
  },
  {
    term: '置き換え済み',
    means: '新しい決まりに置き換えられた古い決まり。もう効かない。決まりを開くと、置き換えの履歴（新しい順）が見られる',
  },
  {
    term: 'だれの番',
    means:
      'あなたの番・AI の番・返事待ち・やることなし。AI の番は、AI がその論点を実際に作業しているときだけ「AI が作業中」（止まっていたら、エージェントに『続けて』）。あなたの番のことが「いま」のカードに出る',
  },
  {
    term: '質問の札',
    means: '案・未送・返事待ち・答えあり・やめた（と、社内で決める）。文に入れた質問は、文の状態を添え書きで出す',
  },
  {
    term: '聞かない・削除',
    means:
      '聞く必要がなくなった質問は「聞かない」（札は「やめた」。一覧に残る）。作り間違い・重複などの要らない質問は「削除」（一覧から外す。記録は残り、「削除した質問」の「一覧に戻す」で戻せる）',
  },
  {
    term: '返事の取り消し',
    means:
      '押し間違えた返事は、返事の「…」の「この返事を取り消す」（理由は任意）。記録は残り、薄く打ち消し線で「取り消した」。その返事からの答えと、それを根拠にした結論は見直しになる。貼った直後の 5 秒は「元に戻す」、あとからは取り消した返事の「戻す」',
  },
  {
    term: 'AI に頼む',
    means:
      '質問の言い回しや、足りない聞くこと・別案などを AI に頼む欄。ルームでは右（狭い幅では下の 1 行）に、ほかの画面ではヘッダから開く。答えは同じ欄に出る',
  },
  {
    term: 'メモ',
    means:
      '覚え書き。「AI に頼む」欄で「メモとして残す」にして書く。頼みごとにはならない。相手には出ない（AI の文の「補足」とは別）',
  },
];

export function HelpDialog({ onClose }: { readonly onClose: () => void }) {
  const store = useRontenStore();
  return (
    <Dialog title="使い方" variant="sheet" dismissOutside onClose={onClose}>
      <section className="help-part" aria-labelledby="help-you">
        <h3 id="help-you">あなたがすること</h3>
        <p>
          「いま」のカードに、次にすることが 1
          つ出ます。そのボタンを押すか、ルームで質問のカード・結論のカードのボタンで決めます。
          相手の返事は質問のカードの「返事を貼る」、追加で聞くことは「＋ 質問を足す」、AI に頼むことは「AI
          に頼む」の欄に書きます。 送り済みにしたあと・結論を確定したあと・決まりにしたあと・質問を削除したあとの 5
          秒は「元に戻す」で戻せます。確定した結論は、あとから「確定を取り消す」もできます。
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
