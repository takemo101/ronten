// スレッドのやり取り（チャット）：日付の区切り・自分の側（あなた・社内）は右・客先とだれか分からない人は左の吹き出し・
// 発言者の頭文字の印（立場の色）・続けて同じ人の発言は 1 つにまとめる（名前と所属・役割・決裁者の札は最初の 1 回）・
// 時刻は吹き出しの横に小さく・「…」（資料を添付・この発言について AI に聞く（live だけ）・直す（人が入れたもの）・削除）も横に・
// 添付された資料のカードと決定のカードは発言の吹き出しの下・
// 資料の読む画面から開いた発言は目立たせる・AI の解説は真ん中の点線のカード・
// 送る文の下書き（コピー・「送った」：記録の欄で、自分の側の発言として記録する（say の draft））・
// 人のメモ（付箋のカード。「メモ」の札・時刻・「…」で直す・削除）。削除したものはここに出さない（一覧の下端の「削除したもの」から戻す）。
// AI への問いと答えは「AI に聞く」の欄で見る（ここには出さない）。
// 常設の入力は置かない（チャット風の入力は AI に聞く欄だけ）。ログの最後の控えめな「＋ 発言を記録」から、記録のカードの形のフォーム
// （だれの発言（必須）・日付・本文。相手には送られない）で、会議・電話で言われたことを残す（say）。
import { ExternalLink, MoreHorizontal, Plus } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { PersonId, ThreadId } from '../../shared/ids';
import { clip } from '../../shared/labels';
import type { View, ViewDecision, ViewMaterial, ViewMessage, ViewPerson, ViewThread } from '../../shared/model';
import { chatMessages, ownPeople, runsOf, sentDraftMessage } from '../chat';
import { useAiReach, useCanAct, useRonten, useRontenStore } from '../context';
import { chosen, optionalDate, requiredText } from '../form';
import { enterKeyHint } from '../keyHint';
import { attachedByMessage } from '../materials';
import { personOf, sideOf, withText } from '../names';
import { byDay, dateKey, dayKey, formatClock, formatSaid } from '../when';
import { AiText } from './AiText';
import { AttachDialog, AttachedMaterials } from './Attachments';
import { CopyButton } from './Copy';
import { DecisionCard } from './Decision';
import { Dialog } from './Dialog';
import { Field, useForm } from './Field';
import { useLinkChoice } from './LinkCopy';
import { Crumb, Who } from './Marks';
import { Menu } from './Menu';

/** 吹き出しの横の時刻：日付だけの発言は出さない（日付の区切りで分かる） */
const clockOf = (at: string | null): string | null =>
  at === null || /^\d{4}-\d{2}-\d{2}$/u.test(at) ? null : formatClock(at);

/** スレッドのやり取り（日付の区切り・まとまり・決定のカード） */
export function ChatLog({
  view,
  thread: t,
  byMessage,
  primary,
}: {
  readonly view: View;
  readonly thread: ViewThread;
  /** 発言を根拠にした決定（発言の ID ごと） */
  readonly byMessage: ReadonlyMap<string, readonly ViewDecision[]>;
  /** 「決定にする」を主ボタンにする決定 */
  readonly primary: string | null;
}) {
  const focus = useRonten((s) => s.focus);
  const list = chatMessages(t);
  if (list.length === 0) return <p className="muted small chat-empty">まだ発言がありません。</p>;
  const attached = attachedByMessage(view);
  return (
    <>
      {/* 日付の区切り：時刻の無いもの（AI の下書き・解説など）は ronten に入った時刻で。並びは view のまま（見出しは日が変わったときだけ） */}
      {byDay(list, (m) => m.at ?? m.created, new Date()).map((d, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 並びと日付の区切りが食い違うと、同じ日が離れて 2 度出ることがあるので、並びの位置で区別する
        <section key={`${d.day}:${n}`} className="chat-day" aria-label={d.day}>
          <p className="day-sep">
            <span>{d.day}</span>
          </p>
          {runsOf(d.list).map((run) =>
            run.kind === 'said' ? (
              <SaidGroup
                key={run.list[0]?.id}
                view={view}
                list={run.list}
                byMessage={byMessage}
                attached={attached}
                primary={primary}
              />
            ) : (
              <div
                key={run.message.id}
                className="log-item"
                data-message={run.message.id}
                data-focus={run.message.id === focus ? '' : undefined}
              >
                <OtherMessage view={view} thread={t} message={run.message} />
              </div>
            ),
          )}
        </section>
      ))}
    </>
  );
}

