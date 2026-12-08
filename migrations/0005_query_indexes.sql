-- EdgePress query indexes (migration 0005)
--
-- Every index here maps to a query that ships in the Worker. They are added as
-- a separate migration (never editing 0001) and use IF NOT EXISTS so applying
-- them to an existing database is idempotent.

-- Admin content list: WHERE type = ? [AND status ...] ORDER BY updated_at DESC.
-- Without it the planner scans the whole posts table and sorts for every page
-- of the dashboard list.
CREATE INDEX IF NOT EXISTS idx_posts_updated ON posts(updated_at DESC);

-- Adjacent-post navigation and any "type + status ordered by publish time"
-- lookup: WHERE type = 'post' AND status ... AND published_at < ? ORDER BY
-- published_at DESC LIMIT 1. The two existing indexes each cover only half of
-- the filter, so the planner had to sort.
CREATE INDEX IF NOT EXISTS idx_posts_type_status_date ON posts(type, status, published_at DESC);

-- Media library: ORDER BY created_at DESC LIMIT n (with optional name filter).
CREATE INDEX IF NOT EXISTS idx_media_created ON media(created_at DESC);

-- Hourly cron: DELETE FROM rate_limits WHERE expires_at < ?. The table only has
-- a primary key, so cleanup was a full scan.
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits(expires_at);

-- System page "recent plugin logs" (no plugin filter): ORDER BY created_at
-- DESC LIMIT n. idx_plugin_logs is (plugin_id, created_at), unusable here.
CREATE INDEX IF NOT EXISTS idx_plugin_logs_created ON plugin_logs(created_at DESC);
