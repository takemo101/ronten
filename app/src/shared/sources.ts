// 資料の一覧（scan が作る）の件数。
import type { SourceStatus, State } from './model';

export interface SourceCounts {
  readonly total: number;
  readonly unread: number;
  readonly changed: number;
  readonly missing: number;
}

export function countSources(state: State): SourceCounts {
  const counts: Record<SourceStatus, number> = { unread: 0, read: 0, changed: 0, missing: 0 };
  const entries = Object.values(state.sources);
  for (const e of entries) counts[e.status] += 1;
  return { total: entries.length, unread: counts.unread, changed: counts.changed, missing: counts.missing };
}
