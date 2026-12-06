import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings, Env } from "../../types";
import type { SiteSettings } from "../../../shared/types";
import { SETTINGS_META } from "../../../shared/settings";
import { fail, ok, errorMessage } from "../../lib/http";
import { canManageSite, currentUser } from "../../middleware/auth";
import {
  getSettings,
  saveSettings,
  bumpContentVersion,
  sanitizeImageUrl,
  MAX_HERO_IMAGES,
} from "../../repositories/settings";
import { addAuditLog } from "../../repositories/stats";
import { getPostStats } from "../../repositories/posts";
import { listCategories, listTags } from "../../repositories/taxonomies";
import { listThemes } from "../../repositories/themes";
import { listPluginDetails } from "../../repositories/plugins";
import { clearMemoryCache } from "../../services/cache";
import { runHook } from "../../plugins/runtime";
import { EDGEPRESS_VERSION } from "../../services/setup";
import {
  buildBackupIntegrity,
  buildSqlBackup,
  restoreBackup,
  validateBackup,
  type BackupPayload,
} from "../../services/backup";
import { applySqlBackup, parseSqlBackup } from "../../services/sql-restore";
import { rebuildAllFts } from "../../repositories/posts";

const settings = new Hono<AppBindings>();

settings.use("*", async (c, next) => {
  const user = c.get("user");
  if (!user || !canManageSite(user)) return fail(c, "需要管理员权限。", 403);
  return next();
});

settings.get("/", async (c) => {
  return ok(c, {
    settings: await getSettings(c.env, false),
    meta: SETTINGS_META,
  });
});

const linkSchema = z
  .array(
    z.object({
      label: z.string().min(1).max(40),
      url: z.string().min(1).max(300),
    }),
  )
  .max(30);

settings.put("/", async (c) => {
  const actor = currentUser(c);
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return fail(c, "请求体必须是 JSON。", 400);
  }
  if (!raw || typeof raw !== "object") return fail(c, "请求体必须是对象。", 400);
  const input = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const meta of SETTINGS_META) {
    if (!(meta.key in input)) continue;
    const value = input[meta.key];
    if (meta.type === "boolean") {
      patch[meta.key] = value === true || value === "true";
    } else if (meta.type === "number") {
      const num = Number(value);
      if (!Number.isFinite(num)) {
        errors.push(`${meta.label} 必须是数字。`);
        continue;
      }
      if (meta.key === "posts_per_page") {
        patch.posts_per_page = Math.min(50, Math.max(1, Math.round(num)));
      }
    } else if (meta.type === "image") {
      const raw = String(value ?? "").trim();
      if (!raw) {
        patch[meta.key] = "";
        continue;
      }
      const url = sanitizeImageUrl(raw);
      if (!url) {
        errors.push(`${meta.label} 必须是 http(s) 地址或以 / 开头的站内路径。`);
        continue;
      }
      patch[meta.key] = url;
    } else if (meta.type === "images") {
      const list = Array.isArray(value) ? value : [];
      const urls: string[] = [];
      for (const item of list) {
        const raw = String(item ?? "").trim();
        if (!raw) continue;
        const url = sanitizeImageUrl(raw);
        if (!url) {
          errors.push(`${meta.label} 中的“${raw.slice(0, 60)}”不是合法图片地址。`);
          break;
        }
        urls.push(url);
      }
      if (urls.length > MAX_HERO_IMAGES) {
        errors.push(`${meta.label} 最多 ${MAX_HERO_IMAGES} 张。`);
        continue;
      }
      patch[meta.key] = urls;
    } else if (meta.type === "json") {
      const parsed = linkSchema.safeParse(value);
      if (!parsed.success) {
        errors.push(`${meta.label} 必须是 {label, url} 数组。`);
        continue;
      }
      patch[meta.key] = parsed.data;
    } else {
      const text = String(value ?? "").slice(0, 1000);
      if (meta.key === "permalink_pattern") {
        const match = text.match(/^\/([a-z0-9-]+)\/\{slug\}$/i);
        const reserved = ["admin", "api", "page", "category", "tag", "search", "archive", "categories", "tags"];
        if (!match || reserved.includes(match[1].toLowerCase())) {
          errors.push("永久链接结构必须形如 /blog/{slug}，且前缀不能是系统保留路径。");
          continue;
        }
      }
      if (meta.key === "site_url" && text) {
        try {
          const url = new URL(text);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error("protocol");
        } catch {
          errors.push("站点 URL 必须是合法的 http(s) 地址。");
          continue;
        }
      }
      patch[meta.key] = text;
    }
  }
  if (errors.length) return fail(c, errors[0], 422, errors);
  try {
    // Fold the content-version bump into the same write batch instead of
    // saving twice (each save is a D1 batch + KV delete + KV write).
    // Read straight from D1: a cached value could be older than a concurrent
    // bump and would write a version that already has cached pages.
    const current = await getSettings(c.env, false);
    patch.content_version = String(Number(current.content_version || 0) + 1);
    const updated = await saveSettings(c.env, patch as Partial<SiteSettings>);
    clearMemoryCache();
    await addAuditLog(c.env, {
      userId: actor.id,
      action: "settings.updated",
      targetType: "settings",
      detail: Object.keys(patch).join(","),
    });
    return ok(c, { settings: updated });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

settings.post("/cache/clear", async (c) => {
  const actor = currentUser(c);
  let deleted = 0;
  if (c.env.CACHE) {
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      try {
        const list = await c.env.CACHE.list({ cursor, limit: 1000 });
        await Promise.all(list.keys.map((key) => c.env.CACHE!.delete(key.name).catch(() => undefined)));
        deleted += list.keys.length;
        cursor = list.list_complete ? undefined : list.cursor;
        if (!cursor) break;
      } catch {
        break;
      }
    }
  }
  clearMemoryCache();
  await bumpContentVersion(c.env);
  await runHook(c.env, "system.cacheCleared", {});
  await addAuditLog(c.env, { userId: actor.id, action: "system.cache_cleared", detail: `kv=${deleted}` });
  return ok(c, { cleared: deleted, kvBound: Boolean(c.env.CACHE) });
});

