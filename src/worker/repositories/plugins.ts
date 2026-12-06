import type { Env } from "../types";
import { all, first, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { EXAMPLE_PLUGIN_MANIFEST, EXAMPLE_PLUGIN_SOURCE } from "../plugins/example";
import type { PluginManifest } from "../plugins/types";
import type { QuickJSPlugin } from "../plugins/quickjs";
import { cacheDelete, memo } from "../services/cache";
import { clearPluginState } from "./plugin-state";

export interface PluginRow {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  entry: string;
  manifest_json: string;
  source_code: string;
  status: "enabled" | "disabled";
  config_json: string;
  last_error: string;
  installed_at: string;
  updated_at: string;
  log_count?: number;
}

const CACHE_KEY = "plugins:enabled:v1";

/**
 * Per-isolate cache for the enabled plugin list. Every frontend render used to
 * issue a D1 query for this, so the list is cached.
 *
 * Correctness comes from a revision stamp (`MAX(updated_at)` of enabled rows):
 * an admin mutation touches `updated_at`, clears the local entry and the shared
 * revision memo, so the next read in *any* isolate reloads the list instead of
 * waiting for the TTL. The TTL only guards against a missed stamp.
 */
interface EnabledCache {
  revision: string;
  at: number;
  plugins: QuickJSPlugin[];
}

let enabledCache: EnabledCache | null = null;
const ENABLED_TTL_MS = 30_000;
/** One second of memoisation keeps a render to at most one revision query. */
const REVISION_TTL_SECONDS = 1;

async function pluginRevision(env: Env): Promise<string> {
  return memo("plugins:revision", REVISION_TTL_SECONDS, async () => {
    const row = await first<{ rev: string | null }>(
      env.DB,
      "SELECT MAX(updated_at) AS rev FROM plugins WHERE status = 'enabled'",
    );
    return row?.rev ?? "0";
  });
}

export function clearPluginRuntimeCache(): void {
  enabledCache = null;
}


function safeParse(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function parseManifest(value: string): PluginManifest | null {
  try {
    return JSON.parse(value) as PluginManifest;
  } catch {
    return null;
  }
}

/** Installs the QuickJS example on a fresh site. Existing user edits are kept. */
export async function seedPlugins(env: Env): Promise<void> {
  const timestamp = nowIso();
  await run(
    env.DB,
    `INSERT OR IGNORE INTO plugins
      (id, name, version, description, author, entry, manifest_json, source_code, status, config_json, installed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'quickjs', ?, ?, 'disabled', '{}', ?, ?)`,
    EXAMPLE_PLUGIN_MANIFEST.id,
    EXAMPLE_PLUGIN_MANIFEST.name,
    EXAMPLE_PLUGIN_MANIFEST.version,
    EXAMPLE_PLUGIN_MANIFEST.description,
    EXAMPLE_PLUGIN_MANIFEST.author,
    JSON.stringify(EXAMPLE_PLUGIN_MANIFEST),
    EXAMPLE_PLUGIN_SOURCE,
    timestamp,
    timestamp,
  );
  await backfillExamplePlugin(env);
  await cacheDelete(env.CACHE, [CACHE_KEY]);
  clearPluginRuntimeCache();
}

/**
 * Migration 0002 adds source_code to existing databases. Populate the old
 * built-in example row without touching a source the user already edited.
 */
export async function backfillExamplePlugin(env: Env): Promise<void> {
  try {
    await run(
      env.DB,
      `UPDATE plugins SET name = ?, version = ?, description = ?, author = ?,
         source_code = ?, entry = 'quickjs', manifest_json = ?, updated_at = ?
       WHERE id = ? AND source_code = ''`,
      EXAMPLE_PLUGIN_MANIFEST.name,
      EXAMPLE_PLUGIN_MANIFEST.version,
      EXAMPLE_PLUGIN_MANIFEST.description,
      EXAMPLE_PLUGIN_MANIFEST.author,
      EXAMPLE_PLUGIN_SOURCE,
      JSON.stringify(EXAMPLE_PLUGIN_MANIFEST),
      nowIso(),
      EXAMPLE_PLUGIN_MANIFEST.id,
    );
  } catch {
    // The source_code column may not exist before migration 0002.
  }
}

export async function listPlugins(env: Env) {
  const rows = await all<PluginRow>(env.DB, "SELECT * FROM plugins ORDER BY name ASC");
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    version: row.version,
    description: row.description,
    author: row.author,
    status: row.status,
    entry: row.entry || "quickjs",
    lastError: row.last_error,
    installedAt: row.installed_at,
    updatedAt: row.updated_at,
    config: safeParse(row.config_json),
    manifest: parseManifest(row.manifest_json),
    sourceLength: row.source_code?.length ?? 0,
  }));
}

