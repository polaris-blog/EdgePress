import { Hono } from "hono";
import type { AppBindings } from "../../types";
import { fail, intParam, ok } from "../../lib/http";
import { canManageSite, currentUser } from "../../middleware/auth";
import { getMigrationStatus } from "../../services/migrations";
import { listAuditLogs } from "../../repositories/stats";
import { listPluginLogs, getPluginStats } from "../../repositories/plugins";
import { getActiveTheme } from "../../repositories/themes";
import { getMediaStats } from "../../repositories/media";
import { getPostStats, publishDuePosts } from "../../repositories/posts";
import { getCommentStats } from "../../repositories/comments";
import { EDGEPRESS_VERSION } from "../../services/setup";
import { addAuditLog } from "../../repositories/stats";

const system = new Hono<AppBindings>();

system.use("*", async (c, next) => {
  const user = c.get("user");
  if (!user || !canManageSite(user)) return fail(c, "需要管理员权限。", 403);
  return next();
});

system.get("/", async (c) => {
  const env = c.env;
  const dbStart = Date.now();
  let databaseOk = true;
  let databaseError = "";
  try {
    await env.DB.prepare("SELECT 1").first();
  } catch (error) {
    databaseOk = false;
    databaseError = error instanceof Error ? error.message : String(error);
  }
  const dbLatency = Date.now() - dbStart;
  let kvOk = false;
  if (env.CACHE) {
    try {
      await env.CACHE.get("__edgepress_probe__");
      kvOk = true;
    } catch {
      kvOk = false;
    }
  }
  let r2Ok = false;
  if (env.STORAGE) {
    try {
      await env.STORAGE.head("__edgepress_probe__");
      r2Ok = true;
    } catch {
      r2Ok = false;
    }
  }
  const [migrations, audits, pluginLogs, pluginStats, theme, mediaStats, postStats, commentStats] = await Promise.all([
    getMigrationStatus(env),
    listAuditLogs(env, 30),
    listPluginLogs(env, undefined, 30),
    getPluginStats(env),
    getActiveTheme(env),
    getMediaStats(env),
    getPostStats(env),
    getCommentStats(env),
  ]);
  return ok(c, {
    version: EDGEPRESS_VERSION,
    environment: env.ENVIRONMENT ?? "production",
    bindings: {
      database: { bound: Boolean(env.DB), ok: databaseOk, latencyMs: dbLatency, error: databaseError },
      kv: { bound: Boolean(env.CACHE), ok: kvOk },
      r2: { bound: Boolean(env.STORAGE), ok: r2Ok },
      pluginRuntime: { available: true, engine: "quickjs" },
    },
    migrations,
    theme: { id: theme.pkg.id, name: theme.pkg.name, version: theme.version },
    content: { ...postStats, comments: commentStats, media: mediaStats },
    plugins: pluginStats,
    pluginLogs,
    auditLogs: audits,
    deployment: {
      note: "Worker 版本与部署历史请以 Cloudflare Dashboard 为准；EdgePress 不编造平台未提供的数据。",
      gitIntegration: "Cloudflare Workers Builds",
    },
  });
});

system.post("/publish-due", async (c) => {
  const changed = await publishDuePosts(c.env);
  if (changed > 0) {
    const { bumpContentVersion } = await import("../../repositories/settings");
    await bumpContentVersion(c.env);
  }
  await addAuditLog(c.env, {
    userId: currentUser(c).id,
    action: "system.publish_due",
    detail: `published=${changed}`,
  });
  return ok(c, { published: changed });
});

system.get("/migrations", async (c) => {
  return ok(c, await getMigrationStatus(c.env));
});

const REBUILD_BATCH = 50;

/**
 * Re-renders stored Markdown into sanitized HTML. Useful after upgrading the
 * renderer/sanitizer without asking users to touch a CLI. Work is capped per
 * request so a large site cannot exhaust Worker CPU/memory; the admin client
 * repeats the call until `remaining` reaches 0.
 */
system.post("/rebuild-html", async (c) => {
  const cursor = Math.max(0, intParam(c.req.query("cursor") ?? c.req.header("x-rebuild-cursor") ?? undefined, 0));
  const rows = await c.env.DB.prepare("SELECT id, content_md FROM posts WHERE id > ? ORDER BY id LIMIT ?")
    .bind(cursor, REBUILD_BATCH + 1)
    .all<{ id: number; content_md: string }>();
  const results = rows.results ?? [];
  const batch = results.slice(0, REBUILD_BATCH);
  const remaining = results.length > REBUILD_BATCH ? 1 : 0;
  const { renderMarkdown } = await import("../../lib/html");
  const statements: D1PreparedStatement[] = [];
  let nextCursor = cursor;
  for (const row of batch) {
    const rendered = renderMarkdown(row.content_md ?? "");
    nextCursor = row.id;
    statements.push(
      c.env.DB.prepare("UPDATE posts SET content_html = ?, reading_time = ? WHERE id = ?").bind(
        rendered.html,
        rendered.readingTime,
        row.id,
      ),
    );
  }
  if (statements.length) await c.env.DB.batch(statements);
  if (statements.length) {
    const { bumpContentVersion } = await import("../../repositories/settings");
    await bumpContentVersion(c.env);
  }
  if (!remaining) {
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "system.rebuild_html",
      detail: `last_batch=${statements.length} cursor=${nextCursor}`,
    });
  }
  return ok(c, { rebuilt: statements.length, cursor: nextCursor, remaining });
});

export default system;
