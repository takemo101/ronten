// 画面から AI を動かす（live の AI に聞く欄だけ。判断 37）：
//   AgentBar  欄の頭の 1 行：どのエージェント・モデル・考える深さを使うか（メニュー）と「続けて」（画面で決めたことを渡し、AI の番を進めてもらう）
//   AgentLive 会話の終わり：動いている間の、していること・途中の文・「止める」／許可の確認／止まった理由
// エージェントの文（途中の文・コマンド）はデータ：文字として描く（途中の文は Markdown）。
import { Bot, ChevronDown, CircleAlert, Play, Square, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { View } from '../../shared/model';
import type { AgentId, AgentSettingKind, AgentView } from '../../shared/model/agentView';
import { agentOf, SAY_CONTINUE } from '../aiTurn';
import { useCanAct, useRonten, useRontenStore } from '../context';
import { AiText } from './AiText';
import { CopyButton } from './Copy';
import { Menu } from './Menu';

export function AgentBar({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const can = useCanAct();
  const agent = useRonten((s) => s.agent);
  const [hint, setHint] = useState<AgentId | null>(null);
  if (!agent || !can) return null;
  const current = agentOf(agent);
  const ready = agent.agents.filter((a) => a.ready);
  const install = agent.agents.filter((a) => !a.ready && a.install !== null);
  const missing = agent.agents.find((a) => a.id === hint);
  const busy = agent.status === 'working' || agent.status === 'asking';
  const count = view.inbox.count;
  const choose = async (id: AgentId | null) => {
    setHint(null);
    const next = agent.agents.find((a) => a.id === id);
    if (next) {
      const sure = await store.getState().ask({
        title: `${next.label} を画面から動かしますか？`,
        lines: [
          `聞くと、この案件の内容（発言・決定・資料）が ${next.provider} に送られます。ログインと料金は、この PC の ${next.label} のものです。`,
          'できるのは、案件を読むことと、答えや案を書くことだけです。案件のファイルは書き換えません。コマンドを実行するときや外のページを見るときは、そのつど聞きます。',
          ...(next.silent === null
            ? []
            : [`ただし ${next.label} は、${next.silent}を、確認を出さずにすることがあります。`]),
        ],
        ok: '使う',
      });
      if (!sure.ok) return;
    }
    await store.getState().selectAgent(id);
  };
  return (
    <div className="agent-bar">
      <Menu
        label="動かす AI"
        className="btn quiet compact agent-pick"
        disabled={busy}
        button={
          <>
            <Bot className="ic-s" aria-hidden="true" />
            {current ? current.label : 'この画面から AI を動かす'}
            <ChevronDown className="ic-s" aria-hidden="true" />
          </>
        }
        choices={[
          ...ready.map((a) => ({
            key: a.id,
            label: a.label,
            checked: a.id === agent.selected,
            onSelect: () => void choose(a.id),
          })),
          {
            key: 'off',
            label: '動かさない（ターミナルで使う）',
            checked: agent.selected === null,
            onSelect: () => void choose(null),
          },
          ...install.map((a) => ({
            key: a.id,
            label: `${a.label} の入れ方`,
            group: 'まだ使えないもの',
            onSelect: () => setHint(a.id),
          })),
        ]}
      />
      {current ? (
        <>
          <span className="grow" />
          <button
            type="button"
            className="btn second compact"
            disabled={busy}
            title="画面で決めたことを渡して、AI の番を進めてもらう"
            onClick={() => void store.getState().runAgent()}
          >
            <Play className="ic-s" aria-hidden="true" />
            {SAY_CONTINUE}
            {count > 0 ? <span className="ai-count num">{count}</span> : null}
          </button>
          <AgentPicks key={current.id} agent={agent} busy={busy} />
        </>
      ) : null}
      {missing?.install ? (
        <div className="agent-hint small">
          <p>{missing.why}。ターミナルで次を実行してから、選び直してください。</p>
          <Command text={missing.install} />
        </div>
      ) : null}
    </div>
  );
}

/** これより多い一覧には、しぼる欄を出す */
const SEARCH_FROM = 12;

const SETTINGS = {
  model: { label: 'モデル', search: 'モデルをしぼる', button: (name: string) => name },
  effort: { label: '考える深さ', search: '深さをしぼる', button: (name: string) => `深さ：${name}` },
} as const satisfies Record<AgentSettingKind, object>;

/** モデルと考える深さを選ぶ。選べるものは、初めて開いたときにエージェントを起こして読む */
function AgentPicks({ agent, busy }: { readonly agent: AgentView; readonly busy: boolean }) {
  const store = useRontenStore();
  /** 待っている間は、どちらのメニューも押せない（loading は、開いたまま待つ） */
  const [waiting, setWaiting] = useState<{ readonly kind: AgentSettingKind; readonly text: string } | null>(null);
  const wait = async (kind: AgentSettingKind, text: string, act: () => Promise<void>) => {
    setWaiting({ kind, text });
    await act();
    setWaiting(null);
  };
  const pick = (kind: AgentSettingKind) => {
    const { label, search, button } = SETTINGS[kind];
    const { current, choices } = agent.settings[kind];
    // 考える深さの無いモデル
    if (kind === 'effort' && choices?.length === 0) return null;
    const mine = waiting?.kind === kind ? waiting.text : null;
    return (
      <Menu
        label={label}
        className={`btn quiet compact agent-pick agent-${kind}`}
        disabled={busy || (waiting !== null && choices !== null)}
        onOpen={() => {
          if (choices === null && waiting === null)
            void wait(kind, '読み込み中…', () => store.getState().loadAgentSettings());
        }}
        note={
          waiting?.text ??
          (choices === null ? '読み込めませんでした' : choices.length === 0 ? `選べる${label}がありません` : null)
        }
        search={choices && choices.length >= SEARCH_FROM ? search : undefined}
        button={
          <>
            <span className="agent-pick-name">{mine ?? (current ? button(current.name) : label)}</span>
            <ChevronDown className="ic-s" aria-hidden="true" />
          </>
        }
        choices={(choices ?? []).map((o) => ({
          key: o.id,
          label: o.name,
          checked: o.id === current?.id,
          ...(o.group === null ? {} : { group: o.group }),
          onSelect: () => {
            if (o.id !== current?.id)
              void wait(kind, '切り替え中…', () => store.getState().selectAgentSetting(kind, o.id));
          },
        }))}
      />
    );
  };
  return (
    <div className="agent-picks">
      {pick('model')}
      {pick('effort')}
    </div>
  );
}

function Command({ text }: { readonly text: string }) {
  return (
    <p className="agent-cmd">
      <code>{text}</code>
      <CopyButton text={text} label="コピー" name={`『${text}』をコピー`} />
    </p>
  );
}

const STEP_MARKS: Readonly<Record<AgentView['steps'][number]['state'], string>> = {
  running: '進行中',
  done: '済み',
  failed: '失敗',
};
/** 初めから見せる、していることの数（前のものは畳む） */
const STEPS_SHOWN = 4;

export function AgentLive({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const agent = useRonten((s) => s.agent);
  const current = agentOf(agent);
  if (!agent || !current) return null;
  if (agent.status === 'failed' && agent.error) {
    return (
      <li className="agent-live" data-kind="failed" role="alert">
        <p className="agent-live-head">
          <CircleAlert className="ic-s" aria-hidden="true" />
          {current.label} が止まりました
        </p>
        <p className="pre">{agent.error.text}</p>
        {agent.error.command ? (
          <>
            <p className="small muted">ターミナルで次を実行してから、もう一度試してください。</p>
            <Command text={agent.error.command} />
          </>
        ) : null}
        <button type="button" className="btn second compact" onClick={() => void store.getState().runAgent()}>
          もう一度
        </button>
      </li>
    );
  }
  if (agent.status !== 'working' && agent.status !== 'asking') return null;
  const { request } = agent;
  const older = agent.steps.slice(0, -STEPS_SHOWN);
  const latest = agent.steps.slice(-STEPS_SHOWN);
  return (
    <li className="agent-live">
      <p className="agent-live-head">
        <span className="ai-mark agent-spin" aria-hidden="true" />
        {current.label} が作業しています
        <span className="grow" />
        <button type="button" className="btn quiet compact" onClick={() => void store.getState().stopAgent()}>
          <Square className="ic-s" aria-hidden="true" />
          止める
        </button>
      </p>
      {older.length > 0 ? (
        <details className="fold">
          <summary>前にしたこと（{older.length}）</summary>
          <Steps steps={older} />
        </details>
      ) : null}
      {latest.length > 0 ? <Steps steps={latest} /> : null}
      {agent.text ? <AiText view={view} text={agent.text} className="agent-text" /> : null}
      {request ? (
        <section className="agent-request" role="alert" aria-label="許可の確認">
          <p className="agent-live-head">
            <TriangleAlert className="ic-s" aria-hidden="true" />
            {request.text}
          </p>
          {request.detail ? <pre className="agent-detail">{request.detail}</pre> : null}
          <p className="small muted">分からないときは断ってください。断っても、AI は続けられます。</p>
          <p className="actions">
            <button
              type="button"
              className="btn second compact"
              onClick={() => void store.getState().answerAgent(request.id, false)}
            >
              断る
            </button>
            <button
              type="button"
              className="btn second compact"
              onClick={() => void store.getState().answerAgent(request.id, true)}
            >
              今回だけ許可する
            </button>
          </p>
        </section>
      ) : null}
    </li>
  );
}

function Steps({ steps }: { readonly steps: AgentView['steps'] }) {
  return (
    <ul className="agent-steps small" aria-label="していること">
      {steps.map((s) => (
        <li key={s.id} data-state={s.state}>
          <span className="agent-step-mark" aria-hidden="true" />
          <span className="agent-step-text">{s.text}</span>
          {s.state === 'done' ? null : <span className="muted">{STEP_MARKS[s.state]}</span>}
        </li>
      ))}
    </ul>
  );
}
