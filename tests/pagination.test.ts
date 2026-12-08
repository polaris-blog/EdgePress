import { describe, expect, it } from "vitest";
import { MAX_PAGE, normalizePage, pageOffset } from "../src/worker/lib/pagination";
import { listPostsAdmin, listPublished, searchPublished } from "../src/worker/repositories/posts";
import type { Env } from "../src/worker/types";

interface BoundCall {
  sql: string;
  values: unknown[];
}

/** Minimal D1 stand-in that records bindings and counts network round-trips. */
function fakeDb(handler: (sql: string) => { rows?: unknown[]; row?: unknown }): {
  db: D1Database;
  calls: BoundCall[];
  roundTrips: () => number;
} {
  const calls: BoundCall[] = [];
  let trips = 0;
  const db = {
    prepare(sql: string) {
      const statement = (values: unknown[]) => ({
        sql,
        values,
        all: async () => {
          trips += 1;
          return { results: handler(sql).rows ?? [] };
        },
        first: async () => {
          trips += 1;
          return handler(sql).row ?? null;
        },
      });
      return {
        bind(...values: unknown[]) {
          calls.push({ sql, values });
          return statement(values);
        },
        ...statement([]),
      };
    },
    // Repositories send COUNT + page query as one batch (single round-trip).
    async batch(statements: { sql: string }[]) {
      trips += 1;
      return statements.map((item) => {
        const answer = handler(item.sql);
        if (/COUNT\(/i.test(item.sql)) {
          return { results: answer.row !== undefined ? [answer.row] : [] };
        }
        return { results: answer.rows ?? [] };
      });
    },
  } as unknown as D1Database;
  return { db, calls, roundTrips: () => trips };
}

describe("normalizePage", () => {
  it("keeps integers and falls back to page 1", () => {
    expect(normalizePage(undefined)).toBe(1);
    expect(normalizePage("abc")).toBe(1);
    expect(normalizePage(0)).toBe(1);
    expect(normalizePage(-5)).toBe(1);
    expect(normalizePage(3)).toBe(3);
    expect(normalizePage("7")).toBe(7);
  });

  it("truncates fractional pages so OFFSET stays an integer", () => {
    expect(normalizePage(1.1)).toBe(1);
    expect(normalizePage("2.9")).toBe(2);
  });

  it("caps absurd page numbers", () => {
    expect(normalizePage(10 ** 12)).toBe(MAX_PAGE);
  });

  it("computes integer offsets", () => {
    expect(pageOffset(1, 8)).toBe(0);
    expect(pageOffset(3, 8)).toBe(16);
    expect(pageOffset(1.1, 8)).toBe(0);
    expect(Number.isInteger(pageOffset(1.3, 8))).toBe(true);
  });
});

describe("listPublished pagination", () => {
  it("binds an integer offset even for a fractional page", async () => {
    const { db, calls } = fakeDb(() => ({ rows: [], row: { n: 0 } }));
    const env = { DB: db } as unknown as Env;
    const result = await listPublished(env, { page: 1.3, perPage: 8 });
    const listCall = calls.find((call) => call.sql.includes("LIMIT ? OFFSET ?"));
    expect(listCall).toBeDefined();
    const offset = listCall!.values.at(-1);
    expect(typeof offset).toBe("number");
    expect(Number.isInteger(offset)).toBe(true);
    expect(result.page).toBe(1);
  });

  it("fetches count and rows in a single round-trip", async () => {
    const { db, roundTrips } = fakeDb(() => ({ rows: [], row: { n: 0 } }));
    const env = { DB: db } as unknown as Env;
    await listPublished(env, { page: 1, perPage: 8 });
    // Count + page query arrive in one batch (one round-trip). With no rows the
    // tag lookup is skipped; the old code paid a separate round-trip for COUNT.
    expect(roundTrips()).toBe(1);
  });
});

describe("listPostsAdmin", () => {
  it("skips the tag query when the caller does not render tags", async () => {
    const { db, roundTrips } = fakeDb(() => ({
      rows: [{ id: 1, title: "Post", slug: "post" }],
      row: { n: 1 },
    }));
    const env = { DB: db } as unknown as Env;
    const result = await listPostsAdmin(env, { type: "post", page: 1, perPage: 20, withTags: false });
    expect(result.items[0]?.tags).toEqual([]);
    // One batch (count + rows) and no tag lookup.
    expect(roundTrips()).toBe(1);
  });
});

describe("searchPublished pagination", () => {
  it("keeps the FTS total when an offset page is empty", async () => {
    const { db, calls } = fakeDb((sql) => {
      if (sql.includes("posts_fts MATCH")) {
        // 30 hits exist, but this page is past the last one.
        return sql.includes("COUNT(*)") ? { row: { n: 30 } } : { rows: [] };
      }
      return sql.includes("COUNT(*)") ? { row: { n: 2 } } : { rows: [] };
    });
    const env = { DB: db } as unknown as Env;
    const result = await searchPublished(env, "edge", 5, 10);
    expect(result.total).toBe(30);
    expect(result.totalPages).toBe(3);
    expect(result.items).toEqual([]);
    // The LIKE fallback must not run: it would report a different total.
    expect(calls.some((call) => call.sql.includes("LIKE ?"))).toBe(false);
  });

  it("falls back to LIKE when FTS has no match at all", async () => {
    const { db, calls } = fakeDb((sql) => {
      if (sql.includes("posts_fts MATCH")) return sql.includes("COUNT(*)") ? { row: { n: 0 } } : { rows: [] };
      return sql.includes("COUNT(*)") ? { row: { n: 2 } } : { rows: [] };
    });
    const env = { DB: db } as unknown as Env;
    const result = await searchPublished(env, "edge", 1, 10);
    expect(result.total).toBe(2);
    expect(calls.some((call) => call.sql.includes("LIKE ?"))).toBe(true);
  });
});
