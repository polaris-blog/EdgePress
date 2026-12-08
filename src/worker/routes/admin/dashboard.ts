import { Hono } from "hono";
import type { AppBindings } from "../../types";
import { ok } from "../../lib/http";
import { canManageAllContent, currentUser } from "../../middleware/auth";
import { getPostStats, listPostsAdmin } from "../../repositories/posts";
import { getCommentStats, getPendingComments } from "../../repositories/comments";
import { getVisitStats, listAuditLogs } from "../../repositories/stats";
import { getMediaStats } from "../../repositories/media";
import { getPluginStats } from "../../repositories/plugins";
import { getMigrationStatus } from "../../services/migrations";
import { getActiveTheme } from "../../repositories/themes";
import { EDGEPRESS_VERSION } from "../../services/setup";

const dashboard = new Hono<AppBindings>();

dashboard.get("/", async (c) => {
  const env = c.env;
  const user = currentUser(c);
  // Audit logs and pending comments contain IPs and emails: only editors and
  // above may see them. Contributors still get their own content stats.
  const canModerate = canManageAllContent(user);
  const started = Date.now();
  let dbOk = true;
  let dbError = "";
  try {
    await env.DB.prepare("SELECT 1").first();
  } catch (error) {
    dbOk = false;
    dbError = error instanceof Error ? error.message : String(error);
  }
  const latency = Date.now() - started;
  const [postStats, commentStats, visits, mediaStats, pluginStats, recentPosts, pendingComments, migrations, theme, audits] =
    await Promise.all([
      getPostStats(env),
      getCommentStats(env),
      getVisitStats(env),
      getMediaStats(env),
      getPluginStats(env),
      // The dashboard list shows title/time/status only, so skip the tag query.
      listPostsAdmin(env, {
        type: "post",
        page: 1,
        perPage: 5,
        authorId: canModerate ? undefined : user.id,
        withTags: false,
      }),
      canModerate ? getPendingComments(env, 4) : Promise.resolve([]),
      getMigrationStatus(env),
      getActiveTheme(env),
      canModerate ? listAuditLogs(env, 6) : Promise.resolve([]),
    ]);

  return ok(c, {
    stats: {
      posts: postStats.posts,
      pages: postStats.pages,
      published: postStats.published,
      drafts: postStats.drafts,
      comments: commentStats.total,
      pendingComments: commentStats.pending,
      approvedComments: commentStats.approved,
      views: visits.total,
      todayViews: visits.today,
      media: mediaStats.total,
      mediaBytes: mediaStats.bytes,
      plugins: pluginStats,
    },
    series: visits.series,
    topPages: visits.top,
    recentPosts: recentPosts.items,
    pendingComments,
    system: {
      database: { ok: dbOk, latencyMs: latency, error: dbError },
      kv: Boolean(env.CACHE),
      r2: Boolean(env.STORAGE),
      pluginRuntime: true,
      theme: { id: theme.pkg.id, name: theme.pkg.name, version: theme.version },
      migrations: {
        applied: migrations.applied.length,
        pending: migrations.pending.length,
        latest: migrations.applied[migrations.applied.length - 1]?.id ?? null,
      },
      version: EDGEPRESS_VERSION,
      environment: env.ENVIRONMENT ?? "production",
    },
    auditLogs: audits,
  });
});

export default dashboard;
