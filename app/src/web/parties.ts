// 聞く相手（確認先）の候補：設定の確認先・社内・使われている確認先。

import type { View } from '../shared/model';

/** 確認先の候補：設定の確認先・社内・使われている確認先 */
export function partyChoices(view: View): string[] {
  const out = [...view.parties];
  const add = (p: string | null) => {
    if (p && !out.includes(p)) out.push(p);
  };
  add(view.internalParty);
  for (const issue of view.issues) for (const item of issue.items) add(item.party);
  for (const item of view.unassigned) add(item.party);
  return out;
}

/** 社内を除いた確認先（相手に出すもの） */
export const outsideParties = (view: View): string[] => partyChoices(view).filter((p) => p !== view.internalParty);
