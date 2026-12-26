// エージェントのモデルの選び（ACP の設定項目 configOptions の「model」）。一覧はエージェントが出したものをそのまま使い、こちらでは持たない。
import { z } from 'zod';
import type { AgentModel } from '../../shared';
import { visible } from './permission';

const valueSchema = z.object({ value: z.string(), name: z.string() });
/** 選択肢は、並びかまとまり（name が見出し）の並び */
const optionSchema = z.object({
  id: z.string(),
  category: z.string().nullish(),
  currentValue: z.string(),
  options: z.array(z.union([valueSchema, z.object({ name: z.string(), options: z.array(valueSchema) })])),
});

export interface AgentModels {
  /** 設定項目の番号（切り替えるときに渡す） */
  readonly configId: string;
  readonly current: string;
  readonly choices: readonly AgentModel[];
}

/** 会話を始めた・設定を変えたときの応答から読む。モデルの項目が無ければ null */
export function readModels(reply: unknown): AgentModels | null {
  const options = z.object({ configOptions: z.array(z.unknown()) }).safeParse(reply);
  if (!options.success) return null;
  for (const raw of options.data.configOptions) {
    const o = optionSchema.safeParse(raw);
    if (!o.success || (o.data.category ?? o.data.id) !== 'model') continue;
    return {
      configId: o.data.id,
      current: o.data.currentValue,
      choices: o.data.options.flatMap((c): AgentModel[] =>
        'options' in c
          ? c.options.map((m) => ({ id: m.value, name: visible(m.name), group: visible(c.name) }))
          : [{ id: c.value, name: visible(c.name), group: null }],
      ),
    };
  }
  return null;
}
