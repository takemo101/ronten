// AI の op の列を、画面に見せる言い方に：見出し（「決定の案 2・答え 1 を書く」）と、op ごとの 1 行（種類：中身）。
// 文の中の ID（I-…・S-…）は、画面が題・名前に読み替える。
import { type AiOp, assertNever } from '../../shared';
import type { ToolSaid } from './activity';

const OP_LABELS: Readonly<Record<AiOp['op'], string>> = {
  add_person: '人',
  update_person: '人の直し',
  add_issue: '論点',
  update_issue: '論点の直し',
  merge_issues: '論点のまとめ',
  link: '論点の関連',
  unlink: '関連を外す',
  ingest: 'やり取り',
  update_thread: 'スレッドの直し',
  reviewed: '読んだ印',
  note: '解説',
  draft: '送る文の下書き',
  edit_message: '文の直し',
  propose_decision: '決定の案',
  withdraw_decision: '案の取り下げ',
  propose_conclusion: '結論の案',
  overview: '案件の概要',
  brief: 'きょうの報告',
  mark_read: '資料の読んだ印',
  add_material: '資料',
  update_material: '資料の直し',
  read_material: '資料の読んだ印',
  delete_issue: '論点の削除',
  restore_issue: '論点を戻す',
  delete_thread: 'スレッドの削除',
  restore_thread: 'スレッドを戻す',
  delete_message: 'メッセージの削除',
  restore_message: 'メッセージを戻す',
  delete_material: '資料の削除',
  restore_material: '資料を戻す',
};

const labelOf = (op: AiOp): string => (op.op === 'note' && op.replyTo ? '答え' : OP_LABELS[op.op]);

/** op の中身の 1 行（長い文は初めだけ） */
function gist(op: AiOp): string {
  switch (op.op) {
    case 'add_material':
      return op.title;
    case 'update_material':
      return [op.material, op.title].filter(Boolean).join(' ');
    case 'add_person':
      return op.name;
    case 'update_person':
      return op.person;
    case 'add_issue':
      return op.title;
    case 'update_issue':
      return op.title ?? op.issue;
    case 'merge_issues':
      return `${op.from.join('・')} → ${op.into}`;
    case 'link':
      return `${op.issue} → ${op.to}：${op.note}`;
    case 'unlink':
      return `${op.issue} → ${op.to}：${op.reason}`;
    case 'ingest':
      return `${op.thread.label}（${op.messages.length} 件）`;
    case 'update_thread':
    case 'restore_thread':
      return op.thread;
    case 'reviewed':
      return op.threads.join('・');
    case 'note':
    case 'draft':
    case 'edit_message':
    case 'propose_decision':
    case 'propose_conclusion':
    case 'overview':
    case 'brief':
      return op.text;
    case 'withdraw_decision':
      return `${op.decision}：${op.reason}`;
    case 'mark_read':
      return op.path;
    case 'read_material':
      return op.materials.join('・');
    case 'delete_issue':
      return `${op.issue}：${op.reason}`;
    case 'restore_issue':
      return op.issue;
    case 'delete_thread':
      return `${op.thread}：${op.reason}`;
    case 'delete_message':
      return `${op.message}：${op.reason}`;
    case 'restore_message':
      return op.message;
    case 'delete_material':
      return `${op.material}：${op.reason}`;
    case 'restore_material':
      return op.material;
    default:
      return assertNever(op);
  }
}

const GIST_KEEP = 160;
/** 答えは、すぐ上に答えのカードが出る */
const ANSWER_KEEP = 40;

export function sayApply(ops: readonly AiOp[]): ToolSaid {
  const counts = new Map<string, number>();
  const lines = ops.map((op) => {
    const label = labelOf(op);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    // 1 行にするので、Markdown の記号（見出し・箇条書き・太字）は外す
    const text = gist(op)
      .replace(/^\s*(?:[-*>]|#+|\d+\.)\s+|\*\*|`/gmu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    const keep = label === '答え' ? ANSWER_KEEP : GIST_KEEP;
    return `${label}：${text.length > keep ? `${text.slice(0, keep)}…` : text}`;
  });
  return { title: `${[...counts].map(([label, n]) => `${label} ${n}`).join('・')} を書く`, lines };
}
