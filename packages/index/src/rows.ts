/**
 * `node:sqlite` 查询结果的收窄工具。
 *
 * `DatabaseSync` 返回 `SQLOutputValue`（string | number | bigint | null | Uint8Array），
 * 直接用要到处写类型守卫。这三个函数把「取值 + 收窄 + 兜底」封成一行，
 * `store.ts` 与 `graph.ts` 共用。
 */

/** 取原始值。 */
export function field(row: unknown, key: string): unknown {
  if (typeof row !== 'object' || row === null) return undefined;
  return (row as Record<string, unknown>)[key];
}

/** 取字符串；非字符串一律给空串。 */
export function asText(row: unknown, key: string): string {
  const value = field(row, key);
  return typeof value === 'string' ? value : '';
}

/** 取数字；`bigint` 也接受（`count(*)` 在大表上会返回 bigint）。 */
export function asNumber(row: unknown, key: string): number {
  const value = field(row, key);
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  return 0;
}
