// 画面から動かすエージェント・モデル・考える深さの選びと、続きから始めるための会話の番号（`.ronten/agent.json`）。この PC だけのもので、案件のデータではない。
import fs from 'node:fs';
import { z } from 'zod';
import { type AgentId, type AgentOption, agentIdSchema, agentOptionSchema } from '../shared';
import { readIfExists, writeFileAtomic } from './files';
import { parseJsonWith } from './parse';
import { agentFile, RONTEN_DIR } from './paths';
import { ensureRontenDir } from './repository';

const choiceSchema = z.object({
  agent: agentIdSchema,
  session: z.string().nullable(),
  model: agentOptionSchema.nullable().default(null),
  effort: agentOptionSchema.nullable().default(null),
});
export interface AgentChoice {
  readonly agent: AgentId;
  /** 前の会話の番号（エージェントが覚えている）。無ければ、新しく始める */
  readonly session: string | null;
  /** 選んだモデルと考える深さ。無ければ、エージェントの設定のまま */
  readonly model: AgentOption | null;
  readonly effort: AgentOption | null;
}

/** 選んだもの。無い・壊れている → null（選び直せば書き直される） */
export function readAgentChoice(root: string): AgentChoice | null {
  const raw = readIfExists(agentFile(root));
  if (raw === undefined) return null;
  const r = parseJsonWith(choiceSchema, raw.toString('utf8'), 'agent.json');
  return r.ok ? r.value : null;
}

export function writeAgentChoice(root: string, choice: AgentChoice | null): void {
  if (choice === null) {
    fs.rmSync(agentFile(root), { force: true });
    return;
  }
  ensureRontenDir(root);
  // 前の版が作った .gitignore には無い
  const ignore = `${root}/${RONTEN_DIR}/.gitignore`;
  const lines = readIfExists(ignore)?.toString('utf8') ?? '';
  if (!lines.split('\n').includes('agent.json'))
    fs.writeFileSync(ignore, `${lines}${lines === '' || lines.endsWith('\n') ? '' : '\n'}agent.json\n`);
  writeFileAtomic(agentFile(root), `${JSON.stringify(choice)}\n`, 0o600);
}
