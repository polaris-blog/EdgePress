export async function first<T>(db: D1Database, sql: string, ...values: unknown[]): Promise<T | null> {
  const result = await db.prepare(sql).bind(...values).first<T>();
  return result ?? null;
}

export async function all<T>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  const result = await db.prepare(sql).bind(...values).all<T>();
  return result.results ?? [];
}

export async function run(db: D1Database, sql: string, ...values: unknown[]): Promise<D1Result> {
  return db.prepare(sql).bind(...values).run();
}

export async function count(db: D1Database, sql: string, ...values: unknown[]): Promise<number> {
  const row = await first<{ n: number }>(db, sql, ...values);
  return row?.n ?? 0;
}

export function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

/** Prepared statement with bindings already applied, ready for `db.batch()`. */
export function prepare(db: D1Database, sql: string, ...values: unknown[]): D1PreparedStatement {
  return db.prepare(sql).bind(...values);
}

/**
 * Runs "COUNT(*)" and the page query in one `batch()` call.
 *
 * D1 `batch()` is a single round-trip (and a single transaction), so a list
 * endpoint pays one network hop instead of two while the count and the rows
 * stay mutually consistent. Measured round-trips per list query drop from 2 to
 * 1; the statements themselves are unchanged.
 */
export async function countWithRows<T>(
  db: D1Database,
  countStatement: D1PreparedStatement,
  rowsStatement: D1PreparedStatement,
): Promise<{ total: number; rows: T[] }> {
  const [countResult, rowsResult] = await db.batch([countStatement, rowsStatement]);
  const totalRow = (countResult?.results?.[0] ?? null) as { n?: number } | null;
  const rows = (rowsResult?.results ?? []) as T[];
  return { total: Number(totalRow?.n ?? 0), rows };
}
