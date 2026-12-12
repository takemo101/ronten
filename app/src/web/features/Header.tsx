// ヘッダ：案件名・画面の切り替え（きょう〈確認待ちの数〉・論点・資料・まとめ・人）・「AI に聞く」（AI に聞く欄を開く。論点の画面では
// 今の対象、ほかの画面では全体）・AI の状態の印・使い方・表示（色のモードと表示の密度）・ベル（お知らせ。AI から｜最近の変化と知らせ方）。
// 1023px 以下は 2 段（上に案件名と道具、下に画面の切り替え）。
// host（ホスト型）は、AI のもの（AI に聞く・AI の状態）の代わりに「共有」の印（押すと publish した時刻・ログインしている人・
// 手元がまだ取り込んでいない op の数と、MCP（API キーとエージェントの接続の設定）を開くボタン）。static は「見るだけ」の印。
import { Bot, CircleQuestionMark, Eye, KeyRound, MonitorCog, Users } from 'lucide-react';
import { useRef, useState } from 'react';
import type { View, ViewHost } from '../../shared/model';
import { useAiReach, useHost, useRonten, useRontenStore } from '../context';
import { DENSITIES, DENSITY_LABELS } from '../density';
import type { Page } from '../store';
import { THEME_LABELS, THEMES } from '../theme';
import { formatWhen } from '../when';
import { AiStatus } from './AiStatus';
import { Bell } from './Bell';
import { HelpDialog } from './Help';
import { McpDialog } from './McpDialog';
import { Menu, useDismiss } from './Menu';

const PAGES: readonly { readonly page: Page; readonly label: string }[] = [
  { page: 'home', label: 'きょう' },
  { page: 'issues', label: '論点' },
  { page: 'materials', label: '資料' },
  { page: 'report', label: 'まとめ' },
  { page: 'people', label: '人' },
];

export function Header({ view }: { readonly view: View }) {
  const ai = useAiReach();
  const host = useHost();
  const store = useRontenStore();
  const page = useRonten((s) => s.page);
  return (
    <header className="hd">
      <h1 className="hd-title">{view.project || 'ronten'}</h1>
      <nav className="hd-nav" aria-label="画面">
        {PAGES.map((p) => (
          <button
            key={p.page}
            type="button"
            className="nav-btn"
            aria-current={page === p.page ? 'page' : undefined}
            onClick={() => store.getState().go(p.page)}
          >
            {p.label}
            {p.page === 'home' && view.todo.length > 0 ? (
              <span className="count num" title="あなたの確認待ち">
                {view.todo.length}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <div className="hd-tools">
        {ai === 'ask' ? (
          <button
            type="button"
            className="btn quiet compact hd-ai"
            title="AI に聞く"
            aria-label="AI に聞く"
            onClick={() => store.getState().openAi()}
          >
            <Bot className="ic-s" aria-hidden="true" />
            <span className="hd-ai-label">AI に聞く</span>
          </button>
        ) : null}
        {ai === 'ask' ? (
          <AiStatus view={view} />
        ) : host ? (
          <HostMark host={view.host ?? null} />
        ) : (
          <span className="hd-note" title="この画面は見るだけです（書き出したときの内容）">
            <Eye className="ic-s" aria-hidden="true" />
            <span className="hd-note-text">見るだけ（{formatWhen(view.generatedAt, new Date())}）</span>
          </span>
        )}
        <HelpButton />
        <DisplayMenu />
        <Bell view={view} />
      </div>
    </header>
  );
}

/**
 * 共有の印（host）：人の印と「共有」・手元がまだ取り込んでいない op の数の札。押すと、ページを押し下げない重ね表示に、
 * publish した時刻・ログインしている人・未取り込みの数と、取り込みの説明、MCP のシート（McpDialog）を開くボタン
 */
function HostMark({ host }: { readonly host: ViewHost | null }) {
  const [open, setOpen] = useState(false);
  const [mcp, setMcp] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(wrap, open, setOpen);
  const pending = host?.pending ?? 0;
  const published = host ? formatWhen(host.publishedAt, new Date()) : null;
  const name = [
    '共有の写し',
    published ? `${published} に publish` : null,
    host?.user ? `ログイン：${host.user}` : null,
    pending > 0 ? `未取り込み ${pending} 件` : null,
  ]
    .filter((s) => s !== null)
    .join('・');
  return (
    <div ref={wrap} className="host-wrap">
      <button
        type="button"
        className="host-state"
        aria-label={name}
        title={name}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Users className="ic-s" aria-hidden="true" />
        <span className="host-label">共有</span>
        {pending > 0 ? (
          <span className="host-count num" aria-hidden="true">
            {pending > 99 ? '99+' : pending}
          </span>
        ) : null}
      </button>
      {open ? (
        <section className="host-pop" aria-label="共有の写し">
          <p className="host-pop-head">共有の写し</p>
          <p>チームで見る写しです。正本は手元にあり、AI に聞く・頼むは手元の画面だけでできます。</p>
          <dl className="host-facts">
            <div>
              <dt>publish</dt>
              <dd>{published ?? 'まだありません'}</dd>
            </div>
            <div>
              <dt>ログイン</dt>
              <dd>{host?.user ?? '—'}</dd>
            </div>
            <div>
              <dt>未取り込み</dt>
              <dd>
                <span className="num">{pending}</span> 件
              </dd>
            </div>
          </dl>
          <p className="small muted">
            ここで確定・記録・直したことは共有の写しに入ります。手元で host pull すると手元に反映され、AI
            が受け取ります。
          </p>
          <button
            type="button"
            className="btn second compact"
            onClick={() => {
              setOpen(false);
              setMcp(true);
            }}
          >
            <KeyRound className="ic-s" aria-hidden="true" />
            MCP の API キー・接続の設定
          </button>
        </section>
      ) : null}
      {mcp ? <McpDialog onClose={() => setMcp(false)} /> : null}
    </div>
  );
}

/** 表示：画面のアイコン（固定）。押すと、色のモード（3 つ）と表示の密度（3 つ）の選択肢（それぞれ今のものに ✓） */
function DisplayMenu() {
  const store = useRontenStore();
  const theme = useRonten((s) => s.theme);
  const density = useRonten((s) => s.density);
  return (
    <Menu
      label="表示"
      className="icon-btn"
      button={<MonitorCog className="ic" aria-hidden="true" />}
      choices={[
        ...THEMES.map((t) => ({
          key: `theme-${t}`,
          group: '色のモード',
          label: THEME_LABELS[t],
          checked: t === theme,
          onSelect: () => store.getState().setTheme(t),
        })),
        ...DENSITIES.map((d) => ({
          key: `density-${d}`,
          group: '表示の密度',
          label: DENSITY_LABELS[d],
          checked: d === density,
          onSelect: () => store.getState().setDensity(d),
        })),
      ]}
    />
  );
}

function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="icon-btn" aria-label="使い方" title="使い方" onClick={() => setOpen(true)}>
        <CircleQuestionMark className="ic" aria-hidden="true" />
      </button>
      {open ? <HelpDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
