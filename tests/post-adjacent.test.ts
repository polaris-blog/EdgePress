import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ADJACENT_POSTS_SQL, getAdjacentPosts, type PostRecord } from "../src/worker/repositories/posts";
import type { Env } from "../src/worker/types";

function fakeEnv(rows: unknown[]) {
  const queries: string[] = [];
  let roundTrips = 0;
  const db = {
    prepare(sql: string) {
      return {
        bind() {
          queries.push(sql);
          return {
            all: async () => {
              roundTrips += 1;
              return { results: rows };
            },
            first: async () => {
              roundTrips += 1;
              return null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { env: { DB: db } as unknown as Env, queries, roundTrips: () => roundTrips };
}

function post(): PostRecord {
  return {
    id: 5,
    type: "post",
    title: "Current",
    slug: "current",
    content_md: "",
    content_html: "",
    excerpt: "",
    cover_image: "",
    status: "published",
    author_id: 1,
    category_id: 1,
    template: "post",
    allow_comments: 1,
    views: 0,
    reading_time: 1,
    published_at: "2026-01-05T00:00:00.000Z",
    created_at: "2026-01-05T00:00:00.000Z",
    updated_at: "2026-01-05T00:00:00.000Z",
    seo_title: "",
    seo_description: "",
    seo_keywords: "",
    canonical_url: "",
    og_image: "",
  };
}

describe("getAdjacentPosts", () => {
  it("resolves both neighbours in one round-trip", async () => {
    const { env, queries, roundTrips } = fakeEnv([
      { direction: "prev", title: "Older", slug: "older" },
      { direction: "next", title: "Newer", slug: "newer" },
    ]);
    const result = await getAdjacentPosts(env, post());
    expect(result.previous).toEqual({ title: "Older", slug: "older" });
    expect(result.next).toEqual({ title: "Newer", slug: "newer" });
    expect(roundTrips()).toBe(1);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("UNION ALL");
  });

  it("returns nulls when a neighbour is missing", async () => {
    const { env } = fakeEnv([{ direction: "prev", title: "Older", slug: "older" }]);
    const result = await getAdjacentPosts(env, post());
    expect(result.previous).toEqual({ title: "Older", slug: "older" });
    expect(result.next).toBeNull();
  });

  it("runs against the real migration schema", async () => {
    const sqlite = (await import("node:sqlite").catch(() => null)) as {
      DatabaseSync?: new (path: string) => {
        exec(sql: string): void;
        prepare(sql: string): { all(...params: unknown[]): unknown[] };
        close(): void;
      };
    } | null;
    if (!sqlite?.DatabaseSync) return; // Node <22: the shape is still asserted above.

    const db = new sqlite.DatabaseSync(":memory:");
    db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
    for (const [title, slug, at] of [
      ["Older", "older", "2026-01-01T00:00:00.000Z"],
      ["Current", "current", "2026-01-05T00:00:00.000Z"],
      ["Newer", "newer", "2026-01-09T00:00:00.000Z"],
    ] as [string, string, string][]) {
      db.exec(
        `INSERT INTO posts (type, title, slug, status, published_at, created_at, updated_at)
         VALUES ('post', '${title}', '${slug}', 'published', '${at}', '${at}', '${at}')`,
      );
    }
    const now = "2026-02-01T00:00:00.000Z";
    const current = "2026-01-05T00:00:00.000Z";
    const id = (db.prepare("SELECT id FROM posts WHERE slug = 'current'").all()[0] as { id: number }).id;
    const rows = db.prepare(ADJACENT_POSTS_SQL).all(now, current, id, now, current, id) as {
      direction: string;
      title: string;
    }[];
    expect(rows.find((row) => row.direction === "prev")?.title).toBe("Older");
    expect(rows.find((row) => row.direction === "next")?.title).toBe("Newer");
    expect(rows).toHaveLength(2);
    db.close();
  });
});
