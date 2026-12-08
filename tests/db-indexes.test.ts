import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
  close(): void;
}

async function openDatabase(): Promise<SqliteDb | null> {
  const sqlite = (await import("node:sqlite").catch(() => null)) as {
    DatabaseSync?: new (path: string) => SqliteDb;
  } | null;
  if (!sqlite?.DatabaseSync) return null;
  const db = new sqlite.DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").sort()) {
    if (!file.endsWith(".sql")) continue;
    db.exec(readFileSync(`migrations/${file}`, "utf8"));
  }
  return db;
}

function plan(db: SqliteDb, sql: string): string {
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[])
    .map((row) => row.detail)
    .join("\n");
}

describe("query index coverage", () => {
  it("registers every migration file", () => {
    const registered = readFileSync("src/worker/services/migrations.ts", "utf8");
    for (const file of readdirSync("migrations").filter((name) => name.endsWith(".sql"))) {
      expect(registered, `${file} is not imported by migrations.ts`).toContain(file);
    }
  });

  it("uses the ordering indexes instead of sorting", async () => {
    const db = await openDatabase();
    if (!db) return;

    // Seeded rows + statistics: SQLite only prefers an ordering index over a
    // filter index when sqlite_stat1 exists (the cron refreshes it daily).
    for (let i = 0; i < 200; i += 1) {
      db.exec(
        `INSERT INTO posts (type, title, slug, status, published_at, created_at, updated_at)
         VALUES ('post', 'P${i}', 'p${i}', '${i % 4 === 0 ? "draft" : "published"}',
                 '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
                 '2026-01-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z')`,
      );
    }
    db.exec("ANALYZE");

    const adminList = plan(
      db,
      "SELECT * FROM posts p WHERE p.type = 'post' AND p.status <> 'trash' ORDER BY p.updated_at DESC LIMIT 20",
    );
    expect(adminList).toContain("idx_posts_updated");
    expect(adminList).not.toContain("TEMP B-TREE FOR ORDER BY");

    const media = plan(db, "SELECT * FROM media ORDER BY created_at DESC LIMIT 24");
    expect(media).toContain("idx_media_created");
    expect(media).not.toContain("TEMP B-TREE FOR ORDER BY");

    const pluginLogs = plan(db, "SELECT * FROM plugin_logs ORDER BY created_at DESC LIMIT 30");
    expect(pluginLogs).toContain("idx_plugin_logs_created");
    expect(pluginLogs).not.toContain("TEMP B-TREE FOR ORDER BY");

    const rateCleanup = plan(db, "DELETE FROM rate_limits WHERE expires_at < '2026-01-01T00:00:00.000Z'");
    expect(rateCleanup).toContain("idx_rate_limits_expires");

    // The public list no longer groups when there is no tag join.
    const publicList = plan(
      db,
      `SELECT p.id FROM posts p LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.type = 'post' AND (p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= '2026-02-01'))
       ORDER BY p.featured DESC, p.published_at DESC LIMIT 8`,
    );
    expect(publicList).not.toContain("TEMP B-TREE FOR GROUP BY");

    db.close();
  });

  it("re-applies the index migration without error", async () => {
    const db = await openDatabase();
    if (!db) return;
    const sql = readFileSync("migrations/0005_query_indexes.sql", "utf8");
    expect(() => db.exec(sql)).not.toThrow();
    db.close();
  });

  it("seeds the lifetime counter from existing stats and stays idempotent", async () => {
    const sqlite = (await import("node:sqlite").catch(() => null)) as {
      DatabaseSync?: new (path: string) => SqliteDb;
    } | null;
    if (!sqlite?.DatabaseSync) return;

    const db = new sqlite.DatabaseSync(":memory:");
    db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
    db.exec(
      `INSERT INTO stats_daily (date, path, views) VALUES
       ('2026-01-01', '/', 10), ('2026-01-01', '/post/a', 5), ('2026-01-02', '/', 7)`,
    );
    const migration = readFileSync("migrations/0006_stats_totals.sql", "utf8");
    db.exec(migration);
    const read = () => (db.prepare("SELECT views FROM stats_totals WHERE id = 1").all()[0] as { views: number }).views;
    expect(read()).toBe(22);

    // Re-applying must not double the seeded value.
    db.exec(migration);
    expect(read()).toBe(22);
    db.close();
  });
});
