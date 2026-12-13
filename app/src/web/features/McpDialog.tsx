// MCP（host だけ。ヘッダの「共有」の重ね表示から開くシート）：AI のエージェントがこのホストの `/mcp` につなぐための API キー。
// シート：接続先の URL・キーの一覧（名前・権限・期限・最後に使った・作った・「削除…」）・接続の設定（エージェントを選ぶ → コピーできる例）・
// 使えるツール（畳む）。キーを作るのは真ん中のダイアログ（名前・権限・期限 → 作ると、そのダイアログが 1 回だけの表示に切り替わる）。
// 削除は確かめのダイアログ（store.ask）。作ったキーの秘密は、そのダイアログの state にだけ持ち、閉じたら捨てる（localStorage・URL・ログに残さない）。
// キーを写さずに閉じようとしたら確かめる。キー入りの設定の例は、作った直後のダイアログだけ（シートの例は `<キー>` の印）。
import { TriangleAlert } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { z } from 'zod';
import { API_KEYS_MAX } from '../../shared/host/keys';
import type { HostKey, KeyScope } from '../../shared/host/wire';
import { createHostKeysApi, type HostKeysApi } from '../api';
import { useRontenStore } from '../context';
import { requiredText } from '../form';
import {
  DEFAULT_EXPIRY,
  dateRange,
  EXPIRY_CHOICES,
  type ExpiryChoice,
  expiresAtOf,
  expiryText,
  isExpired,
} from '../mcpKeys';
import { DEFAULT_AGENT, MCP_AGENTS, type McpAgent, setupBlocks } from '../mcpSetup';
import { formatWhen } from '../when';
import { CopyButton } from './Copy';
import { Dialog } from './Dialog';
import { Field, FieldGroup, FormError, useForm } from './Field';

const SCOPES: readonly { readonly scope: KeyScope; readonly label: string; readonly note: string }[] = [
  { scope: 'read', label: '読むだけ', note: '要約・論点・要件定義書・資料などを読みます。' },
  {
    scope: 'write',
    label: '書ける',
    note: '読むことに加えて、AI の案（論点・解説・下書き・決定と結論の案など）を書けます。確定・却下はできません。',
  },
];
const SCOPE_LABEL: Readonly<Record<KeyScope, string>> = { read: '読むだけ', write: '書ける' };

