import { describe, expect, it } from "vitest";
import { MAX_PAGE, normalizePage, pageOffset } from "../src/worker/lib/pagination";
import { listPublished, searchPublished } from "../src/worker/repositories/posts";
import type { Env } from "../src/worker/types";

interface BoundCall {
  sql: string;
  values: unknown[];
}

/** Minimal D1 stand-in that records bindings and answers from a handler. */
function fakeDb(handler: (sql: string) => { rows?: unknown[]; row?: unknown }): {
  db: D1Database;
  calls: BoundCall[];
} {
  const calls: BoundCall[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          calls.push({ sql, values });
          const answer = handler(sql);
          return {
            all: async () => ({ results: answer.rows ?? [] }),
            first: async () => answer.row ?? null,
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db, calls };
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
