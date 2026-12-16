// ブラウザに覚える、人ごと・端末ごとの値（状態には書かない。判断 15・16）：前に開いたときの往復の番号・ベルを最後に開いたときの
// 印（既読）・「はじめに」を閉じたか・図の拡大の最初の案内を見たか。
// 覚えられないブラウザでは、覚えないだけ（印も「はじめに」も出さない）。読み書きは browserMemory を通す。
import type { View } from '../shared/model';
import { browserMemory, canRemember } from './memory';

export interface SeenRounds {
  /** 前に開いたときの、最後の往復の番号。覚えていなければ null */
  recall(project: string): number | null;
  remember(project: string, round: number): void;
}

const seenOf = (project: string) => browserMemory(`ronten:seen-round:${project}`);

export function browserSeenRounds(): SeenRounds {
  return {
    recall: (project) => {
      const raw = seenOf(project).read();
      const n = raw === null ? Number.NaN : Number(raw);
      return Number.isInteger(n) ? n : null;
    },
    remember: (project, round) => seenOf(project).write(String(round)),
  };
}

/**
 * 前に開いた往復の知らせ方：最初の view で、前に開いたときの最後の往復を思い出し（覚えていなければ null）、
 * view が届くたびに今の最後の往復を覚える。返す関数は、思い出した番号（2 度目からは undefined。覚える先が無ければいつも undefined）
 */
export function roundsNotice(seen: SeenRounds | undefined): (view: View) => number | null | undefined {
  let recalled = false;
  let remembered: number | null = null;
  return (view) => {
    if (!seen) return undefined;
    const first = !recalled;
    const since = first ? seen.recall(view.project) : undefined;
    recalled = true;
    const latest = view.recent[0]?.n;
    if (latest !== undefined && latest !== remembered) {
      seen.remember(view.project, latest);
      remembered = latest;
    }
    return first ? (since ?? null) : undefined;
  };
}

/** ベルを最後に開いたとき：AI から（解説・答え・きょうの報告）の最も新しい時刻と、最近の変化の最後の往復。開いたことが無ければ null */
export interface BellMark {
  readonly at: string | null;
  readonly round: number | null;
}

export interface BellSeen {
  recall(project: string): BellMark | null;
  remember(project: string, mark: BellMark): void;
}

export function browserBellSeen(): BellSeen {
  const of = (project: string) => browserMemory(`ronten:bell-seen:${project}`);
  return {
    recall: (project) => {
      const raw = of(project).read();
      if (raw === null) return null;
      const [at = '', round = ''] = raw.split('\n');
      const n = round === '' ? Number.NaN : Number(round);
      return { at: at === '' ? null : at, round: Number.isInteger(n) ? n : null };
    },
    remember: (project, mark) => of(project).write(`${mark.at ?? ''}\n${mark.round ?? ''}`),
  };
}

export interface FirstVisit {
  /** 「はじめに」をまだ閉じていない */
  isFirst(): boolean;
  markSeen(): void;
}

export function browserFirstVisit(): FirstVisit {
  const intro = browserMemory('ronten:intro-seen');
  return {
    // 覚えられないブラウザでは、毎回出すより、出さない方を選ぶ（閉じても覚えられないので）
    isFirst: () => canRemember() && intro.read() === null,
    markSeen: () => intro.write('1'),
  };
}

/** 図の拡大の最初の 1 回の案内（「ドラッグ・ホイールで動かす／拡大」）を見たか */
export interface ZoomHint {
  seen(): boolean;
  markSeen(): void;
}

export function browserZoomHint(): ZoomHint {
  const hint = browserMemory('ronten:zoom-hint-seen');
  return {
    seen: () => hint.read() === '1',
    markSeen: () => hint.write('1'),
  };
}
