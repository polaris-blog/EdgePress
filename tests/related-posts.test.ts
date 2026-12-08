import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RELATED_POSTS_SQL, getRelatedPosts, type PostRecord } from "../src/worker/repositories/posts";
import type { Env } from "../src/worker/types";

function fakeEnv(rows: unknown[]) {
  let roundTrips = 0;
  const db = {
    prepare() {
      return {
        bind() {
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
  return { env: { DB: db } as unknown as Env, roundTrips: () => roundTrips };
}

function targetPost(): PostRecord {
  return {
    id: 6,
    type: "post",
    title: "Current",
    slug: "current",
    content_md: "",
    content_html: "",
    excerpt: "",
    cover_image: "",
    status: "published",
    author_id: null,
    category_id: 1,
    template: "post",
    allow_comments: 1,
    views: 0,
    reading_time: 1,
    published_at: "2026-01-06T00:00:00.000Z",
    created_at: "2026-01-06T00:00:00.000Z",
    updated_at: "2026-01-06T00:00:00.000Z",
    seo_title: "",
    seo_description: "",
    seo_keywords: "",
    canonical_url: "",
    og_image: "",
  };
}

describe("getRelatedPosts", () => {
  it("uses one query even when there are fewer matches than the limit", async () => {
    // Only one row comes back: the old implementation would then run a second
    // fill query because rows.length < limit.
    const { env, roundTrips } = fakeEnv([
      { id: 1, title: "Only", slug: "only", published_at: "2026-01-01T00:00:00.000Z" },
    ]);
    const rows = await getRelatedPosts(env, targetPost(), 3);
    expect(rows).toHaveLength(1);
    // 1 related query + 1 tag lookup (rows exist), never a second fill query.
    expect(roundTrips()).toBe(2);
  });

  it("prefers category/tag matches, then newest fillers, in real SQLite", async () => {
    const sqlite = (await import("node:sqlite").catch(() => null)) as {
      DatabaseSync?: new (path: string) => {
        exec(sql: string): void;
        prepare(sql: string): { all(...params: unknown[]): unknown[] };
        close(): void;
      };
    } | null;
    if (!sqlite?.DatabaseSync) return; // Node <22: round-trip assertion above still runs.

    const db = new sqlite.DatabaseSync(":memory:");
    db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
    // Foreign keys are enforced: the referenced categories must exist first.
    db.exec(
      `INSERT INTO categories (id, name, slug, description, sort_order, created_at)
       VALUES (1, 'Engineering', 'engineering', '', 0, '2026-01-01T00:00:00.000Z'),
              (9, 'Other', 'other', '', 0, '2026-01-01T00:00:00.000Z')`,
    );
    const insertPost = (title: string, slug: string, at: string, categoryId: number) =>
      db.exec(
        `INSERT INTO posts (type, title, slug, status, published_at, created_at, updated_at, category_id)
         VALUES ('post', '${title}', '${slug}', 'published', '${at}', '${at}', '${at}', ${categoryId})`,
      );
    // Target: category 1, tag "shared". p1 matches by category, p2 by tag,
    // p3..p5 are fillers ordered by date.
    insertPost("Target", "target", "2026-01-06T00:00:00.000Z", 1);
    insertPost("ByCategory", "by-category", "2026-01-05T00:00:00.000Z", 1);
    insertPost("ByTag", "by-tag", "2026-01-04T00:00:00.000Z", 9);
    insertPost("FillerNewest", "filler-newest", "2026-01-03T00:00:00.000Z", 9);
    insertPost("FillerOlder", "filler-older", "2026-01-02T00:00:00.000Z", 9);
    db.exec("INSERT INTO tags (name, slug, description, created_at) VALUES ('shared', 'shared', '', '2026-01-01T00:00:00.000Z')");
    db.exec(
      "INSERT INTO post_tags (post_id, tag_id) SELECT id, (SELECT id FROM tags WHERE slug = 'shared') FROM posts WHERE slug IN ('target','by-tag')",
    );

    const id = (db.prepare("SELECT id FROM posts WHERE slug = 'target'").all()[0] as { id: number }).id;
    const now = "2026-02-01T00:00:00.000Z";
    const rows = db.prepare(RELATED_POSTS_SQL).all(now, id, 1, id, 3) as { title: string }[];
    expect(rows.map((row) => row.title)).toEqual(["ByCategory", "ByTag", "FillerNewest"]);
    db.close();
  });
});
