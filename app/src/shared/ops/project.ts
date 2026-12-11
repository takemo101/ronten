// 案件の op（AI）：案件の概要・きょうの報告を書き直す、資料を読み終えた。
import { fail, ok } from '../result';
import { quotedPlain } from './changes';
import type { AiSteps, Step } from './run';

export const projectAiSteps: Pick<AiSteps, 'overview' | 'brief' | 'mark_read'> = {
  overview(run, op): Step {
    run.s.overview = { text: op.text, at: run.ctx.now, round: run.round };
    return ok([`案件の概要を書き直した${quotedPlain(op.text)}`]);
  },
  brief(run, op): Step {
    run.s.brief = { text: op.text, at: run.ctx.now, round: run.round };
    return ok([`きょうの報告を書き直した${quotedPlain(op.text)}`]);
  },
  mark_read(run, op): Step {
    const entry = run.s.sources[op.path];
    if (!entry) return fail(`資料 ${op.path} は一覧にありません（scan で見つけた資料だけ）`);
    const current = run.ctx.currentHash(op.path);
    if (current === null) return fail(`資料 ${op.path} がありません`);
    if (current !== op.hash) return fail(`資料 ${op.path} は読んだあとに変わりました（next で今の版を読み直す）`);
    entry.readHash = op.hash;
    entry.status = 'read';
    return ok([`資料 ${op.path} を読み終えた`]);
  },
};
