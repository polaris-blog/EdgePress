-- Per-plugin key/value state (ctx.store). Rows are namespaced by plugin_id and
-- removed when the plugin is uninstalled.
CREATE TABLE IF NOT EXISTS plugin_state (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);
