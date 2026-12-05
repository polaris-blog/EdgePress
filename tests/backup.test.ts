import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildBackupIntegrity,
  buildSqlBackup,
  validateBackup,
  type BackupPayload,
} from "../src/worker/services/backup";

const timestamp = "2026-11-29T00:00:00.000Z";

function sampleBackup(): BackupPayload {
  return {
    generator: "EdgePress",
    version: "1.0.0",
    exported_at: timestamp,
    notes: [],
    settings: { site_title: "EdgePress Test", posts_per_page: 8 },
    categories: [
      { id: 1, name: "工程实践", slug: "engineering", description: "", sort_order: 0, created_at: timestamp },
    ],
    tags: [{ id: 1, name: "Cloudflare", slug: "cloudflare", description: "", created_at: timestamp }],
    posts: [
      {
        id: 1,
        type: "post",
        title: "Hello Edge",
        slug: "hello-edge",
        content_md: "# Hello 'Edge'\n\nBody",
        content_html: "<h1>Hello &#x27;Edge&#x27;</h1><p>Body</p>",
        excerpt: "Hello Edge",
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
      {
        id: 1,
        post_id: 1,
        parent_id: null,
        author_name: "Reader",
        content: "Nice post",
        status: "approved",
        created_at: timestamp,
      },
    ],
    themes: [{ id: "default", name: "Default", version: "1.0.0", status: "active" }],
    plugins: [{ id: "example-plugin", name: "Example", version: "1.0.0", status: "disabled" }],
  };
}

async function signedBackup(): Promise<BackupPayload> {
  const payload = sampleBackup();
  payload.integrity = await buildBackupIntegrity(payload);
  return payload;
}

describe("backup integrity", () => {
  it("accepts a signed backup and reports counts", async () => {
    const report = await validateBackup(await signedBackup(), "1.0.0");
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.counts.posts).toBe(1);
    expect(report.counts.pages).toBe(0);
    expect(report.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects modified content", async () => {
    const payload = await signedBackup();
    (payload.posts![0] as Record<string, unknown>).title = "Tampered";
    const report = await validateBackup(payload, "1.0.0");
    expect(report.ok).toBe(false);
    expect(report.errors.join(" ")).toContain("完整性校验失败");
  });

  it("rejects backups from another generator or with invalid records", async () => {
    const payload = await signedBackup();
    payload.generator = "OtherCMS";
    (payload.posts![0] as Record<string, unknown>).status = "unknown";
    const report = await validateBackup(payload, "1.0.0");
    expect(report.ok).toBe(false);
    expect(report.errors.join(" ")).toContain("generator");
    expect(report.errors.join(" ")).toContain("状态无效");
  });

  it("warns about comments referencing posts outside the backup", async () => {
    const payload = await signedBackup();
    (payload.comments![0] as Record<string, unknown>).post_id = 999;
    const report = await validateBackup(payload, "1.0.0");
    expect(report.warnings.join(" ")).toContain("备份外的文章");
  });

  it("builds a SQL snapshot that excludes users and sessions", () => {
    const sql = buildSqlBackup(sampleBackup());
    expect(sql).toContain("BEGIN TRANSACTION;");
    expect(sql).toContain("INSERT OR REPLACE INTO posts");
    expect(sql).toContain("DELETE FROM posts_fts;");
    expect(sql).toContain("COMMIT;");
    expect(sql).not.toContain("INSERT INTO users");
    expect(sql).not.toContain("INSERT INTO sessions");
    expect(sql).toContain("Hello ''Edge''");
  });

  it("produces SQL that executes against the real migration schema", async () => {
    const sqlite = (await import("node:sqlite").catch(() => null)) as {
      DatabaseSync?: new (path: string) => {
        exec(sql: string): void;
        prepare(sql: string): { get(): unknown };
        close(): void;
      };
    } | null;
    if (!sqlite?.DatabaseSync) return; // Node <22: SQL syntax is still asserted above.
    const db = new sqlite.DatabaseSync(":memory:");
    db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
    db.exec(buildSqlBackup(sampleBackup()));
    const post = db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number };
    const comment = db.prepare("SELECT COUNT(*) AS n FROM comments").get() as { n: number };
    const fts = db.prepare("SELECT COUNT(*) AS n FROM posts_fts WHERE posts_fts MATCH 'Hello'").get() as { n: number };
    expect(post.n).toBe(1);
    expect(comment.n).toBe(1);
    expect(fts.n).toBe(1);
    db.close();
  });
});
