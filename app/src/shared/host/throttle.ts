// 総当たり対策：試行をキーごとに 10 分の窓で数える。回数に達したら（合っていても）受けない。
// キーは `(用途, IP)` の SHA-256（IP そのものは保存しない）。
import { sha256Hex } from '../sha256';
import type { AttemptLog } from './ports';

export const THROTTLE_WINDOW_MS = 10 * 60 * 1000;
/** Basic・API キーの失敗：10 分で 20 回まで */
export const AUTH_LIMIT = 20;

export const throttleKey = (scope: 'basic' | 'mcp' | 'mcp-auth', id: string): string =>
  sha256Hex(`ronten\u0000${scope}\u0000${id}`);

export async function isThrottled(log: AttemptLog, key: string, nowMs: number, limit = AUTH_LIMIT): Promise<boolean> {
  return (await log.count(key, nowMs - THROTTLE_WINDOW_MS)) >= limit;
}
