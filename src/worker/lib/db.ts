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
