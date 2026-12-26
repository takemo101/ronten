// 使い方：やること（3 つ）→ したいこと別の早見表（言う言葉はその場でコピーできる）→ 困ったとき → 言葉 → 画面の見方（畳む）。
// README の「使い方」と同じ順・同じ言い方。言葉の説明は、ここ 1 か所だけ。
// host（ホスト型）では、AI に聞く・エージェントに言うことを出さず、共有の写しと取り込みの説明にする。

import type { ReactNode } from 'react';
import { useHost } from '../context';
import { CopyButton } from './Copy';
import { Dialog } from './Dialog';

/** 場面と、すること。say は AI に言う言葉（コピーできる） */
interface Row {
  readonly when: string;
  readonly say?: string;
  readonly does?: string;
}

const STEPS: readonly { readonly name: string; readonly text: string }[] = [
  {
    name: '渡す',
    text: '客先とのやり取り（Slack・メール・QA表など）を貼るか、ファイルの場所を伝えて、AI に「取り込んで」と頼みます。',
  },
  {
    name: '確かめる',
    text: '「きょう」のカードを見て、合っていれば「決定にする」「結論にする」。文を変えるなら「直す」、違えば「決定ではない」「違う」。まだ分からなければ、押さずに置いておけます。',
  },
  { name: '続ける', text: '「続けて」で、AI が次へ進みます。新しい返事が来たら、また 1 から。' },
];
const HOST_STEPS: typeof STEPS = [
  {
    name: '確かめる',
    text: '「きょう」のカードを見て、合っていれば「決定にする」「結論にする」。文を変えるなら「直す」、違えば「決定ではない」「違う」。まだ分からなければ、押さずに置いておけます。',
  },
  {
    name: '記録する',
    text: '会議や電話で言われたことは、スレッドの最後の「＋ 発言を記録」で、だれの発言かを選んで書きます（相手には送られません）。',
  },
  {
    name: '手元に届く',
    text: 'したことは共有の写しに入ります。手元で host pull すると手元に反映されて、AI が受け取ります（まだ取り込んでいない数は、ヘッダの「共有」で分かります）。',
  },
];

const LOST: Row = { when: '何をすればいいか忘れた', does: '「きょう」を上から見る' };
const CALL: Row = {
  when: '電話や打ち合わせで決まったことを入れる',
  does: 'スレッドを開き、最後の「＋ 発言を記録」',
};
const EXPORT: Row = { when: '要件定義書を客先に渡す', does: '「まとめ」→「客先に出す版」→「保存」' };
const WANTS: readonly Row[] = [
  LOST,
  { when: '新しい返事・メールを入れる', say: 'このやり取りを取り込んで', does: '続けて、文を貼る' },
  CALL,
  { when: '相手に聞く・返事をする', say: '相手に確認する文を書いて', does: '下書きをコピーして、自分で送る' },
  { when: '残っていることを知る', say: 'まだ決まっていないことは？' },
  { when: '前の話を探す', say: 'あの件、どこで話した？', does: '「あの件」は、探す言葉に替える' },
  { when: '図や表にまとめる', say: 'この論点の資料を作って', does: '論点を開いてから言う' },
  { when: '食い違いや抜けを探す', say: '点検して' },
  EXPORT,
];

const UNDO: Row = {
  when: '押し間違えた',
  does: 'すぐなら、画面の下の「元に戻す」（5 秒）。あとからなら、決定・結論の「…」の「確定を取り消す」',
};
const RESTORE: Row = { when: '消してしまった', does: '論点・資料の一覧の下の「削除したもの」から戻す' };
const UNKNOWN: Row = {
  when: '「だれか分からない発言者」が出た',
  does: '「人に結ぶ」で、だれかを選ぶ（次からは自動で結ばれます）',
};
const TROUBLES: readonly Row[] = [
  {
    when: '押したのに、AI が動かない',
    say: '続けて',
    does: 'エージェントの会話で言う。この画面から AI を動かしているなら、「AI に聞く」の「続けて」を押す',
  },
  UNDO,
  RESTORE,
  UNKNOWN,
  {
    when: '「画面のサーバー停止」になった',
    say: '論点ボードを開いて',
    does: 'エージェントの会話で言う。コマンドを入れてあるなら、ターミナルで ronten open',
  },
  { when: '押すたびに、すぐ AI に続けてほしい', say: '画面で続けよう', does: 'エージェントの会話で言う' },
];

interface Word {
  readonly term: string;
  readonly means: string;
}
const WORDS: readonly Word[] = [
  { term: 'スレッド', means: '1 つの話題のやり取り。例：Slack の 1 スレッド、Backlog の 1 課題' },
  { term: '論点', means: '決めなければならないこと。例：予約の上限冊数' },
  { term: '決定', means: 'やり取りの中で決まったこと。例：1 人 10 冊まで。確定すると要件の番号（R-001）が付く' },
  { term: '結論', means: '論点の決定をまとめた答え。確定のあとに決定が変わると「見直し」になる' },
  { term: 'まとめ', means: '決定と結論から組んだ要件定義書。客先に出す版には、客先と合意したことだけが入る' },
];
const MORE_WORDS: readonly Word[] = [
  {
    term: '関係する論点',
    means: '論点どうしのつながり。関連・前提（先にその論点の結論が要る）・置き換え（話を引き継いだ）の 3 つ',
  },
  {
    term: '資料',
    means: 'もらった資料の写しと、頼まれて AI がまとめたもの。考える材料で、決定の根拠にはしない（根拠は発言だけ）',
  },
  {
    term: '添付',
    means: '発言に付いてきた資料。吹き出しの下にカードで出る。発言の「…」の「資料を添付」でも付けられる',
  },
  { term: '人', means: '発言者と合意の相手の名簿。社内か客先か、決裁者かが分かる' },
];

