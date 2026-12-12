// 件数（`status` と、ホストの MCP の `ronten_status`）。view から数える（導けるものは保存しない）。
import type { State, View } from './model';

export function statusCounts(state: State, view: View) {
  return {
    project: view.project,
    sources: view.sources,
    people: { total: view.people.length, unknownSpeakers: view.unknownSpeakers.length },
    issues: {
      open: view.issues.length,
      approved: view.issues.filter((i) => i.conclusion?.state === 'approved' && !i.conclusion.review).length,
      proposed: view.issues.filter((i) => i.conclusion?.state === 'proposed').length,
      review: view.issues.filter((i) => i.conclusion?.review === true).length,
      none: view.issues.filter((i) => i.conclusion === null || i.conclusion.state === 'rejected').length,
    },
    threads: {
      total: view.threads.length,
      unclassified: view.threads.filter((t) => t.issue === null).length,
      waiting: view.threads.filter((t) => t.state === 'waiting').length,
      late: view.threads.filter((t) => t.late).length,
      unread: view.threads.filter((t) => t.unread).length,
    },
    decisions: {
      active: view.decisions.filter((d) => d.state === 'active').length,
      proposed: view.decisions.filter((d) => d.state === 'proposed').length,
    },
    materials: {
      total: view.materials.filter((m) => !m.hidden).length,
      edited: view.materials.filter((m) => !m.hidden && m.edited).length,
    },
    todo: view.todo.length,
    asks: view.asks.filter((m) => m.kind === 'ask' && !m.answered && !m.hidden).length,
    brief: view.brief ? { at: view.brief.at, round: view.brief.round, behind: view.brief.behind } : null,
    inbox: view.inbox.count,
    rounds: { last: state.seq.round, aiSeen: state.cursor.aiSeenRound },
  };
}
