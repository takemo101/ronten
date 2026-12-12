// 中断と再開：案件ごと（view の project）に、最後に開いていたページ・論点と、書きかけ（発言を記録・AI に聞く）を、
// ブラウザに覚える（人ごと・端末ごとの値で、状態には書かない）。スレッドは開くたびに最新へ送るので、読んでいた位置は覚えない。
import { browserMemory } from './memory';

/** 最後に開いていた所：ページ（名前のまま。知らない名前は使う側で捨てる）と、論点のページで開いていたもの（論点の ID・未分類） */
export interface Place {
  readonly page: string;
  readonly opened: string | null;
}

export interface ResumeMemory {
  recallPlace(project: string): Place | null;
  rememberPlace(project: string, place: Place): void;
  /** 書きかけ（対象ごとの鍵。無ければ空） */
  recallDraft(project: string, key: string): string;
  /** 空にすると消す */
  rememberDraft(project: string, key: string, text: string): void;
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
    recallDraft: (project, key) => memoryOf('draft', project, key).read() ?? '',
    rememberDraft: (project, key, text) => memoryOf('draft', project, key).write(text === '' ? null : text),
  };
}