/** 画面ごとの細かい見方（畳んでおく） */
function screens(host: boolean): readonly { readonly title: string; readonly items: readonly string[] }[] {
  return [
    {
      title: '論点の画面',
      items: [
        host
          ? '広い画面では「一覧｜論点｜スレッド」の 3 列、スマホでは 1 つずつ見て ← で戻ります。'
          : '広い画面では「一覧｜論点｜スレッド｜AI に聞く」の 4 列、スマホでは 1 つずつ見て ← で戻ります。',
        '欄の幅は、境を引いて変えられます。',
        '一覧の頭の「ボード」で、論点を進み具合の列に並べて見られます。',
      ],
    },
    ...(host
      ? []
      : [
          {
            title: 'AI に聞く',
            items: [
              '「このスレッド｜この論点｜全体」から、聞く範囲を選びます。資料を読んでいるときは「この資料」も選べます。',
              '定型の頼みを押すと、入力に入ります。⌘Enter・Ctrl+Enter でも送れます。',
              '残しておきたい答えは、答えの下の「資料にする」で資料にできます。',
              '話を変えるときは「クリア」。前の問いと答えは「前の会話」に残ります。',
            ],
          },
        ]),
    {
      title: '資料と図',
      items: [
        '「写し」はもらった資料、「AI がまとめた」は頼んで作った資料です。自分で書くなら「＋ 資料を書く」。',
        host
          ? '「直す」で書き換えられます。保存すると共有の写しに入り、手元で取り込むと AI が受け取ります。'
          : '「直す」で書き換えられます。保存すると AI が読み直します。',
        '図は「拡大」で画面いっぱいに。ドラッグ・ホイール・ピンチで動かせます。',
        '「まとめ」の「図」では、論点と章のつながりを見られます。',
      ],
    },
    {
      title: '「点検」とベル',
      items: [
        '「きょう」の「点検」は、古いかもしれないものの一覧です。AI が次に直すので、押すものはありません。',
        host
          ? 'ベルには「AI から」と「最近の変化」が届きます。'
          : 'ベルには「AI から」と「最近の変化」が届きます。音と通知も、ベルの中で選べます。',
      ],
    },
  ];
}

function Part({ id, title, children }: { readonly id: string; readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="help-part" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

function Rows({ rows }: { readonly rows: readonly Row[] }) {
  return (
    <dl className="help-rows">
      {rows.map((r) => (
        <div key={r.when}>
          <dt>{r.when}</dt>
          <dd>
            {r.say ? (
              <span className="help-say">
                <span className="say">『{r.say}』</span>
                <CopyButton text={r.say} label="コピー" name={`『${r.say}』をコピー`} />
              </span>
            ) : null}
            {r.does ? <span>{r.does}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Words({ words }: { readonly words: readonly Word[] }) {
  return (
    <dl className="word-list">
      {words.map((w) => (
        <div key={w.term}>
          <dt>{w.term}</dt>
          <dd>{w.means}</dd>
        </div>
      ))}
    </dl>
  );
}

export function HelpDialog({ onClose }: { readonly onClose: () => void }) {
  const host = useHost();
  return (
    <Dialog title="使い方" variant="sheet" dismissOutside onClose={onClose}>
      <Part id="help-steps" title="やることは 3 つ">
        {host ? <p className="small muted">この画面は、手元の ronten がチームに共有した写しです。</p> : null}
        <ol className="help-steps">
          {(host ? HOST_STEPS : STEPS).map((s) => (
            <li key={s.name}>
              <strong>{s.name}</strong>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
        <p className="small muted">
          AI が出すのは、いつも「案」です。決まるのは、あなたが押したものだけ。決めたことは「まとめ」に並びます。
        </p>
      </Part>
      <Part id="help-wants" title="したいこと">
        {host ? null : (
          <p className="small muted">『』の言葉は、「AI に聞く」に書くか、エージェントの会話で言います。</p>
        )}
        <Rows rows={host ? [LOST, CALL, EXPORT] : WANTS} />
      </Part>
      <Part id="help-troubles" title="困ったとき">
        <Rows rows={host ? [UNDO, RESTORE, UNKNOWN] : TROUBLES} />
      </Part>
      <Part id="help-words" title="言葉">
        <Words words={WORDS} />
        <details className="fold">
          <summary>ほかの言葉</summary>
          <Words words={MORE_WORDS} />
        </details>
      </Part>
      <Part id="help-screens" title="画面の見方">
        {screens(host).map((s) => (
          <details key={s.title} className="fold">
            <summary>{s.title}</summary>
            <ul className="help-list">
              {s.items.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </details>
        ))}
      </Part>
    </Dialog>
  );
}
