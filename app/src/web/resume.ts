// 中断と再開：案件ごと（view の project）に、最後に開いていたページ・論点、スレッドごとの読んでいた位置と書きかけ（スレッド・論点・全体）を、
// ブラウザに覚える（人ごと・端末ごとの値で、状態には書かない）。
import { browserMemory } from './memory';

/** 最後に開いていた所：ページ（名前のまま。知らない名前は使う側で捨てる）と、論点のページで開いていたもの（論点の ID・未分類） */
export interface Place {
  readonly page: string;
  readonly opened: string | null;
}

export interface ResumeMemory {
  recallPlace(project: string): Place | null;
  rememberPlace(project: string, place: Place): void;
  /** 書きかけ（スレッド・論点の ID か "all"。無ければ空） */
  recallDraft(project: string, issue: string): string;
  /** 空にすると消す */
  rememberDraft(project: string, issue: string, text: string): void;
  /** スレッドの読んでいた位置（scrollTop）。末尾にいた・覚えていなければ null */
  recallScroll(project: string, issue: string): number | null;
  rememberScroll(project: string, issue: string, top: number | null): void;
}

const memoryOf = (kind: string, project: string, issue?: string) =>
  browserMemory(`ronten:${kind}:${project}${issue === undefined ? '' : `:${issue}`}`);

export function browserResumeMemory(): ResumeMemory {
  return {
    recallPlace: (project) => {
      const raw = memoryOf('place', project).read();
      if (!raw) return null;
      const [page = '', opened] = raw.split('\n');
      return { page, opened: opened ? opened : null };
    },
    rememberPlace: (project, place) => memoryOf('place', project).write(`${place.page}\n${place.opened ?? ''}`),
    recallDraft: (project, issue) => memoryOf('draft', project, issue).read() ?? '',
    rememberDraft: (project, issue, text) => memoryOf('draft', project, issue).write(text === '' ? null : text),
    recallScroll: (project, issue) => {
      const top = Number(memoryOf('scroll', project, issue).read() ?? Number.NaN);
      return Number.isFinite(top) ? top : null;
    },
    rememberScroll: (project, issue, top) =>
      memoryOf('scroll', project, issue).write(top === null ? null : String(top)),
  };
}
