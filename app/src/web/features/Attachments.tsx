// 資料と発言のつながり：資料の種類の印・発言に添付された資料のカード（スレッドの吹き出しの下。押すと読む画面・「…」で添付を外す）・
// 資料を添付するダイアログ（発言の「…」から。資料を選ぶと attach_material）・資料の読む画面の「もとにしたもの」「添付されたメッセージ」の行
// （発言は 論点 › スレッドのパンくずと発言の頭・押すとスレッドのその発言へ）。ID は画面の文に出さず、title にだけ残す。
import { FileText, MoreHorizontal, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { clip } from '../../shared/labels';
import type { MaterialKind, View, ViewMaterial, ViewMessage } from '../../shared/model';
import { useCanAct, useRontenStore } from '../context';
import { fromText, KIND_MARKS } from '../materials';
import { issueOf, messagePlace, personOf, sourceText, threadOf } from '../names';
import { Dialog } from './Dialog';
import { Menu } from './Menu';

/** 資料の種類の印（写し・AI がまとめた） */
export function KindMark({ kind }: { readonly kind: MaterialKind }) {
  return (
    <span className="kind-mark" data-kind={kind}>
      {KIND_MARKS[kind]}
    </span>
  );
}

/** 発言に添付された資料のカード（題・種類の印。押すと読む画面。「…」で添付を外す） */
export function AttachedMaterials({
  view,
  message,
  list,
}: {
  readonly view: View;
  readonly message: ViewMessage;
  readonly list: readonly ViewMaterial[];
}) {
  const store = useRontenStore();
  const can = useCanAct();
  if (list.length === 0) return null;
  const from = threadOf(view, message.thread)?.issue ?? null;
  return (
    <ul className="att-list plain-list" aria-label="添付された資料">
      {list.map((m) => (
        <li key={m.id} className="att-card">
          <button
            type="button"
            className="att-open"
            title={m.id}
            onClick={() => store.getState().openMaterial(m.id, from)}
          >
            <Paperclip className="ic-s att-ic" aria-hidden="true" />
            <span className="att-title">{m.title}</span>
            <KindMark kind={m.kind} />
          </button>
          {can ? (
            <Menu
              label="添付の操作"
              className="icon-btn small-icon"
              button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
              choices={[
                {
                  key: 'detach',
                  label: '添付を外す',
                  onSelect: () =>
                    void store.getState().act(
                      { op: 'detach_material', material: m.id, message: message.id },
                      {
                        text: '添付を外しました',
                        about: m.title,
                        ops: [{ op: 'attach_material', material: m.id, message: message.id }],
                      },
                    ),
                },
              ]}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * 発言に資料を添付する（発言の「…」の「資料を添付」）：添付できる資料（隠したもの・付けてあるものは除く。発言の論点の資料を先に）を
 * 選ぶと attach_material（元に戻せる）
 */
export function AttachDialog({
  view,
  message,
  onClose,
}: {
  readonly view: View;
  readonly message: ViewMessage;
  readonly onClose: () => void;
}) {
  const store = useRontenStore();
  const [query, setQuery] = useState('');
  const issue = threadOf(view, message.thread)?.issue ?? null;
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const choices = view.materials
    .filter((m) => !m.hidden && !m.attached.includes(message.id))
    .filter((m) => words.every((w) => `${m.title} ${fromText(m)}`.toLowerCase().includes(w)))
    .sort(
      (a, b) =>
        Number(issue !== null && b.issues.includes(issue)) - Number(issue !== null && a.issues.includes(issue)) ||
        b.updated.localeCompare(a.updated),
    );
  const attach = async (m: ViewMaterial) => {
    const done = await store.getState().act(
      { op: 'attach_material', material: m.id, message: message.id },
      {
        text: '資料を添付しました',
        about: m.title,
        ops: [{ op: 'detach_material', material: m.id, message: message.id }],
      },
    );
    if (done) onClose();
  };
  return (
    <Dialog title="資料を添付" onClose={onClose}>
      <div className="attach-pick">
        <p className="small muted">この発言に付いてきた資料（メール・Slack の添付など）を選びます。</p>
        <blockquote className="attach-quote pre small">{clip(message.text, 80)}</blockquote>
        <label className="search">
          <span className="sr-only">資料を探す</span>
          <input type="search" value={query} placeholder="探す（題・元）" onChange={(e) => setQuery(e.target.value)} />
        </label>
        {choices.length === 0 ? (
          <p className="small muted">添付できる資料はありません。</p>
        ) : (
          <ul className="plain-list tight" aria-label="添付できる資料">
            {choices.map((m) => (
              <li key={m.id}>
                <button type="button" className="mat-card" title={m.id} onClick={() => void attach(m)}>
                  <span className="mat-card-top">
                    <FileText className="ic-s mat-ic" aria-hidden="true" />
                    <span className="mat-title">{m.title}</span>
                  </span>
                  <span className="mat-meta small">
                    <KindMark kind={m.kind} />
                    <span className="mat-from muted">{fromText(m)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/** 発言の行（論点 › スレッドのパンくずと、だれの発言かと本文の頭）。押すとスレッドのその発言へ */
export function MessageLink({ view, id }: { readonly view: View; readonly id: string }) {
  const store = useRontenStore();
  const place = messagePlace(view, id);
  if (!place) return <span className="ref-row small muted">見つからない発言</span>;
  const { message: m, thread: t } = place;
  const name = personOf(view, m.by)?.name ?? m.name ?? 'だれか分からない人';
  return (
    <button type="button" className="ref-row" title={m.id} onClick={() => store.getState().openThread(t.id, m.id)}>
      <span className="ref-crumb small muted">
        {issueOf(view, t.issue)?.title ?? '未分類'} › {sourceText(t)}
      </span>
      <span className="ref-text">
        <b>{name}</b>：{clip(m.text, 60)}
      </span>
    </button>
  );
}
