// MCP（host だけ。ヘッダの「共有」の重ね表示から開くシート）：AI のエージェントがこのホストの `/mcp` につなぐための API キーの
// 一覧（名前・権限・作った日・期限・最後に使った日・削除）と、キーを足す（名前・権限・期限）、エージェント別の接続の設定（コピーできる）、使えるツール。
// 作ったキーの秘密は、作った応答から、このシートの中で 1 回だけ見せる（state にだけ持つ。閉じたら捨てる。localStorage・URL・ログに残さない）。
// 設定の例にキーの値は入れない（環境変数か `<キー>` の印。mcpSetup.ts）。
import { useEffect, useId, useState } from 'react';
import { API_KEYS_MAX } from '../../shared/host/keys';
import type { HostKey, KeyScope } from '../../shared/host/wire';
import { createHostKeysApi, type HostKeysApi } from '../api';
import {
  DEFAULT_EXPIRY,
  dateRange,
  EXPIRY_CHOICES,
  type ExpiryChoice,
  expiresAtOf,
  expiryText,
  isExpired,
} from '../mcpKeys';
import { DEFAULT_AGENT, MCP_AGENTS, MCP_ENV, type McpAgent, setupBlocks } from '../mcpSetup';
import { formatWhen } from '../when';
import { CopyButton } from './Copy';
import { Dialog } from './Dialog';

const SCOPES: readonly { readonly scope: KeyScope; readonly label: string; readonly note: string }[] = [
  {
    scope: 'read',
    label: '読むだけ',
    note: '要約・論点・要件定義書・資料の本文などを読むだけです。',
  },
  {
    scope: 'write',
    label: '書ける',
    note: '読むことに加えて、AI の案（論点・関連・解説・下書き・決定と結論の案など）を共有の写しに書けます。確定・却下はできません。',
  },
];
const SCOPE_LABEL: Readonly<Record<KeyScope, string>> = { read: '読むだけ', write: '書ける' };

/** 作った直後のキー（秘密はここにだけ） */
interface Issued {
  readonly name: string;
  readonly secret: string;
}

export function McpDialog({ onClose }: { readonly onClose: () => void }) {
  const [api] = useState(createHostKeysApi);
  const [keys, setKeys] = useState<readonly HostKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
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

  const full = keys !== null && keys.length >= API_KEYS_MAX;
  return (
    <Dialog title="MCP（AI のエージェントをつなぐ）" variant="sheet" onClose={onClose}>
      <div className="mcp">
        <p className="small muted">
          AI のエージェント（MCP に対応したもの）が、この共有の写しを読み、AI の案を書くための API
          キーです。キーでは、この画面には入れません。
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
            {adding || issued ? null : (
              <button
                type="button"
                className="btn primary compact"
                disabled={keys === null || full}
                onClick={() => setAdding(true)}
              >
                キーを足す
              </button>
            )}
          </div>
          {full ? (
            <p className="small muted">{API_KEYS_MAX} 個まで作れます。使わないキーを削除してから足してください。</p>
          ) : null}
          {adding ? (
            <KeyForm
              api={api}
              onCancel={() => setAdding(false)}
              onCreated={(made, secret) => {
                setAdding(false);
                setIssued({ name: made.name, secret });
                setKeys((now) => [...(now ?? []), made]);
              }}
            />
          ) : null}
          {issued ? <IssuedKey issued={issued} onDone={() => setIssued(null)} /> : null}
          {loadError ? (
            <div className="mcp-error" role="alert">
              <p className="warn-text small">{loadError}</p>
              <button type="button" className="btn second compact" onClick={() => void load()}>
                読み直す
              </button>
            </div>
          ) : keys === null ? (
            <p className="small muted">読み込んでいます…</p>
          ) : keys.length === 0 ? (
            <p className="small muted">まだ API キーはありません。「キーを足す」で作ります。</p>
          ) : (
            <ul className="plain-list tight mcp-keys">
              {keys.map((k) => (
                <KeyRow
                  key={k.id}
                  item={k}
                  api={api}
                  onDeleted={() => setKeys((now) => (now ?? []).filter((x) => x.id !== k.id))}
                />
              ))}
            </ul>
          )}
        </section>

        <AgentSetup url={url} />
        <ToolsNote />
      </div>
    </Dialog>
  );
}