/**
 * 同じ人の続けての発言：頭文字の印・名前と所属・役割・決裁者（最初の 1 回）・吹き出し（横に時刻と「…」）・添付された資料のカード・
 * 決定のカード
 */
function SaidGroup({
  view,
  list,
  byMessage,
  attached,
  primary,
}: {
  readonly view: View;
  readonly list: readonly ViewMessage[];
  readonly byMessage: ReadonlyMap<string, readonly ViewDecision[]>;
  /** 発言に添付された資料（発言の ID ごと） */
  readonly attached: ReadonlyMap<string, readonly ViewMaterial[]>;
  readonly primary: string | null;
}) {
  const store = useRontenStore();
  const focus = useRonten((s) => s.focus);
  const askable = useAiReach() === 'ask';
  const [attaching, setAttaching] = useState<ViewMessage | null>(null);
  const first = list[0];
  if (!first) return null;
  const person = personOf(view, first.by);
  const side = sideOf(person);
  const name = person?.name ?? first.name ?? 'だれか分からない人';
  const role = person ? [person.org, person.role].filter((s) => s !== '').join('・') : '';
  // 自分の側（あなた・社内）は右に寄せる
  const own = side === 'me' || side === 'us';
  return (
    <div className="said" data-side={side} data-own={own ? '' : undefined}>
      <span className="avatar" data-side={side} aria-hidden="true" title={name}>
        {[...name][0] ?? '?'}
      </span>
      <div className="said-body">
        <p className="said-head">
          <Who view={view} by={first.by} name={first.name} />
          {role === '' ? null : <span className="who-role">{role}</span>}
          {person?.decider ? <span className="decider">決裁者</span> : null}
        </p>
        {list.map((m) => (
          <div key={m.id} className="said-item" data-message={m.id} data-focus={m.id === focus ? '' : undefined}>
            <div className="bubble-row">
              <article className="bubble" aria-label={`${name}の発言`} title={m.id}>
                <p className="pre">{m.text}</p>
                {m.evidence ? (
                  <p className="src small">
                    出どころ：{m.evidence.path}
                    {m.evidence.lines
                      ? m.evidence.lines[0] === m.evidence.lines[1]
                        ? `（${m.evidence.lines[0]} 行目）`
                        : `（${m.evidence.lines[0]}〜${m.evidence.lines[1]} 行目）`
                      : ''}
                    {m.evidence.outdated ? <span className="warn-text">・資料の今の版にこの文がありません</span> : null}
                  </p>
                ) : null}
              </article>
              <span className="bubble-meta">
                {clockOf(m.at) ? (
                  <time className="num" dateTime={m.at ?? undefined}>
                    {clockOf(m.at)}
                  </time>
                ) : null}
                {m.author === 'human' ? <span title="画面で足した発言">画面で足した</span> : null}
                {m.url ? (
                  <a className="src-link" href={m.url} target="_blank" rel="noopener noreferrer">
                    原文 <ExternalLink className="ic-s" aria-hidden="true" />
                  </a>
                ) : null}
                <MessageMenu
                  message={m}
                  label="発言の操作"
                  onAttach={() => setAttaching(m)}
                  onAsk={askable ? () => store.getState().askAbout(m.id) : undefined}
                />
              </span>
            </div>
            <AttachedMaterials view={view} message={m} list={attached.get(m.id) ?? []} />
            {(byMessage.get(m.id) ?? []).map((d) => (
              <div key={d.id} className="bubble-dec">
                <DecisionCard view={view} decision={d} primary={d.id === primary} />
              </div>
            ))}
          </div>
        ))}
      </div>
      {attaching ? <AttachDialog view={view} message={attaching} onClose={() => setAttaching(null)} /> : null}
    </div>
  );
}

/** 解説（真ん中の点線のカード）・送る文の下書き・メモ */
function OtherMessage({
  view,
  thread,
  message: m,
}: {
  readonly view: View;
  readonly thread: ViewThread;
  readonly message: ViewMessage;
}) {
  if (m.kind === 'draft') return <DraftCard view={view} thread={thread} message={m} />;
  if (m.kind === 'memo') return <MemoCard message={m} />;
  return (
    <article className="ai-note-card" aria-label="AI の解説" title={m.id}>
      <p className="ai-note-head">
        <Who view={view} by={null} ai />
        <span>解説</span>
      </p>
      <AiText view={view} text={m.text} />
    </article>
  );
}

