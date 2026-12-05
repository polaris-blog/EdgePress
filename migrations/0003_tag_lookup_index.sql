-- Tag pages filter by tag_id, but the primary key of post_tags is
-- (post_id, tag_id): without this index every tag listing scans the table.
CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags(tag_id);