function KeyForm({
  api,
  onCancel,
  onCreated,
}: {
  readonly api: HostKeysApi;
  readonly onCancel: () => void;
  readonly onCreated: (key: HostKey, secret: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<KeyScope>('read');
  const [expiry, setExpiry] = useState<ExpiryChoice>(DEFAULT_EXPIRY);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();
  const range = dateRange(now);
  const until = expiresAtOf(expiry, date, now);
  const expiryNote =
    expiry === 'none'
      ? '期限はありません。使わなくなったら削除してください。'
      : until.ok && until.value !== null
        ? `${formatWhen(until.value, now)} まで使えます。そのあとは使えなくなります。`
        : '期限の日を選んでください（その日の終わりまで使えます）。';
  return (
    <form
      className="sub-form mcp-form"
      aria-label="API キーを足す"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const trimmed = name.trim();
        if (trimmed === '') return setError('名前を書いてください');
        const at = expiresAtOf(expiry, date, new Date());
        if (!at.ok) return setError(at.error);
        setBusy(true);
        setError(null);
        void api.create({ name: trimmed, scope, expiresAt: at.value }).then((r) => {
          setBusy(false);
          if (r.ok) onCreated(r.value.key, r.value.secret);
          else setError(r.error);
        });
      }}
    >
      <label className="field">
        <span>名前（見分けるため。書いた案の「だれ」になります）</span>
        <input
          value={name}
          maxLength={80}
          autoComplete="off"
          placeholder="例：Claude Code（自分の PC）"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <fieldset className="field">
        <legend>権限</legend>
        <div className="checks">
          {SCOPES.map((s) => (
            <label key={s.scope} className="check">
              <input type="radio" name={`${id}-scope`} checked={scope === s.scope} onChange={() => setScope(s.scope)} />
              {s.label}
            </label>
          ))}
        </div>
        <p className="field-hint">{SCOPES.find((s) => s.scope === scope)?.note}</p>
      </fieldset>
      <fieldset className="field">
        <legend>期限</legend>
        <div className="checks">
          {EXPIRY_CHOICES.map((c) => (
            <label key={c.value} className="check">
              <input
                type="radio"
                name={`${id}-expiry`}
                checked={expiry === c.value}
                onChange={() => setExpiry(c.value)}
              />
              {c.label}
            </label>
          ))}
        </div>
        {expiry === 'date' ? (
          <label className="field mcp-date">
            <span>期限の日（その日の終わりまで）</span>
            <input type="date" value={date} min={range.min} max={range.max} onChange={(e) => setDate(e.target.value)} />
          </label>
        ) : null}
        <p className="field-hint">{expiryNote}</p>
      </fieldset>
      {error ? (
        <p className="warn-text small" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn primary" aria-busy={busy}>
          作る
        </button>
        <button type="button" className="btn quiet" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}

/** 作ったキーの秘密：今だけ見せる。閉じたら二度と出ない */
function IssuedKey({ issued, onDone }: { readonly issued: Issued; readonly onDone: () => void }) {
  return (
    <section className="mcp-issued" aria-label="作ったキー">
      <p className="small">
        <strong>「{issued.name}」のキーを作りました。</strong>
        このキーは今だけ表示します。閉じると、二度と表示できません（なくしたら、削除して作り直します）。
      </p>
      <code className="mcp-secret">{issued.secret}</code>
      <div className="actions">
        <CopyButton text={issued.secret} label="キーをコピー" />
        <button type="button" className="btn quiet compact" onClick={onDone}>
          閉じる
        </button>
      </div>
      <p className="small muted">
        下の「エージェントにつなぐ」の手順で、環境変数（{MCP_ENV}
        ）に入れます。チャット・コミットするファイル・共有の場所に貼らないでください。
      </p>
    </section>
  );
}

function KeyRow({
  item,
  api,
  onDeleted,
}: {
  readonly item: HostKey;
  readonly api: HostKeysApi;
  readonly onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();
  const expired = isExpired(item, now);
  return (
    <li className="mcp-key" data-expired={expired || undefined}>
      <div className="mcp-key-row">
        <div className="mcp-key-main">
          <p className="mcp-key-head">
            <span className="mcp-key-name">{item.name}</span>
            <span className="tag">{SCOPE_LABEL[item.scope]}</span>
            {expired ? <span className="tag mcp-expired">期限切れ</span> : null}
            <code className="mcp-prefix">{item.prefix}…</code>
          </p>
          <p className="small muted mcp-meta">
            <span>期限：{expiryText(item, now)}</span>
            <span>最後に使った：{item.lastUsedAt === null ? 'まだ' : formatWhen(item.lastUsedAt, now)}</span>
            <span>作った：{formatWhen(item.createdAt, now)}</span>
          </p>
        </div>
        {confirming ? null : (
          <button
            type="button"
            className="btn quiet compact"
            aria-label={`「${item.name}」を削除`}
            onClick={() => setConfirming(true)}
          >
            削除…
          </button>
        )}
      </div>
      {confirming ? (
        <div className="mcp-confirm">
          <p className="warn-text small">
            「{item.name}」を削除します。消すと、このキーはすぐ使えなくなり、このキーでつないでいる AI
            は接続できなくなります。元に戻せません。
          </p>
          {error ? (
            <p className="warn-text small" role="alert">
              {error}
            </p>
          ) : null}
          <div className="actions">
            <button
              type="button"
              className="btn second compact"
              aria-busy={busy}
              onClick={() => {
                if (busy) return;
                setBusy(true);
                void api.remove(item.id).then((r) => {
                  setBusy(false);
                  if (r.ok) onDeleted();
                  else setError(r.error);
                });
              }}
            >
              削除する
            </button>
            <button type="button" className="btn quiet compact" onClick={() => setConfirming(false)}>
              やめる
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** エージェントを選ぶ → その手順（環境変数・追加のコマンド・設定ファイルの例。どれもコピーできる）と、確かめた範囲 */
function AgentSetup({ url }: { readonly url: string }) {
  const [picked, setPicked] = useState(DEFAULT_AGENT);
  const agent = MCP_AGENTS.find((a) => a.id === picked) ?? MCP_AGENTS[0];
  return (
    <section className="part" aria-label="エージェントにつなぐ">
      <h3 className="part-h">エージェントにつなぐ</h3>
      <p className="small muted">
        使うエージェントを選ぶと、このホストの URL を入れた設定の例が出ます。キーの値は例に入れません（環境変数{' '}
        {MCP_ENV} から読みます）。設定は、あなたの端末で、あなたがします。
      </p>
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
      {agent ? <AgentSteps agent={agent} url={url} /> : null}
    </section>
  );
}

function AgentSteps({ agent, url }: { readonly agent: McpAgent; readonly url: string }) {
  return (
    <section className="mcp-setup" aria-label={`${agent.name} の設定`}>
      <p className="small mcp-checked" data-verified={agent.checked.verified}>
        <span className="tag">{agent.checked.verified ? '確かめた' : '未確認'}</span>
        {agent.checked.text}
      </p>
      {setupBlocks(agent, url).map((b) => (
        <div key={b.title} className="mcp-block">
          <div className="mcp-block-head">
            <h4>{b.title}</h4>
            <CopyButton text={b.text} label="コピー" name={`${agent.name}：「${b.title}」をコピー`} />
          </div>
          <pre className="mcp-code">
            <code>{b.text}</code>
          </pre>
          {b.hint ? <p className="field-hint">{b.hint}</p> : null}
        </div>
      ))}
      <dl className="host-facts mcp-where">
        <div>
          <dt>ユーザー全体</dt>
          <dd>
            <code className="mcp-inline">{agent.where.user}</code>
          </dd>
        </div>
        <div>
          <dt>プロジェクト</dt>
          <dd>
            {agent.where.project === null ? 'ありません' : <code className="mcp-inline">{agent.where.project}</code>}
          </dd>
        </div>
      </dl>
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
    <section className="part" aria-label="使えるツール">
      <h3 className="part-h">使えるツール</h3>
      <ul className="small mcp-notes">
        <li>
          <strong>読むだけ</strong>：ronten_digest（要約。最初に読む）・ronten_pull（この画面で人がしたこと）・
          ronten_list_issues・ronten_find・ronten_show・ronten_report（要件定義書）・ronten_read_material・
          ronten_status・ronten_check
        </li>
        <li>
          <strong>書ける</strong>：それに加えて ronten_apply（AI
          の案を共有の写しに書く）。書いたものはこの画面にすぐ出て、手元で host pull すると手元に入ります。
        </li>
        <li>確定・却下・取り消し・人の発言・メモなど、人が決める操作は MCP にはありません（決めるのは人です）。</li>
        <li>1 つのキーで 1 分に 120 回まで。Cloudflare Access のときは、/mcp を Access の対象から外します。</li>
      </ul>
    </section>
  );
}