/** 人のメモ（付箋のカード）：「メモ」の札・書いた時刻・「…」で直す・削除。AI には送らない覚え書き */
export function MemoCard({ message: m }: { readonly message: ViewMessage }) {
  return (
    <article className="memo-card" aria-label="メモ">
      <p className="memo-head">
        <span className="memo-tag">メモ</span>
        {m.at ? (
          <time className="num" dateTime={m.at}>
            {formatSaid(m.at, new Date())}
          </time>
        ) : null}
        <span className="grow" />
        <MessageMenu message={m} label="メモの操作" />
      </p>
      <p className="pre">{m.text}</p>
    </article>
  );
}

/**
 * 発言・メモの「…」：資料を添付（発言だけ。onAttach を渡したとき）・この発言について AI に聞く（onAsk を渡したとき）・
 * 直す（人が入れたものだけ）・削除（元に戻せる）
 */
function MessageMenu({
  message,
  label,
  onAttach,
  onAsk,
}: {
  readonly message: ViewMessage;
  readonly label: string;
  readonly onAttach?: (() => void) | undefined;
  readonly onAsk?: (() => void) | undefined;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const [editing, setEditing] = useState(false);
  const link = useLinkChoice(message);
  if (!can) return null;
  const memo = message.kind === 'memo';
  const remove = {
    key: 'delete',
    label: '削除',
    onSelect: async () => {
      const sure = await store.getState().ask({
        title: memo ? 'メモを削除しますか？' : '発言を削除しますか？',
        lines: [`「${clip(message.text, 60)}」を削除します。`, '「削除したもの」から戻せます。'],
        ok: '削除する',
        danger: true,
      });
      if (!sure.ok) return;
      void store
        .getState()
        .act(
          { op: 'delete_message', message: message.id, reason: null },
          { text: '削除しました', about: message.text, ops: [{ op: 'restore_message', message: message.id }] },
        );
    },
  };
  return (
    <>
      <Menu
        label={label}
        className="icon-btn small-icon"
        button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
        choices={[
          ...(onAttach ? [{ key: 'attach', label: '資料を添付', onSelect: onAttach }] : []),
          ...link,
          ...(onAsk ? [{ key: 'ask', label: 'この発言について AI に聞く', onSelect: onAsk }] : []),
          // 直せるのは画面で入れた発言とメモだけ（取り込んだ発言・AI のもの・問いは直さない）
          ...(message.author === 'human' && (message.kind === 'said' || message.kind === 'memo')
            ? [{ key: 'edit', label: '直す', onSelect: () => setEditing(true) }]
            : []),
          remove,
        ]}
      />
      {editing ? <MessageDialog message={message} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

const messageForm = z.object({ text: requiredText('本文'), at: optionalDate });
const recordForm = z.object({ by: chosen<PersonId>('だれの発言か'), at: optionalDate, text: requiredText('本文') });

/** 人が入れた発言・メモを直す（本文。発言は日付も） */
function MessageDialog({ message: m, onClose }: { readonly message: ViewMessage; readonly onClose: () => void }) {
  const store = useRontenStore();
  const pending = useRonten((s) => s.pending > 0);
  const [text, setText] = useState(m.text);
  const day = m.at === null ? '' : dayKey(m.at);
  const [at, setAt] = useState(day);
  const said = m.kind === 'said';
  const name = said ? '発言を直す' : 'メモを直す';
  const form = useForm(messageForm, { text, at });
  const save = async (v: z.infer<typeof messageForm>) => {
    if (pending) return;
    // 日付を変えたときだけ送る（時刻つきの発言の時刻を、日付だけにしない）
    const moved = said && v.at !== null && v.at !== day ? { at: v.at } : {};
    if (await store.getState().run({ op: 'edit_message', message: m.id, text: v.text, ...moved })) onClose();
  };
  return (
    <Dialog title={name} onClose={onClose}>
      <form
        ref={form.ref}
        className="sub-form"
        aria-label={name}
        noValidate
        onSubmit={form.onSubmit((v) => void save(v))}
      >
        {said ? (
          <Field label="日付" error={form.errors.at}>
            {(c) => <input {...c} type="date" value={at} onChange={(e) => setAt(e.target.value)} />}
          </Field>
        ) : null}
        <Field label="本文" error={form.errors.text}>
          {(c) => <textarea {...c} rows={4} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <div className="actions">
          <button type="submit" className="btn primary" aria-busy={pending}>
            直す
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * 送る文の下書き：宛先・本文（文字のまま）・コピー・「送った」。きょうでは頭にパンくず。送ったもの（done）は薄く「送った」の印。
 * 「送った」は、カードの中に記録の欄（本文は下書きの文で直せる・日付は今日・だれの発言は自分の側の人で既定はあなた）。
 * 記録すると say（draft つき）。「元に戻す」はその発言を削除する。
 * 欄の本文は、開いたときの下書きの文。開いている間に AI が下書きを直したら知らせ、入れ替えるのは人（書きかけ・もう送った文を消さない）
 */
export function DraftCard({
  view,
  thread,
  message: m,
  context = false,
}: {
  readonly view: View;
  readonly thread: ViewThread | null;
  readonly message: ViewMessage;
  readonly context?: boolean;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const [sending, setSending] = useState(false);
  const [text, setText] = useState('');
  /** 欄に入れた下書きの文（今の下書きと違えば、開いている間に直された） */
  const [taken, setTaken] = useState('');
  const t = thread ?? view.threads.find((x) => x.id === m.thread) ?? null;
  const to = t ? withText(view, t) : '';
  const ours = ownPeople(view);
  const close = () => setSending(false);
  const take = () => {
    setText(m.text);
    setTaken(m.text);
  };
  const record = async (by: PersonId, at: string, body: string): Promise<boolean> => {
    if (!t) return false;
    const done = await store
      .getState()
      .act({ op: 'say', thread: t.id, by, text: body, ...(at === '' ? {} : { at }), draft: m.id }, (v) => {
        const said = sentDraftMessage(v, t.id, m.id);
        return said
          ? {
              text: '送ったとして記録しました',
              about: body,
              ops: [{ op: 'delete_message', message: said.id, reason: null }],
            }
          : null;
      });
    if (done) close();
    return done;
  };
  return (
    <article className="draft" data-done={m.done ? '' : undefined} aria-label="送る文の下書き" title={m.id}>
      {context ? <Crumb view={view} issue={t?.issue ?? m.issue} thread={t?.id ?? null} /> : null}
      <p className="ai-note-head">
        <Who view={view} by={null} ai />
        <span>送る文の下書き</span>
        {m.done ? <span className="draft-sent">送った</span> : null}
        {to === '' ? null : <span>宛先：{to}</span>}
      </p>
      {/* 記録の欄を開いている間は、本文は欄の中（直せる）だけに出す */}
      {sending && !m.done ? null : <div className="draft-body pre">{m.text}</div>}
      {m.done ? null : sending ? (
        <RecordForm
          title="送ったとして記録"
          note="相手に送った文を、自分の側の発言としてこのスレッドに記録します"
          people={ours}
          initialBy={ours.find((p) => p.side === 'me')?.id ?? ''}
          text={text}
          onText={setText}
          notice={
            taken === m.text ? null : (
              <div className="record-notice small" role="status">
                <span>欄を開いたあとに、AI が下書きを直しました。</span>
                <button type="button" className="btn quiet compact" onClick={take}>
                  直した文に入れ替える
                </button>
              </div>
            )
          }
          placeholder="送った文"
          submit="送ったとして記録"
          focus="text"
          stampToday
          onRecord={record}
          onCancel={close}
        />
      ) : (
        <div className="actions">
          <CopyButton text={m.text} label="コピー" name="下書きをコピー" />
          {can && t ? (
            <button
              type="button"
              className="btn quiet compact"
              title="相手に送った：自分の側の発言として記録する"
              onClick={() => {
                take();
                setSending(true);
              }}
            >
              送った
            </button>
          ) : null}
          <span className="small muted">相手の道具に貼って送ると、次の取り込みでこのスレッドに入ります</span>
        </div>
      )}
    </article>
  );
}

/**
 * 発言を記録する（ログの最後）：普段は控えめな「＋ 発言を記録」だけ。押すと記録のカードの形のフォーム（だれの発言（必須）・日付（今日）・
 * 本文。相手には送られない）。「記録する」（⌘/Ctrl+Enter でも）で say。書きかけはスレッドごとに覚え、書きかけがあれば開いて始める
 */
export function SayRecord({ view, thread }: { readonly view: View; readonly thread: ThreadId }) {
  const store = useRontenStore();
  const can = useCanAct();
  const key = `say:${thread}`;
  const [text, setText] = useState(() => store.getState().draftOf(key));
  // 書きかけがあれば開いて始める（フォーカスは動かさない）。押して開いたら、だれの発言を選ぶ欄へ
  const [open, setOpen] = useState<'closed' | 'resumed' | 'clicked'>(text !== '' ? 'resumed' : 'closed');
  if (!can) return null;
  const write = (next: string) => {
    setText(next);
    store.getState().setDraft(key, next);
  };
  const close = () => {
    write('');
    setOpen('closed');
  };
  if (open === 'closed') {
    return (
      <p className="record-open">
        <button type="button" className="btn quiet compact" onClick={() => setOpen('clicked')}>
          <Plus className="ic-s" aria-hidden="true" />
          発言を記録
        </button>
      </p>
    );
  }
  const record = async (by: PersonId, at: string, body: string): Promise<boolean> => {
    const done = await store
      .getState()
      .run({ op: 'say', thread, by, text: body, ...(at === '' ? {} : { at }), draft: null });
    if (done) close();
    return done;
  };
  return (
    <RecordForm
      title="発言を記録"
      note="相手には送られません。会議・電話で言われたことを記録します"
      people={view.people}
      initialBy=""
      text={text}
      onText={write}
      placeholder="言われたこと（会議・電話など）"
      submit="記録する"
      focus={open === 'clicked' ? 'who' : null}
      onRecord={record}
      onCancel={close}
    />
  );
}

/**
 * 記録のカードの形のフォーム（発言を記録・下書きを送ったとして記録で同じ部品）：だれの発言（必須）・日付（今日）・本文・
 * 記録のボタン（⌘/Ctrl+Enter でも）・やめる。開いたとき focus の欄へ（見える所へ送る）。
 * stampToday：日付が今日のままなら、今の時刻つき（ISO）で記録する（送った文は、今送ったので下書きの下に並ぶ）。
 * 発言を記録（会議・電話）は、言われた時刻が分からないので日付だけ
 */
function RecordForm({
  title,
  note,
  people,
  initialBy,
  text,
  onText,
  notice = null,
  placeholder,
  submit,
  focus,
  stampToday = false,
  onRecord,
  onCancel,
}: {
  /** フォームの名前と頭の題 */
  readonly title: string;
  readonly note: string;
  /** だれの発言で選べる人 */
  readonly people: readonly ViewPerson[];
  readonly initialBy: PersonId | '';
  readonly text: string;
  readonly onText: (text: string) => void;
  /** 本文の前に出す知らせ */
  readonly notice?: ReactNode;
  readonly placeholder: string;
  readonly submit: string;
  /** 開いたときにフォーカスする欄（null は動かさない） */
  readonly focus: 'who' | 'text' | null;
  readonly stampToday?: boolean;
  /** 記録する（本文は前後の空白を除いたもの。日付は空なら日付なし）。できたら true */
  readonly onRecord: (by: PersonId, at: string, text: string) => Promise<boolean>;
  readonly onCancel: () => void;
}) {
  const [by, setBy] = useState<PersonId | ''>(initialBy);
  const [today] = useState(() => dateKey(new Date()));
  const [at, setAt] = useState(today);
  const pending = useRonten((s) => s.pending > 0);
  const form = useRef<HTMLFormElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いたときだけ動かす
  useEffect(() => {
    if (focus === null) return;
    form.current?.scrollIntoView({ block: 'nearest' });
    form.current?.querySelector<HTMLElement>(focus === 'who' ? 'select' : 'textarea')?.focus();
  }, []);
  const checked = useForm(recordForm, { by, at, text });
  const record = () =>
    checked.submit((v) => {
      if (pending) return;
      void onRecord(v.by, stampToday && v.at === today ? new Date().toISOString() : (v.at ?? ''), v.text);
    });
  const hint = enterKeyHint('記録');
  return (
    <form
      ref={(el) => {
        form.current = el;
        checked.ref.current = el;
      }}
      className="record-card"
      aria-label={title}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        record();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          record();
        }
      }}
    >
      <p className="record-head">
        <span className="record-title">{title}</span>
        <span className="small muted">{note}</span>
      </p>
      <div className="record-fields">
        <Field label="だれの発言" error={checked.errors.by}>
          {(c) => (
            <select {...c} value={by} onChange={(e) => setBy(people.find((p) => p.id === e.target.value)?.id ?? '')}>
              <option value="">選ぶ</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.org === '' ? '' : `（${p.org}）`}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="日付" hint="省けます" error={checked.errors.at}>
          {(c) => <input {...c} type="date" value={at} onChange={(e) => setAt(e.target.value)} />}
        </Field>
      </div>
      {notice}
      <Field label="本文" error={checked.errors.text}>
        {(c) => (
          <textarea {...c} rows={3} value={text} placeholder={placeholder} onChange={(e) => onText(e.target.value)} />
        )}
      </Field>
      <div className="actions">
        <button type="submit" className="btn second compact" aria-busy={pending}>
          {submit}
        </button>
        <button type="button" className="btn quiet compact" onClick={onCancel}>
          やめる
        </button>
        {hint === '' ? null : <span className="small muted">{hint}</span>}
      </div>
    </form>
  );
}
