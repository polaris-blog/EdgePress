import type { Env } from "../types";
import { all, first, run } from "../lib/db";
import { nowIso } from "../lib/dates";

export interface PluginStateRow {
  key: string;
  value: string;
  updated_at: string;
}

export async function countPluginState(env: Env, pluginId: string): Promise<number> {
  const row = await first<{ n: number }>(
    env.DB,
    "SELECT COUNT(*) AS n FROM plugin_state WHERE plugin_id = ?",
    pluginId,
  );
  return row?.n ?? 0;
}

export async function getPluginState(env: Env, pluginId: string, key: string): Promise<PluginStateRow | null> {
  return first<PluginStateRow>(
    env.DB,
    "SELECT key, value, updated_at FROM plugin_state WHERE plugin_id = ? AND key = ?",
    pluginId,
    key,
  );
}

/** Upserts one key; callers enforce the per-plugin key budget. */
export async function putPluginState(env: Env, pluginId: string, key: string, value: string): Promise<void> {
  await run(
    env.DB,
    `INSERT INTO plugin_state (plugin_id, key, value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    pluginId,
    key,
    value,
    nowIso(),
  );
}

export async function deletePluginState(env: Env, pluginId: string, key: string): Promise<boolean> {
  const existing = await getPluginState(env, pluginId, key);
  if (!existing) return false;
  await run(env.DB, "DELETE FROM plugin_state WHERE plugin_id = ? AND key = ?", pluginId, key);
  return true;
}

export async function listPluginStateKeys(env: Env, pluginId: string): Promise<string[]> {
  const rows = await all<{ key: string }>(
    env.DB,
    "SELECT key FROM plugin_state WHERE plugin_id = ? ORDER BY key ASC",
    pluginId,
  );
  return rows.map((row) => row.key);
}

export async function clearPluginState(env: Env, pluginId: string): Promise<void> {
  await run(env.DB, "DELETE FROM plugin_state WHERE plugin_id = ?", pluginId);
}