export async function getPluginById(env: Env, id: string) {
  const row = await first<PluginRow>(env.DB, "SELECT * FROM plugins WHERE id = ?", id);
  return row ? toPluginDetail(row) : null;
}

function toPluginDetail(row: PluginRow) {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    description: row.description,
    author: row.author,
    status: row.status,
    entry: row.entry || "quickjs",
    lastError: row.last_error,
    installedAt: row.installed_at,
    updatedAt: row.updated_at,
    config: safeParse(row.config_json),
    manifest: parseManifest(row.manifest_json),
    source: row.source_code ?? "",
  };
}

/**
 * Every plugin with its source in one query. The backup export used to call
 * getPluginById() per plugin, which is an N+1 round-trip for no reason.
 */
export async function listPluginDetails(env: Env) {
  const rows = await all<PluginRow>(env.DB, "SELECT * FROM plugins ORDER BY name ASC");
  return rows.map(toPluginDetail);
}

export async function listEnabledPlugins(env: Env): Promise<QuickJSPlugin[]> {
  const revision = await pluginRevision(env);
  if (
    enabledCache &&
    enabledCache.revision === revision &&
    Date.now() - enabledCache.at < ENABLED_TTL_MS
  ) {
    return enabledCache.plugins;
  }
  const rows = await all<PluginRow>(
    env.DB,
    "SELECT id, source_code, config_json, manifest_json, version FROM plugins WHERE status = 'enabled' ORDER BY name ASC",
  );
  const plugins: QuickJSPlugin[] = [];
  for (const row of rows) {
    const manifest = parseManifest(row.manifest_json);
    if (!manifest || !row.source_code?.trim()) continue;
    plugins.push({
      id: row.id,
      source: row.source_code,
      config: safeParse(row.config_json),
      manifest,
    });
  }
  enabledCache = { revision, at: Date.now(), plugins };
  return plugins;
}

export async function createPlugin(env: Env, manifest: PluginManifest, source: string): Promise<void> {
  const timestamp = nowIso();
  await run(
    env.DB,
    `INSERT INTO plugins
      (id, name, version, description, author, entry, manifest_json, source_code, status, config_json, installed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'quickjs', ?, ?, 'disabled', '{}', ?, ?)`,
    manifest.id,
    manifest.name,
    manifest.version,
    manifest.description,
    manifest.author,
    JSON.stringify(manifest),
    source,
    timestamp,
    timestamp,
  );
  await cacheDelete(env.CACHE, [CACHE_KEY]);
  clearPluginRuntimeCache();
}

export async function updatePluginSource(
  env: Env,
  id: string,
  manifest: PluginManifest,
  source: string,
): Promise<void> {
  const existing = await first<PluginRow>(env.DB, "SELECT id FROM plugins WHERE id = ?", id);
  if (!existing) throw new Error("插件不存在");
  await run(
    env.DB,
    `UPDATE plugins SET name = ?, version = ?, description = ?, author = ?, entry = 'quickjs',
       manifest_json = ?, source_code = ?, last_error = '', updated_at = ?
     WHERE id = ?`,
    manifest.name,
    manifest.version,
    manifest.description,
    manifest.author,
    JSON.stringify(manifest),
    source,
    nowIso(),
    id,
  );
  clearPluginRuntimeCache();
}

export async function setPluginStatus(env: Env, id: string, status: "enabled" | "disabled"): Promise<void> {
  const plugin = await first<PluginRow>(env.DB, "SELECT id FROM plugins WHERE id = ?", id);
  if (!plugin) throw new Error("插件不存在");
  await run(env.DB, "UPDATE plugins SET status = ?, updated_at = ? WHERE id = ?", status, nowIso(), id);
  await cacheDelete(env.CACHE, [CACHE_KEY]);
  clearPluginRuntimeCache();
}

