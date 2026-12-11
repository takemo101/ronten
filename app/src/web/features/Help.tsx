// 使い方：あなたがすること・エージェントに言うこと（その場でコピーできる）・言葉の説明（言葉の説明は、ここ 1 か所だけ）。
// 色のモードはヘッダの半月のボタン、知らせの設定はベル。
import { CopyButton, Dialog } from './parts';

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
          秒は、画面の下の「元に戻す」で戻せます。会議・電話で言われたことは、スレッドの「発言を足す」で、だれの発言かを選んで書きます。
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
