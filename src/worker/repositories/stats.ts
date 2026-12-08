import type { Env } from "../types";
import { all, first, run } from "../lib/db";
import { dayKey, nowIso } from "../lib/dates";

export async function trackVisit(env: Env, path: string, postId?: number | null): Promise<void> {
  const date = dayKey();
  const cleanPath = path.split("?")[0].slice(0, 200);
  const statements = [
    env.DB.prepare(
      `INSERT INTO stats_daily (date, path, views) VALUES (?, ?, 1)
       ON CONFLICT(date, path) DO UPDATE SET views = views + 1`,
    ).bind(date, cleanPath),
    // Running lifetime total, incremented in the same batch so it can never
    // drift from the daily rows (and survives the 400-day pruning).
    env.DB.prepare("UPDATE stats_totals SET views = views + 1 WHERE id = 1"),
  ];
  if (postId) statements.push(env.DB.prepare("UPDATE posts SET views = views + 1 WHERE id = ?").bind(postId));
  // One batch = one round-trip for the fire-and-forget visit counter.
  await env.DB.batch(statements);
}

export async function getVisitStats(env: Env) {
  const [summary, series, top] = await Promise.all([
    // One statement for both numbers: the lifetime total comes from the
    // single-row counter (no full aggregate scan), and the daily fallback keeps
    // pre-migration databases working.
    first<{ total: number; today: number }>(
      env.DB,
      `SELECT
         COALESCE((SELECT views FROM stats_totals WHERE id = 1),
                  (SELECT SUM(views) FROM stats_daily), 0) AS total,
         COALESCE((SELECT SUM(views) FROM stats_daily WHERE date = ?), 0) AS today`,
      dayKey(),
    ),
    all<{ date: string; views: number }>(
      env.DB,
      "SELECT date, SUM(views) AS views FROM stats_daily GROUP BY date ORDER BY date DESC LIMIT 14",
    ),
    all<{ path: string; views: number }>(
      env.DB,
      "SELECT path, SUM(views) AS views FROM stats_daily GROUP BY path ORDER BY views DESC LIMIT 8",
    ),
  ]);
  return {
    total: summary?.total ?? 0,
    today: summary?.today ?? 0,
    series: series.reverse(),
    top,
  };
}

export async function addAuditLog(
  env: Env,
  input: {
    userId?: number | null;
    action: string;
    targetType?: string;
    targetId?: string | number;
    detail?: string;
    ip?: string;
  },
): Promise<void> {
  await run(
    env.DB,
    `INSERT INTO audit_logs (user_id, action, target_type, target_id, detail, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    input.userId ?? null,
    input.action,
    input.targetType ?? "",
    String(input.targetId ?? ""),
    input.detail ?? "",
    input.ip ?? "",
    nowIso(),
  );
}

export async function listAuditLogs(env: Env, limit = 30) {
  return all<{
    id: number;
    action: string;
    target_type: string;
    target_id: string;
    detail: string;
    ip: string;
    created_at: string;
    user_name: string | null;
  }>(
    env.DB,
    `SELECT a.*, u.display_name AS user_name FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC LIMIT ?`,
    limit,
  );
}

export async function cleanOldStats(env: Env): Promise<void> {
  const cutoff = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
  await run(env.DB, "DELETE FROM stats_daily WHERE date < ?", cutoff);
}

/**
 * Keeps audit/plugin logs from growing without bound (D1 storage + row reads
 * on the admin screens). Runs from the hourly cron trigger.
 */
export async function cleanOldLogs(env: Env): Promise<void> {
  const auditCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const pluginCutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM audit_logs WHERE created_at < ?").bind(auditCutoff),
    env.DB.prepare("DELETE FROM plugin_logs WHERE created_at < ?").bind(pluginCutoff),
  ]);
}

export async function hitRateLimit(
  env: Env,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const now = nowIso();
  const expires = new Date(Date.now() + windowSeconds * 1000).toISOString();
  try {
    // RETURNING keeps this to a single D1 round-trip (insert + read).
    const row = await first<{ count: number }>(
      env.DB,
      `INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         expires_at = CASE WHEN rate_limits.expires_at <= ? THEN excluded.expires_at ELSE rate_limits.expires_at END
       RETURNING count`,
      key,
      expires,
      now,
      now,
    );
    return (row?.count ?? 1) <= limit;
  } catch {
    return true;
  }
}

/**
 * Clears a counter after a successful action. Without this every successful
 * login would consume the per-account budget and the eighth login inside the
 * window would be rejected even though no password was ever guessed wrong.
 */
export async function resetRateLimit(env: Env, key: string): Promise<void> {
  try {
    await run(env.DB, "DELETE FROM rate_limits WHERE key = ?", key);
  } catch {
    // Best effort: a failed reset only keeps the counter for its window.
  }
}