export async function updatePluginConfig(env: Env, id: string, config: Record<string, unknown>): Promise<void> {
  const plugin = await first<PluginRow>(env.DB, "SELECT id FROM plugins WHERE id = ?", id);
  if (!plugin) throw new Error("插件不存在");
  await run(env.DB, "UPDATE plugins SET config_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(config), nowIso(), id);
  clearPluginRuntimeCache();
}

export async function uninstallPlugin(env: Env, id: string): Promise<void> {
  const plugin = await first<PluginRow>(env.DB, "SELECT * FROM plugins WHERE id = ?", id);
  if (!plugin) throw new Error("插件不存在");
  if (plugin.status === "enabled") throw new Error("请先停用插件再卸载");
  await run(env.DB, "DELETE FROM plugins WHERE id = ?", id);
  await run(env.DB, "DELETE FROM plugin_logs WHERE plugin_id = ?", id);
  await clearPluginState(env, id);
  await cacheDelete(env.CACHE, [CACHE_KEY]);
  clearPluginRuntimeCache();
}

export async function logPlugin(
  env: Env,
  pluginId: string,
  level: "info" | "warn" | "error",
  message: string,
): Promise<void> {
  try {
    await run(
      env.DB,
      "INSERT INTO plugin_logs (plugin_id, level, message, created_at) VALUES (?, ?, ?, ?)",
      pluginId,
      level,
      message.slice(0, 1000),
      nowIso(),
    );
    if (level === "error") {
      await run(env.DB, "UPDATE plugins SET last_error = ?, updated_at = ? WHERE id = ?", message.slice(0, 500), nowIso(), pluginId);
    }
  } catch {
    // Logging must never break the request.
  }
}

/**
 * Writes one execution's logs in a single D1 batch. Plugins can emit several
 * entries per hook and audit lines are added for each outbound request, so the
 * per-row round trips dominated hook latency.
 */
export async function logPluginBatch(
  env: Env,
  pluginId: string,
  entries: { level: "info" | "warn" | "error"; message: string }[],
): Promise<void> {
  if (!entries.length) return;
  const timestamp = nowIso();
  const limited = entries.slice(0, 40);
  try {
    await env.DB.batch(
      limited.map((entry) =>
        env.DB.prepare("INSERT INTO plugin_logs (plugin_id, level, message, created_at) VALUES (?, ?, ?, ?)").bind(
          pluginId,
          entry.level,
          entry.message.slice(0, 1000),
          timestamp,
        ),
      ),
    );
    const error = limited.find((entry) => entry.level === "error");
    if (error) {
      await run(
        env.DB,
        "UPDATE plugins SET last_error = ?, updated_at = ? WHERE id = ?",
        error.message.slice(0, 500),
        timestamp,
        pluginId,
      );
    }
  } catch {
    // Logging must never break the request.
  }
}

export async function listPluginLogs(env: Env, pluginId?: string, limit = 100) {
  if (pluginId) {
    return all<{ id: number; plugin_id: string; level: string; message: string; created_at: string }>(
      env.DB,
      "SELECT * FROM plugin_logs WHERE plugin_id = ? ORDER BY created_at DESC LIMIT ?",
      pluginId,
      limit,
    );
  }
  return all<{ id: number; plugin_id: string; level: string; message: string; created_at: string }>(
    env.DB,
    "SELECT * FROM plugin_logs ORDER BY created_at DESC LIMIT ?",
    limit,
  );
}

export async function getPluginStats(env: Env) {
  const row = await first<{ total: number; enabled: number; errors: number }>(
    env.DB,
    `SELECT
       (SELECT COUNT(*) FROM plugins) AS total,
       (SELECT COUNT(*) FROM plugins WHERE status = 'enabled') AS enabled,
       (SELECT COUNT(*) FROM plugin_logs WHERE level = 'error') AS errors`,
  );
  return { total: row?.total ?? 0, enabled: row?.enabled ?? 0, errors: row?.errors ?? 0 };
}

export async function clearPluginLogs(env: Env): Promise<void> {
  await run(env.DB, "DELETE FROM plugin_logs");
}
