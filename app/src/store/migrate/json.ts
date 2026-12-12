// 移行が扱う値：JSON.parse したての、形を問わない値（各版の移行が共有する読み方）。
export type JsonObject = Record<string, unknown>;

export const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 配列の要素・表の値のうち、オブジェクトのもの */
export const objectsIn = (v: unknown): JsonObject[] =>
  (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []).filter(isObject);

/** 無い欄だけを埋める */
export function fill(o: JsonObject, values: JsonObject): void {
  for (const [key, value] of Object.entries(values)) if (o[key] === undefined) o[key] = value;
}