async function buildBackup(env: Env, version: string): Promise<BackupPayload> {
  const [siteSettings, postStats, categories, tags, themes, pluginDetails] = await Promise.all([
    getSettings(env, false),
    getPostStats(env),
    listCategories(env, false),
    listTags(env, false),
    listThemes(env),
    listPluginDetails(env),
  ]);
  const posts = await env.DB.prepare(
    `SELECT p.id, p.type, p.title, p.slug, p.content_md, p.content_html, p.excerpt, p.cover_image, p.status,
       p.category_id, p.template, p.featured, p.allow_comments, p.views, p.reading_time,
       p.published_at, p.created_at, p.updated_at,
       p.seo_title, p.seo_description, p.seo_keywords, p.canonical_url, p.og_image,
       COALESCE((SELECT group_concat(t.name, '|') FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                 WHERE pt.post_id = p.id), '') AS tag_names
     FROM posts p WHERE p.status <> 'trash' ORDER BY p.id`,
  ).all();
  const comments = await env.DB.prepare(
    "SELECT id, post_id, parent_id, author_name, content, status, created_at FROM comments ORDER BY id",
  ).all();
  const data = {
    generator: "EdgePress",
    version,
    exported_at: new Date().toISOString(),
    notes: [
      "此备份包含内容、分类、标签、设置、主题与插件元数据。",
      "不包含用户密码、Session、Secrets 或 R2 媒体文件。",
      "integrity.checksum 覆盖内容与配置；恢复前会重新计算并校验。",
    ],
    stats: postStats,
    settings: siteSettings,
    categories,
    tags,
    posts: ((posts.results ?? []) as Record<string, unknown>[]).map(({ tag_names, ...post }) => ({
      ...post,
      tags: String(tag_names ?? "")
        .split("|")
        .filter(Boolean),
    })),
    comments: comments.results ?? [],
    themes: themes.map((theme) => ({
      id: theme.id,
      name: theme.name,
      version: theme.version,
      status: theme.status,
      config: theme.config,
    })),
    plugins: pluginDetails.map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      author: plugin.author,
      status: plugin.status,
      entry: plugin.entry,
      manifest: plugin.manifest,
      source: plugin.source,
      config: plugin.config,
    })),
  } as unknown as BackupPayload;
  return { ...data, integrity: await buildBackupIntegrity(data) };
}

