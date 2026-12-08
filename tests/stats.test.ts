import { describe, expect, it } from "vitest";
import { getVisitStats, trackVisit } from "../src/worker/repositories/stats";
import type { Env } from "../src/worker/types";

interface BatchCall {
  sql: string;
  values: unknown[];
}

function fakeEnv(options: { summary?: { total: number; today: number } | null } = {}) {
  const batches: BatchCall[][] = [];
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      const statement = (values: unknown[]) => ({
        sql,
        values,
        first: async () => options.summary ?? null,
        all: async () => ({ results: [] }),
      });
      return {
        sql,
        bind(...values: unknown[]) {
          queries.push(sql);
          return statement(values);
        },
        ...statement([]),
      };
    },
    async batch(statements: { sql: string; values: unknown[] }[]) {
      batches.push(statements.map((item) => ({ sql: item.sql, values: item.values })));
      return [];
    },
  } as unknown as D1Database;
  return { env: { DB: db } as unknown as Env, batches, queries };
}

describe("trackVisit", () => {
  it("increments the lifetime counter in the same batch", async () => {
    const { env, batches } = fakeEnv();
    await trackVisit(env, "/post/edge?utm=x", 7);
    expect(batches).toHaveLength(1);
    const sql = batches[0].map((statement) => statement.sql).join("\n");
    expect(sql).toContain("INSERT INTO stats_daily");
    expect(sql).toContain("UPDATE stats_totals SET views = views + 1");
    expect(sql).toContain("UPDATE posts SET views = views + 1");
    // Path is stored without the query string.
    expect(batches[0][0].values[1]).toBe("/post/edge");
  });

  it("skips the post update when no post id is given", async () => {
    const { env, batches } = fakeEnv();
    await trackVisit(env, "/archive");
    expect(batches[0]).toHaveLength(2);
    expect(batches[0].some((statement) => statement.sql.includes("UPDATE posts"))).toBe(false);
  });
});

describe("getVisitStats", () => {
  it("reads the lifetime total from the counter", async () => {
    const { env, queries } = fakeEnv({ summary: { total: 12345, today: 67 } });
    const stats = await getVisitStats(env);
    expect(stats.total).toBe(12345);
    expect(stats.today).toBe(67);
    expect(queries[0]).toContain("FROM stats_totals");
    // Only three statements: summary, 14-day series, top paths.
    expect(queries).toHaveLength(3);
  });

  it("returns zeroes when the database has no rows yet", async () => {
    const { env } = fakeEnv({ summary: null });
    const stats = await getVisitStats(env);
    expect(stats.total).toBe(0);
    expect(stats.today).toBe(0);
    expect(stats.series).toEqual([]);
  });
});
