-- Lifetime view counter (migration 0006)
--
-- `stats_daily` is pruned after 400 days, so `SUM(stats_daily.views)` is only a
-- 400-day window, not the site's lifetime total. The running total is kept in a
-- single-row table that is incremented in the same batch as the daily upsert, so
-- it never needs a full aggregate scan and survives the pruning.
CREATE TABLE IF NOT EXISTS stats_totals (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  views INTEGER NOT NULL DEFAULT 0
);

-- Seed from existing data; oracle: the first application copies the 400-day sum,
-- subsequent runs keep the current value (INSERT OR IGNORE).
INSERT OR IGNORE INTO stats_totals (id, views) SELECT 1, COALESCE(SUM(views), 0) FROM stats_daily;
