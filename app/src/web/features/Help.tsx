// 使い方：あなたがすること・画面の見方（論点の画面の並び・AI に聞く・資料・ベル・ボード・図・長い結論）・エージェントに言うこと（その場でコピーできる）・
// 言葉の説明（言葉の説明は、ここ 1 か所だけ）。色のモードはヘッダの半月のボタン、知らせ方はベルの中。
import { Dialog } from './Dialog';
import { CopyButton } from './parts';

const SAY: readonly { readonly words: string; readonly when: string }[] = [
  { words: 'QA表と Slack から取り込んで', when: '始めるとき・新しいやり取りが来たとき' },
  { words: 'Backlog の課題とコメントを取り込んで', when: 'Backlog で返事が来たとき' },
  { words: 'このメールを取り込んで（続けて本文を貼る）', when: 'メールで返事が来たとき' },
  { words: '続けて', when: '画面で確かめたあと・AI が止まったとき' },
  { words: '画面で続けよう', when: '確かめるたびに、すぐ AI に続けてほしいとき' },
  { words: '論点ボードを開いて', when: '画面が「画面のサーバー停止」になったとき' },
];

const WORDS: readonly { readonly term: string; readonly means: string }[] = [
  {
    term: '論点',
    means: '決めなければならない事柄。要件定義書の 1 項目になる。いくつかのスレッドと、その決定と、結論を持つ',
  },
  {
    term: 'スレッド',
    means:
      '経路（QA表の 1 行・Backlog の 1 課題・Slack の 1 スレッド・メール）ごとのやり取り。AI が取り込んで論点に振り分ける。返事待ち・やり取り中・決着の 3 つ',
  },
  {
    term: '決定',
    means:
      'スレッドの発言から読み取った、決まったこと。AI が案を出し（根拠の発言と合意した人つき）、あなたが「決定にする」と要件の番号（R-001）が付く',
  },
  {
    term: '結論',
    means: '論点の決定を集めた答え。AI が案を書き、あなたが「結論にする」。確定のあとに決定が変わると「見直し」になる',
  },
  {
    term: '関係する論点',
    means:
      '論点どうしのつながり。関連・前提（先にその論点の結論が要る）・置き換え（その論点の話を引き継いだ）の 3 つ。AI が付け、あなたは「関連を外す」で外せる',
  },
  {
    term: '資料',
    means:
      '論点の資料・人からもらった資料を、AI が Markdown にした写し（.ronten/materials/ に 1 つずつ）。考えの材料と参考で、決定の根拠にはしない（根拠は発言と元の資料）',
  },
  { term: '人', means: '発言者と合意の相手の名簿。立場（あなた・社内・客先）と決裁者で、合意の重みが分かる' },
  { term: 'まとめ', means: '確定した結論と決定から組んだ要件定義書。社内向けと、客先との合意だけの客先に出す版' },
];

export function HelpDialog({ onClose }: { readonly onClose: () => void }) {
  return (
    <Dialog title="使い方" variant="sheet" dismissOutside onClose={onClose}>
      <section className="help-part" aria-labelledby="help-you">
        <h3 id="help-you">あなたがすること</h3>
        <p>
          AI
          が客先とのやり取りを取り込み、決まったことを読み取って「決定の案」と「結論の案」を出し、相手に送る文を下書きします。あなたは「きょう」のカードで確かめるだけです：
          合っていれば「決定にする」「結論にする」、違えば「直す」か「決定ではない」。下書きはコピーして相手の道具で送ります（次の取り込みでスレッドに入ります）。
          押した直後の 5
          秒は、画面の下の「元に戻す」で戻せます。会議・電話で言われたことは、スレッドの下の「発言を足す」で、だれの発言かを選んで書きます。
        </p>
      </section>
      <section className="help-part" aria-labelledby="help-screen">
        <h3 id="help-screen">画面の見方</h3>
        <ul className="help-list">
          <li>
            論点の画面は、広い画面では「一覧｜論点｜スレッド｜AI に聞く」の 4
            列です。狭くなると一覧は畳め（左上のボタンで出す）、AI に聞く欄はヘッダの「AI
            に聞く」で右から開きます。スマホでは 1 つずつ見て、←
            で戻ります。欄の幅は境を引いて変えられ、このブラウザに覚えます。
          </li>
          <li>
            AI
            に聞く欄では、対象を「このスレッド｜この論点｜全体」から選び、定型の頼みを押すか書いて送ります（Cmd/Ctrl+Enter
            でも送れます）。答えは問いの下に積まれます。答えが来るまでは「AI
            の番」です。資料を読んでいるときは「この資料」も選べます。
          </li>
          <li>
            「資料」のタブには、AI が論点の資料や人からもらった資料を Markdown
            にした写しが並びます（図・表・数式もそのまま読めます）。
            論点と文字で絞り込め、見出しの多い資料は目次から飛べます。「直す」では、広い画面はエディタとプレビューを左右に並べ（狭い画面は切り替え）、
            スクロールとカーソルの位置がそろいます。プレビューの塊を押すとエディタのその行へ。「保存」（⌘S・Ctrl+S）で
            AI が読み直します。いらない資料は「…」から隠せます。論点の欄の「資料」からも開けます（頭の「←
            論点」で戻る）。
          </li>
          <li>
            図の右上の「拡大」で、図を画面いっぱいに見られます。ドラッグ・ホイール・ピンチで動かし、＋ −
            0（100%）F（全体）矢印のキーも使えます。 「&lt;&gt;」で Mermaid のソースを見てコピーできます。
          </li>
          <li>
            きょうのカードの長い結論は最初の数行で畳んであり、「続きを読む」で全部を見られます。論点の欄とまとめでは全部を出します。
          </li>
          <li>
            ベルには「AI
            から」（解説・答え・きょうの報告）と「最近の変化」が届きます。開くと既読になります（このブラウザに覚えます）。知らせ方（音・通知）もベルの中で選べます。
          </li>
          <li>
            論点の一覧の頭の「ボード」で、論点を「あなたの確認｜AI
            の番｜返事待ち｜結論の案｜確定」の列に並べて見られます。カードを押すと論点を開きます。
          </li>
          <li>まとめの「図」で、論点と章のつながりを見られます。点の形が結論の進み具合です。</li>
        </ul>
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
              <CopyButton text={s.words} label="コピー" name={`『${s.words}』をコピー`} />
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
    </Dialog>
  );
}
