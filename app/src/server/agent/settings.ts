// エージェントのモデルと考える深さの選び（ACP の設定項目 configOptions）。一覧はエージェントが出したものをそのまま使い、こちらでは持たない。
import { z } from 'zod';
import type { AgentOption, AgentSettingKind } from '../../shared';
import { visible } from './permission';

const valueSchema = z.object({ value: z.string(), name: z.string() });
/** 選択肢は、並びかまとまり（name が見出し）の並び */
const settingSchema = z.object({
  id: z.string(),
  category: z.string().nullish(),
  currentValue: z.string(),
  options: z.array(z.union([valueSchema, z.object({ name: z.string(), options: z.array(valueSchema) })])),
});

export interface AgentSetting {
  /** 設定項目の番号（替えるときに渡す） */
  readonly configId: string;
  readonly current: string;
  readonly choices: readonly AgentOption[];
}
/** null は、いまのモデルに無い項目（考える深さの無いモデル） */
export type AgentSettings = Readonly<Record<AgentSettingKind, AgentSetting | null>>;

/** 会話を始めた・設定を替えたときの応答から読む（考える深さの選択肢は、モデルで変わる）。設定項目の無い応答なら null */
export function readSettings(reply: unknown): AgentSettings | null {
  const all = z.object({ configOptions: z.array(z.unknown()) }).safeParse(reply);
  if (!all.success) return null;
  // 形の合わないもの（入り切りなど）は、使わない項目
  const settings = all.data.configOptions.flatMap((raw) => settingSchema.safeParse(raw).data ?? []);
  const of = (category: string): AgentSetting | null => {
    const s = settings.find((x) => x.category === category);
    if (!s) return null;
    return {
      configId: s.id,
      current: s.currentValue,
      choices: s.options.flatMap((c): AgentOption[] =>
        'options' in c
          ? c.options.map((o) => ({ id: o.value, name: visible(o.name), group: visible(c.name) }))
          : [{ id: c.value, name: visible(c.name), group: null }],
      ),
    };
  };
  return { model: of('model'), effort: of('thought_level') };
}
