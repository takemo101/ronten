// ブラウザに覚える、人ごと・端末ごとの値（状態には書かない。判断 15・16）：前に開いたときの往復の番号と、「はじめに」を閉じたか。
// 覚えられないブラウザでは、覚えないだけ（印も「はじめに」も出さない）。読み書きは browserMemory を通す。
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