export function McpDialog({ onClose }: { readonly onClose: () => void }) {
  const store = useRontenStore();
  const [api] = useState(createHostKeysApi);
  const [keys, setKeys] = useState<readonly HostKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const url = `${location.origin}/mcp`;

  const load = async () => {
    setLoadError(null);
    const r = await api.list();
    if (r.ok) setKeys(r.value);
    else setLoadError(r.error);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いたときに 1 回だけ読む
  useEffect(() => {
    void load();
  }, []);

  const remove = async (k: HostKey) => {
    const sure = await store.getState().ask({
      title: 'API キーを削除しますか？',
      lines: [
        `「${k.name}」を削除します。このキーはすぐ使えなくなり、このキーでつないでいる AI は接続できなくなります。`,
        '元に戻せません（要るなら、作り直します）。',
      ],
      ok: '削除する',
      danger: true,
    });
    if (!sure.ok) return;
    const r = await api.remove(k.id);
    if (r.ok) setKeys((now) => (now ?? []).filter((x) => x.id !== k.id));
    else setLoadError(r.error);
  };

  const full = keys !== null && keys.length >= API_KEYS_MAX;
  return (
    <>
      <Dialog title="MCP（AI のエージェントをつなぐ）" variant="sheet" onClose={onClose}>
        <div className="mcp">
          <p className="small muted">
            AI のエージェント（MCP に対応したもの）が、この共有の写しを読み、AI の案を書くための API キーです。
          </p>
          <div className="mcp-url">
            <span className="small muted">接続先</span>
            <code className="mcp-inline">{url}</code>
            <CopyButton text={url} label="URL をコピー" name="接続先の URL をコピー" />
          </div>

          <section className="part" aria-label="API キー">
            <div className="mcp-head">
              <h3 className="part-h">
                API キー
                {keys ? (
                  <span className="num muted">
                    {keys.length} / {API_KEYS_MAX}
                  </span>
                ) : null}
              </h3>
              <button
                type="button"
                className="btn primary compact"
                disabled={keys === null || full}
                onClick={() => setCreating(true)}
              >
                API キーを作る
              </button>
            </div>
            {full ? (
              <p className="small muted">{API_KEYS_MAX} 個まで作れます。使わないキーを削除してから作ってください。</p>
            ) : null}
            {loadError ? (
              <div className="mcp-error" role="alert">
                <p className="warn-text small">{loadError}</p>
                <button type="button" className="btn second compact" onClick={() => void load()}>
                  読み直す
                </button>
              </div>
            ) : null}
            {keys === null ? (
              loadError ? null : (
                <p className="small muted">読み込んでいます…</p>
              )
            ) : keys.length === 0 ? (
              <p className="mcp-empty small muted">まだ API キーはありません。「API キーを作る」で作ります。</p>
            ) : (
              <ul className="plain-list mcp-keys">
                {keys.map((k) => (
                  <KeyRow key={k.id} item={k} onDelete={() => void remove(k)} />
                ))}
              </ul>
            )}
          </section>

          <section className="part" aria-label="接続の設定">
            <h3 className="part-h">接続の設定</h3>
            <p className="small muted">
              使うエージェントを選ぶと、このホストの URL を入れた例が出ます。「&lt;キー&gt;」には、作ったときに表示した
              API キーを入れます。ronten で接続を確かめたのは omp だけです。
            </p>
            <AgentSetup url={url} />
          </section>

          <details className="fold mcp-tools">
            <summary>使えるツール</summary>
            <ToolsNote />
          </details>
        </div>
      </Dialog>
      {creating ? (
        <CreateKeyDialog
          api={api}
          url={url}
          onCreated={(made) => setKeys((now) => [...(now ?? []), made])}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}

function KeyRow({ item, onDelete }: { readonly item: HostKey; readonly onDelete: () => void }) {
  const now = new Date();
  const expired = isExpired(item, now);
  return (
    <li className="mcp-key" data-expired={expired || undefined}>
      <div className="mcp-key-main">
        <p className="mcp-key-head">
          <span className="mcp-key-name">{item.name}</span>
          <span className="tag">{SCOPE_LABEL[item.scope]}</span>
          {expired ? <span className="tag mcp-expired">期限切れ</span> : null}
        </p>
        <p className="small muted mcp-meta">
          <span>期限：{expiryText(item, now)}</span>
          <span>最後に使った：{item.lastUsedAt === null ? 'まだ' : formatWhen(item.lastUsedAt, now)}</span>
          <span>作った：{formatWhen(item.createdAt, now)}</span>
          <code className="mcp-prefix">{item.prefix}…</code>
        </p>
      </div>
      <button type="button" className="btn quiet compact" aria-label={`「${item.name}」を削除`} onClick={onDelete}>
        削除…
      </button>
    </li>
  );
}

/** 作った直後のキー（秘密はこのダイアログの state にだけ） */
interface Issued {
  readonly key: HostKey;
  readonly secret: string;
}

/** キーを作るダイアログ：名前・権限・期限 → 作ると、同じダイアログが 1 回だけの表示（キーとキー入りの接続の設定）に切り替わる */
function CreateKeyDialog({
  api,
  url,
  onCreated,
  onClose,
}: {
  readonly api: HostKeysApi;
  readonly url: string;
  readonly onCreated: (key: HostKey) => void;
  readonly onClose: () => void;
}) {
  const store = useRontenStore();
  const [name, setName] = useState('');
  const [issued, setIssued] = useState<Issued | null>(null);
  const [copied, setCopied] = useState(false);
  const guard = async (): Promise<boolean> => {
    if (issued) {
      if (copied) return true;
      const sure = await store.getState().ask({
        title: 'キーを写さずに閉じますか？',
        lines: ['閉じると、この API キーは二度と表示されません。なくしたときは、削除して作り直します。'],
        ok: '閉じる',
        danger: true,
      });
      return sure.ok;
    }
    if (name.trim() === '') return true;
    const sure = await store.getState().ask({
      title: '作るのをやめますか？',
      lines: ['書いた名前・選んだ権限と期限は残りません。'],
      ok: 'やめる',
    });
    return sure.ok;
  };
  return (
    <Dialog
      title={issued ? `API キー「${issued.key.name}」を作りました` : 'API キーを作る'}
      variant={issued ? 'center' : 'confirm'}
      onClose={onClose}
      guard={guard}
    >
      {issued ? (
        <IssuedKey
          issued={issued}
          url={url}
          onCopied={() => setCopied(true)}
          onDone={() =>
            void guard().then((ok) => {
              if (ok) onClose();
            })
          }
        />
      ) : (
        <KeyForm
          api={api}
          name={name}
          onName={setName}
          onCancel={() =>
            void guard().then((ok) => {
              if (ok) onClose();
            })
          }
          onCreated={(key, secret) => {
            onCreated(key);
            setIssued({ key, secret });
          }}
        />
      )}
    </Dialog>
  );
}

/** キーを作るフォームの検査（zod）：名前（80 字まで。ホストの検査と同じ）・日付を選ぶなら、その日（きょうから 10 年） */
const keyForm = z
  .object({ name: requiredText('名前', 80), expiry: z.custom<ExpiryChoice>(), date: z.string() })
  .transform((v, ctx) => {
    const at = expiresAtOf(v.expiry, v.date, new Date());
    if (!at.ok) {
      ctx.addIssue({ code: 'custom', path: ['date'], message: at.error });
      return z.NEVER;
    }
    return { name: v.name, expiresAt: at.value };
  });

function KeyForm({
  api,
  name,
  onName,
  onCancel,
  onCreated,
}: {
  readonly api: HostKeysApi;
  readonly name: string;
  readonly onName: (name: string) => void;
  readonly onCancel: () => void;
  readonly onCreated: (key: HostKey, secret: string) => void;
}) {
  const id = useId();
  const [scope, setScope] = useState<KeyScope>('read');
  const [expiry, setExpiry] = useState<ExpiryChoice>(DEFAULT_EXPIRY);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm(keyForm, { name, expiry, date });
  const now = new Date();
  const range = dateRange(now);
  const until = expiresAtOf(expiry, date, now);
  const expiryNote =
    expiry === 'none'
      ? '期限はありません。使わなくなったら削除してください。'
      : expiry === 'date'
        ? until.ok && until.value !== null
          ? `${formatWhen(until.value, now)} まで使えます（その日の終わりまで）。`
          : 'その日の終わりまで使えます。'
        : until.ok && until.value !== null
          ? `${formatWhen(until.value, now)} まで使えます。`
          : '';
  return (
    <form
      ref={form.ref}
      className="mcp-form"
      noValidate
      onSubmit={form.onSubmit((v) => {
        if (busy) return;
        setBusy(true);
        setError(null);
        void api.create({ name: v.name, scope, expiresAt: v.expiresAt }).then((r) => {
          setBusy(false);
          if (r.ok) onCreated(r.value.key, r.value.secret);
          else setError(r.error);
        });
      })}
    >
      <p className="small muted">作ると、キーを 1 回だけ表示します。</p>
      <Field label="名前" hint="見分けるため。書いた案の「だれ」になります" error={form.errors.name}>
        {(c) => (
          <input
            {...c}
            value={name}
            autoComplete="off"
            placeholder="例：Claude Code（自分の PC）"
            // biome-ignore lint/a11y/noAutofocus: 開いたダイアログの最初の欄
            autoFocus
            onChange={(e) => onName(e.target.value)}
          />
        )}
      </Field>
      <FieldGroup legend="権限" error={undefined}>
        <div className="mcp-choices">
          {SCOPES.map((s) => (
            <label key={s.scope} className="mcp-choice">
              <input type="radio" name={`${id}-scope`} checked={scope === s.scope} onChange={() => setScope(s.scope)} />
              <span className="mcp-choice-text">
                <strong>{s.label}</strong>
                <span className="small muted">{s.note}</span>
              </span>
            </label>
          ))}
        </div>
      </FieldGroup>
      <FieldGroup legend="期限" error={undefined}>
        <div className="chips">
          {EXPIRY_CHOICES.map((c) => (
            <button
              key={c.value}
              type="button"
              className="chip"
              aria-pressed={expiry === c.value}
              onClick={() => setExpiry(c.value)}
            >
              {c.label}
            </button>
          ))}
        </div>
        {expiry === 'date' ? (
          <Field label="期限の日" error={form.errors.date} className="mcp-date">
            {(c) => (
              <input
                {...c}
                type="date"
                value={date}
                min={range.min}
                max={range.max}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        {expiryNote === '' ? null : <p className="field-hint">{expiryNote}</p>}
      </FieldGroup>
      <FormError error={error} />
      <div className="ask-actions">
        <button type="button" className="btn quiet" onClick={onCancel}>
          やめる
        </button>
        <button type="submit" className="btn primary" aria-busy={busy}>
          作る
        </button>
      </div>
    </form>
  );
}

/** 作ったキー：今だけ見せる（キーと、キー入りの接続の設定）。閉じたら二度と出ない */
function IssuedKey({
  issued,
  url,
  onCopied,
  onDone,
}: {
  readonly issued: Issued;
  readonly url: string;
  readonly onCopied: () => void;
  readonly onDone: () => void;
}) {
  return (
    <div className="mcp-issued">
      <p className="mcp-banner" role="note">
        <TriangleAlert className="ic-s" aria-hidden="true" />
        <span>
          <strong>このキーは、いま 1 回だけ表示します。閉じると、二度と表示できません。</strong>
          キーを知っている人は、このキーの権限（{SCOPE_LABEL[issued.key.scope]}
          ）で共有の写しを使えます。チャット・コミットするファイル・共有の場所に貼らないでください。
        </span>
      </p>
      <div className="mcp-secret-row">
        <code className="mcp-secret">{issued.secret}</code>
        <CopyButton text={issued.secret} label="キーをコピー" className="btn primary compact" onCopied={onCopied} />
      </div>
      <section className="mcp-issued-setup" aria-label="接続の設定（このキー）">
        <h3 className="part-h">接続の設定（このキー入り）</h3>
        <p className="small muted">キー入りの例は、いまだけ表示します。</p>
        <AgentSetup url={url} secret={issued.secret} onCopied={onCopied} />
      </section>
      <div className="ask-actions">
        <button type="button" className="btn second" onClick={onDone}>
          閉じる
        </button>
      </div>
    </div>
  );
}

/** エージェントを選ぶ → その手順（環境変数・追加のコマンド・設定ファイルの例。どれもコピーできる）。secret を渡すとキー入り */
function AgentSetup({
  url,
  secret,
  onCopied,
}: {
  readonly url: string;
  readonly secret?: string;
  readonly onCopied?: () => void;
}) {
  const [picked, setPicked] = useState(DEFAULT_AGENT);
  const agent = MCP_AGENTS.find((a) => a.id === picked) ?? MCP_AGENTS[0];
  return (
    <div className="mcp-setup">
      <fieldset className="chips">
        <legend className="sr-only">エージェント</legend>
        {MCP_AGENTS.map((a) => (
          <button
            key={a.id}
            type="button"
            className="chip"
            aria-pressed={a.id === agent?.id}
            onClick={() => setPicked(a.id)}
          >
            {a.label}
          </button>
        ))}
      </fieldset>
      {agent ? <AgentSteps agent={agent} url={url} secret={secret} onCopied={onCopied} /> : null}
    </div>
  );
}

function AgentSteps({
  agent,
  url,
  secret,
  onCopied,
}: {
  readonly agent: McpAgent;
  readonly url: string;
  readonly secret: string | undefined;
  readonly onCopied: (() => void) | undefined;
}) {
  return (
    <section className="mcp-steps" aria-label={`${agent.name} の設定`}>
      {setupBlocks(agent, url, secret).map((b) => (
        <div key={b.title} className="mcp-block">
          <div className="mcp-block-head">
            <h4>{b.title}</h4>
            <CopyButton
              text={b.text}
              label="コピー"
              name={`${agent.name}：「${b.title}」をコピー`}
              onCopied={secret !== undefined && b.text.includes(secret) ? onCopied : undefined}
            />
          </div>
          <pre className="mcp-code">
            <code>{b.text}</code>
          </pre>
          {b.hint ? <p className="field-hint">{b.hint}</p> : null}
        </div>
      ))}
      <p className="small muted mcp-where">
        置き場：ユーザー全体 <code className="mcp-inline">{agent.where.user}</code>／プロジェクト{' '}
        <code className="mcp-inline">{agent.where.project}</code>
      </p>
      <ul className="small muted mcp-notes">
        {agent.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </section>
  );
}

function ToolsNote() {
  return (
    <ul className="small mcp-notes">
      <li>
        <strong>読むだけ</strong>：ronten_digest（要約。最初に読む）・ronten_pull（この画面で人がしたこと）・
        ronten_list_issues・ronten_find・ronten_show・ronten_report（要件定義書）・ronten_read_material・ronten_status・
        ronten_check
      </li>
      <li>
        <strong>書ける</strong>：それに加えて ronten_apply（AI
        の案を共有の写しに書く）。書いたものはこの画面にすぐ出て、手元で host pull すると手元に入ります。
      </li>
      <li>確定・却下・取り消し・人の発言・メモなど、人が決める操作は MCP にはありません（決めるのは人です）。</li>
      <li>1 つのキーで 1 分に 120 回まで。Cloudflare Access のときは、/mcp を Access の対象から外します。</li>
    </ul>
  );
}
