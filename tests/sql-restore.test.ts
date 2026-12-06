import { describe, expect, it } from "vitest";
import { buildSqlBackup, type BackupPayload } from "../src/worker/services/backup";
import { SQL_BACKUP_HEADER, applySqlBackup, parseSqlBackup } from "../src/worker/services/sql-restore";
import type { Env } from "../src/worker/types";

const timestamp = "2026-01-01T00:00:00.000Z";

function samplePayload(): BackupPayload {
  return {
    generator: "EdgePress",
    version: "1.0.0",
    exported_at: timestamp,
    settings: { site_title: "EdgePress Test", posts_per_page: 8 },
    categories: [
      { id: 1, name: "工程", slug: "engineering", description: "d", sort_order: 10, created_at: timestamp },
    ],
    tags: [{ id: 1, name: "Cloudflare", slug: "cloudflare", description: "", created_at: timestamp }],
    posts: [
      {
        id: 1,
        type: "post",
        title: "Hello",
        slug: "hello",
        content_md: "# Hello\n\nBody",
        content_html: "<h1>Hello</h1>",
        excerpt: "Hello",
        cover_image: "",
        status: "published",
        category_id: 1,
        template: "post",
        featured: false,
        allow_comments: true,
        views: 3,
        reading_time: 1,
        published_at: timestamp,
        created_at: timestamp,
        updated_at: timestamp,
        seo_title: "",
        seo_description: "",
        seo_keywords: "",
        canonical_url: "",
        og_image: "",
        tags: ["Cloudflare"],
      },
    ],
    comments: [
      { id: 1, post_id: 1, parent_id: null, author_name: "R", content: "Nice", status: "approved", created_at: timestamp },
    ],
    themes: [],
    plugins: [],
  };
}

describe("parseSqlBackup", () => {
  it("accepts the file produced by buildSqlBackup", () => {
    const parsed = parseSqlBackup(buildSqlBackup(samplePayload()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.statements.length).toBeGreaterThan(5);
    expect(parsed.plan.tables.posts).toBe(1);
    expect(parsed.plan.tables.comments).toBe(1);
    expect(parsed.plan.tables.settings).toBeGreaterThan(1);
    // Transaction wrappers are dropped: D1 batches cannot nest transactions.
    expect(parsed.plan.statements.some((sql) => /^(BEGIN|COMMIT)/i.test(sql))).toBe(false);
  });

  it("keeps a semicolon inside quoted content intact", () => {
    const payload = samplePayload();
    (payload.posts![0] as Record<string, unknown>).content_md = "a; b -- c";
    const parsed = parseSqlBackup(buildSqlBackup(payload));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const post = parsed.plan.statements.find((sql) => sql.startsWith("INSERT OR REPLACE INTO posts"));
    expect(post).toContain("a; b -- c");
  });

  it("rejects files without the EdgePress header", () => {
    const result = parseSqlBackup("DROP TABLE posts;");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("文件头");
  });

  it("rejects statements outside the export whitelist", () => {
    for (const statement of [
      "DROP TABLE posts",
      "DELETE FROM posts",
      "UPDATE users SET role = 'super_admin'",
      "INSERT INTO users (id) VALUES (1)",
      "PRAGMA foreign_keys = OFF",
    ]) {
      const result = parseSqlBackup(`${SQL_BACKUP_HEADER}\n${statement};`);
      expect(result.ok, statement).toBe(false);
    }
  });

  it("rejects an empty file", () => {
    expect(parseSqlBackup(`${SQL_BACKUP_HEADER}\n`).ok).toBe(false);
  });
});

describe("applySqlBackup", () => {
  it("runs statements in bounded batches", async () => {
    const batches: string[][] = [];
    const db = {
      prepare(sql: string) {
        return { sql };
      },
      async batch(statements: { sql: string }[]) {
        batches.push(statements.map((statement) => statement.sql));
        return [];
      },
    } as unknown as D1Database;
    const env = { DB: db } as unknown as Env;
    const statements = Array.from({ length: 250 }, (_, index) => `INSERT OR REPLACE INTO tags (id) VALUES (${index})`);
    const applied = await applySqlBackup(env, { statements, tables: { tags: statements.length } });
    expect(applied).toBe(250);
    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 50]);
  });

  it("reports how many statements were already applied on failure", async () => {
    let calls = 0;
    const db = {
      prepare(sql: string) {
        return { sql };
      },
      async batch(statements: { sql: string }[]) {
        calls += 1;
        if (calls === 2) throw new Error("constraint failed");
        return [];
      },
    } as unknown as D1Database;
    const env = { DB: db } as unknown as Env;
    const statements = Array.from({ length: 150 }, () => "INSERT OR REPLACE INTO tags (id) VALUES (1)");
    await expect(applySqlBackup(env, { statements, tables: {} })).rejects.toThrow(/幂等|constraint failed/);
  });
});
