import app from "./app";
import type { Env } from "./types";
import { publishDuePosts } from "./repositories/posts";
import { cleanupSessions } from "./repositories/users";
import { cleanOldLogs, cleanOldStats } from "./repositories/stats";
import { run } from "./lib/db";
import { resetSchemaFlag, ensureSchema } from "./services/migrations";
import { clearInitCache } from "./services/setup";

/** Requests that never touch D1 can skip the schema check entirely. */
function needsDatabase(path: string): boolean {
  if (path.startsWith("/media/")) return false;
  if (path.startsWith("/static/")) return false;
  if (path.startsWith("/admin/assets/")) return false;
  if (path === "/favicon.svg") return false;
  return true;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (needsDatabase(new URL(request.url).pathname)) {
      try {
        // Pending migrations run on the first request of each isolate; the flag
        // inside ensureSchema keeps subsequent requests on the fast path.
        await ensureSchema(env);
      } catch (error) {
        console.error("Database schema check failed", error);
      }
    }
    return app.fetch(request, env, ctx);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        try {
          await ensureSchema(env);
          const published = await publishDuePosts(env);
          if (published > 0) {
            const { bumpContentVersion } = await import("./repositories/settings");
            await bumpContentVersion(env);
          }
          await cleanupSessions(env);
          await cleanOldStats(env);
          await cleanOldLogs(env);
          await run(env.DB, "DELETE FROM rate_limits WHERE expires_at < ?", new Date().toISOString());
          // Refresh planner statistics once a day. Without them SQLite ignores
          // the ordering indexes (e.g. idx_posts_updated) on large tables; the
          // cost is a single extra scan, and failures must not break the cron.
          if (new Date().getUTCHours() === 3) {
            await run(env.DB, "ANALYZE").catch(() => undefined);
          }
        } catch (error) {
          console.error("Scheduled maintenance failed", error);
        }
      })(),
    );
  },
};

export { app, resetSchemaFlag, clearInitCache };