settings.get("/export", async (c) => {
  const payload = await buildBackup(c.env, EDGEPRESS_VERSION);
  return c.body(JSON.stringify(payload, null, 2), 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="edgepress-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    "cache-control": "no-store",
  });
});

settings.get("/export-sql", async (c) => {
  const payload = await buildBackup(c.env, EDGEPRESS_VERSION);
  return c.body(buildSqlBackup(payload), 200, {
    "content-type": "text/plain; charset=utf-8",
    "content-disposition": `attachment; filename="edgepress-backup-${new Date().toISOString().slice(0, 10)}.sql"`,
    "cache-control": "no-store",
  });
});

async function readBackupBody(c: { req: { text(): Promise<string> } }): Promise<{ payload?: BackupPayload; error?: string; status?: number }> {
  const raw = await c.req.text();
  if (raw.length > 12_000_000) return { error: "备份文件超过 12MB 限制。", status: 413 };
  try {
    return { payload: JSON.parse(raw) as BackupPayload };
  } catch {
    return { error: "不是有效的 JSON 备份文件。", status: 400 };
  }
}

settings.post("/restore/validate", async (c) => {
  const body = await readBackupBody(c);
  if (!body.payload) return fail(c, body.error ?? "备份无效。", body.status ?? 400);
  const report = await validateBackup(body.payload, EDGEPRESS_VERSION);
  return ok(c, report);
});

settings.post("/restore", async (c) => {
  const body = await readBackupBody(c);
  if (!body.payload) return fail(c, body.error ?? "备份无效。", body.status ?? 400);
  const actor = currentUser(c);
  try {
    const report = await restoreBackup(c.env, body.payload, actor.id, EDGEPRESS_VERSION);
    return ok(c, { restored: true, report });
  } catch (cause) {
    return fail(c, cause instanceof Error ? cause.message : "恢复失败。", 422);
  }
});

const MAX_SQL_UPLOAD = 12_000_000;

async function readSqlBody(c: { req: { text(): Promise<string> } }): Promise<{ text?: string; error?: string; status?: number }> {
  const raw = await c.req.text();
  if (raw.length > MAX_SQL_UPLOAD) return { error: "SQL 备份超过 12MB 限制。", status: 413 };
  return { text: raw };
}

/** Dry run: parses and validates without touching the database. */
settings.post("/restore/sql/validate", async (c) => {
  const body = await readSqlBody(c);
  if (body.text === undefined) return fail(c, body.error ?? "SQL 备份无效。", body.status ?? 400);
  const parsed = parseSqlBackup(body.text);
  if (!parsed.ok) return fail(c, parsed.error, 422);
  return ok(c, {
    valid: true,
    statements: parsed.plan.statements.length,
    tables: parsed.plan.tables,
    warnings: [
      "SQL 备份不包含 SHA-256 校验，只接受 EdgePress 导出的 .sql 文件。",
      "导入不会改动用户、Session 与 R2 媒体；所有语句均为幂等写入，失败后可重新导入。",
    ],
  });
});

settings.post("/restore/sql", async (c) => {
  const actor = currentUser(c);
  const body = await readSqlBody(c);
  if (body.text === undefined) return fail(c, body.error ?? "SQL 备份无效。", body.status ?? 400);
  const parsed = parseSqlBackup(body.text);
  if (!parsed.ok) return fail(c, parsed.error, 422);
  try {
    const applied = await applySqlBackup(c.env, parsed.plan);
    // The snapshot carries its own FTS rows, but rebuilding keeps the index in
    // sync with whatever the merge produced.
    await rebuildAllFts(c.env);
    await bumpContentVersion(c.env);
    clearMemoryCache();
    await addAuditLog(c.env, {
      userId: actor.id,
      action: "backup.restored_sql",
      targetType: "backup",
      detail: `statements=${applied}, tables=${Object.entries(parsed.plan.tables)
        .map(([table, count]) => `${table}:${count}`)
        .join(",")}`,
    });
    return ok(c, { restored: true, applied, tables: parsed.plan.tables });
  } catch (cause) {
    return fail(c, cause instanceof Error ? cause.message : "SQL 恢复失败。", 422);
  }
});

export default settings;
