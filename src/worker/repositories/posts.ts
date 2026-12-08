import type { Env } from "../types";
import type { Paginated, PostStatus, PostSummary } from "../../shared/types";
import { all, count, countWithRows, first, placeholders, prepare, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { escapeLike, slugify, uniqueSlug } from "../lib/text";
import { normalizePage, pageOffset } from "../lib/pagination";
import { renderMarkdown, extractToc } from "../lib/html";

export interface PostRecord extends PostSummary {
  content_md: string;
  content_html: string;
  author_id: number | null;
  category_id: number | null;
  template: string;
  allow_comments: number;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
  canonical_url: string;
  og_image: string;
  author_email?: string;
  author_avatar?: string;
  author_bio?: string;
  toc?: { id: string; text: string; level: number }[];
}

const PUBLIC_CONDITION = "(p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= ?))";

const LIST_SELECT = `
  SELECT p.id, p.type, p.title, p.slug, p.excerpt, p.cover_image, p.status, p.featured,
         p.views, p.reading_time, p.published_at, p.created_at, p.updated_at,
         p.author_id, p.category_id, c.name AS category_name, c.slug AS category_slug,
         u.display_name AS author_name
  FROM posts p
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN users u ON u.id = p.author_id
`;

async function attachTags<T extends { id: number }>(env: Env, posts: T[]): Promise<(T & { tags: { id: number; name: string; slug: string }[] })[]> {
  if (!posts.length) return posts.map((post) => ({ ...post, tags: [] }));
  const ids = posts.map((post) => post.id);
  const rows = await all<{ post_id: number; id: number; name: string; slug: string }>(
    env.DB,
    `SELECT pt.post_id, t.id, t.name, t.slug FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
     WHERE pt.post_id IN (${placeholders(ids.length)}) ORDER BY t.name COLLATE NOCASE`,
    ...ids,
  );
  const grouped = new Map<number, { id: number; name: string; slug: string }[]>();
  for (const row of rows) {
    const list = grouped.get(row.post_id) ?? [];
    list.push({ id: row.id, name: row.name, slug: row.slug });
    grouped.set(row.post_id, list);
  }
  return posts.map((post) => ({ ...post, tags: grouped.get(post.id) ?? [] }));
}

export interface PostQuery {
  type?: "post" | "page";
  status?: string;
  q?: string;
  categoryId?: number;
  page?: number;
  perPage?: number;
  authorId?: number;
  /**
   * Attach tags with an extra query (default true). Admin tables and the
   * dashboard never read them, so they pass `false` to save one round-trip.
   */
  withTags?: boolean;
}

export async function listPostsAdmin(env: Env, query: PostQuery): Promise<Paginated<PostSummary>> {
  const page = normalizePage(query.page);
  const perPage = Math.min(100, Math.max(1, Math.trunc(query.perPage ?? 20)));
  const where: string[] = ["p.type = ?"];
  const params: unknown[] = [query.type ?? "post"];
  if (query.status && query.status !== "all") {
    where.push("p.status = ?");
    params.push(query.status);
  } else {
    where.push("p.status <> 'trash'");
  }
  if (query.q) {
    const like = `%${escapeLike(query.q)}%`;
    where.push("(p.title LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }
  if (query.categoryId) {
    where.push("p.category_id = ?");
    params.push(query.categoryId);
  }
  if (query.authorId) {
    where.push("p.author_id = ?");
    params.push(query.authorId);
  }
  const whereSql = where.join(" AND ");
  // One round-trip for count + rows instead of two sequential calls.
  const { total, rows } = await countWithRows<PostSummary>(
    env.DB,
    prepare(env.DB, `SELECT COUNT(*) AS n FROM posts p WHERE ${whereSql}`, ...params),
    prepare(
      env.DB,
      `${LIST_SELECT} WHERE ${whereSql} ORDER BY p.updated_at DESC LIMIT ? OFFSET ?`,
      ...params,
      perPage,
      pageOffset(page, perPage),
    ),
  );
  const items =
    query.withTags === false
      ? rows.map((row) => ({ ...row, tags: [] }))
      : await attachTags(env, rows);
  return {
    items,
    page,
    perPage,
    total,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

export async function listPublished(
  env: Env,
  options: {
    page?: number;
    perPage?: number;
    categorySlug?: string;
    tagSlug?: string;
    featured?: boolean;
  } = {},
): Promise<Paginated<PostSummary>> {
  const page = normalizePage(options.page);
  const perPage = Math.min(50, Math.max(1, Math.trunc(options.perPage ?? 8)));
  const now = nowIso();
  const where: string[] = ["p.type = 'post'", PUBLIC_CONDITION];
  const params: unknown[] = [now];
  if (options.categorySlug) {
    where.push("c.slug = ?");
    params.push(options.categorySlug);
  }
  if (options.featured) where.push("p.featured = 1");
  let join = "";
  if (options.tagSlug) {
    join = " JOIN post_tags pt ON pt.post_id = p.id JOIN tags t ON t.id = pt.tag_id ";
    where.push("t.slug = ?");
    params.push(options.tagSlug);
  }
  const whereSql = where.join(" AND ");
  const { total, rows } = await countWithRows<PostSummary>(
    env.DB,
    prepare(
      env.DB,
      `SELECT COUNT(DISTINCT p.id) AS n FROM posts p LEFT JOIN categories c ON c.id = p.category_id ${join} WHERE ${whereSql}`,
      ...params,
    ),
    prepare(
      env.DB,
      // GROUP BY is only needed when the tag join can fan out rows; without it
      // the clause forces an extra temp B-tree pass over the candidate set.
      `${LIST_SELECT} ${join} WHERE ${whereSql} ${join ? "GROUP BY p.id " : ""}ORDER BY p.featured DESC, p.published_at DESC LIMIT ? OFFSET ?`,
      ...params,
      perPage,
      pageOffset(page, perPage),
    ),
  );
  return {
    items: await attachTags(env, rows),
    page,
    perPage,
    total,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

export interface PostBrief {
  id: number;
  type: "post" | "page";
  title: string;
  slug: string;
  status: PostStatus;
  author_id: number | null;
}

/**
 * Permission/metadata lookup that skips Markdown + syntax highlighting.
 * Admin mutation routes only need ownership and status, and re-rendering the
 * article on every autosave is pure CPU waste on the free plan.
 */
export async function getPostBrief(env: Env, id: number): Promise<PostBrief | null> {
  return first<PostBrief>(
    env.DB,
    "SELECT id, type, title, slug, status, author_id FROM posts WHERE id = ?",
    id,
  );
}

export async function getPostAdmin(env: Env, id: number): Promise<PostRecord | null> {
  const row = await first<PostRecord>(
    env.DB,
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug, u.display_name AS author_name
     FROM posts p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN users u ON u.id = p.author_id
     WHERE p.id = ?`,
    id,
  );
  if (!row) return null;
  const [withTags] = await attachTags(env, [row]);
  // The stored HTML already carries the heading ids, so the TOC never needs a
  // second Markdown render on the admin/preview path.
  withTags.toc = extractToc(row.content_html ?? "");
  return withTags;
}

export async function getPostBySlug(env: Env, type: "post" | "page", slug: string): Promise<PostRecord | null> {
  const now = nowIso();
  const row = await first<PostRecord>(
    env.DB,
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug,
            u.display_name AS author_name, u.avatar_url AS author_avatar, u.bio AS author_bio
     FROM posts p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN users u ON u.id = p.author_id
     WHERE p.type = ? AND p.slug = ? AND ${type === "post" ? PUBLIC_CONDITION : "p.status = 'published'"}
     LIMIT 1`,
    type,
    slug,
    ...(type === "post" ? [now] : []),
  );
  if (!row) return null;
  const [withTags] = await attachTags(env, [row]);
  // Same as getPostAdmin: derive the TOC from stored HTML instead of re-parsing
  // the Markdown on every (uncached) page view.
  withTags.toc = extractToc(row.content_html ?? "");
  return withTags;
}

export async function ensureUniquePostSlug(
  env: Env,
  type: string,
  desired: string,
  excludeId?: number,
): Promise<string> {
  const base = slugify(desired);
  const rows = await all<{ slug: string }>(
    env.DB,
    "SELECT slug FROM posts WHERE type = ? AND slug LIKE ? AND id <> ?",
    type,
    `${base}%`,
    excludeId ?? 0,
  );
  return uniqueSlug(base, rows.map((row) => row.slug));
}

export interface PostInput {
  type: "post" | "page";
  title: string;
  slug: string;
  content_md: string;
  excerpt: string;
  cover_image: string;
  status: PostStatus;
  author_id: number;
  category_id: number | null;
  featured: boolean;
  allow_comments: boolean;
  published_at: string | null;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
  canonical_url: string;
  og_image: string;
  template: string;
}

/**
 * Resolves tags and rewrites the post->tag links with a bounded number of D1
 * round-trips (1 delete + 1 select + 1 insert batch + 1 select + 1 link batch)
 * instead of two queries per tag.
 */
async function syncTags(env: Env, postId: number, tagNames: string[]): Promise<string[]> {
  await run(env.DB, "DELETE FROM post_tags WHERE post_id = ?", postId);
  const names = [...new Set(tagNames.map((name) => name.trim()).filter(Boolean))].slice(0, 30);
  if (!names.length) return [];
  const pairs = names.map((name) => ({ name, slug: slugify(name) }));
  const slugs = [...new Set(pairs.map((pair) => pair.slug))];
  const selectTags = () =>
    all<{ id: number; name: string; slug: string }>(
      env.DB,
      `SELECT id, name, slug FROM tags WHERE slug IN (${placeholders(slugs.length)})`,
      ...slugs,
    );
  const bySlug = new Map((await selectTags()).map((tag) => [tag.slug, tag]));
  const missing = pairs.filter((pair) => !bySlug.has(pair.slug));
  if (missing.length) {
    const timestamp = nowIso();
    await env.DB.batch(
      missing.map((pair) =>
        env.DB.prepare(
          "INSERT OR IGNORE INTO tags (name, slug, description, created_at) VALUES (?, ?, '', ?)",
        ).bind(pair.name, pair.slug, timestamp),
      ),
    );
    for (const tag of await selectTags()) bySlug.set(tag.slug, tag);
  }
  const stored: string[] = [];
  const links: D1PreparedStatement[] = [];
  for (const pair of pairs) {
    const tag = bySlug.get(pair.slug);
    if (!tag?.id) continue;
    links.push(env.DB.prepare("INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)").bind(postId, tag.id));
    stored.push(tag.name);
  }
  if (links.length) await env.DB.batch(links);
  return stored;
}

async function rebuildFts(env: Env, postId: number, title: string, content: string, excerpt: string, tags: string[]) {
  await run(env.DB, "DELETE FROM posts_fts WHERE rowid = ?", postId);
  await run(
    env.DB,
    "INSERT INTO posts_fts (rowid, title, content, excerpt, tags) VALUES (?, ?, ?, ?, ?)",
    postId,
    title,
    content,
    excerpt,
    tags.join(" "),
  );
}

export async function createPost(env: Env, input: PostInput, tags: string[], userId: number): Promise<number> {
  const timestamp = nowIso();
  const rendered = renderMarkdown(input.content_md);
  const publishedAt =
    input.status === "published" ? input.published_at || timestamp : input.published_at;
  const result = await run(
    env.DB,
    `INSERT INTO posts (type, title, slug, content_md, content_html, excerpt, cover_image, status, author_id,
      category_id, template, featured, allow_comments, views, reading_time, published_at, created_at, updated_at,
      seo_title, seo_description, seo_keywords, canonical_url, og_image)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.type,
    input.title,
    input.slug,
    input.content_md,
    rendered.html,
    input.excerpt || rendered.excerpt,
    input.cover_image,
    input.status,
    input.author_id,
    input.category_id,
    input.template,
    input.featured ? 1 : 0,
    input.allow_comments ? 1 : 0,
    rendered.readingTime,
    publishedAt,
    timestamp,
    timestamp,
    input.seo_title,
    input.seo_description,
    input.seo_keywords,
    input.canonical_url,
    input.og_image,
  );
  const postId = Number(result.meta.last_row_id ?? 0);
  if (!postId) throw new Error("创建内容失败");
  const storedTags = await syncTags(env, postId, tags);
  await rebuildFts(env, postId, input.title, input.content_md, input.excerpt || rendered.excerpt, storedTags);
  await addRevision(env, postId, input.title, input.content_md, userId);
  return postId;
}

export async function updatePost(
  env: Env,
  id: number,
  input: PostInput,
  tags: string[],
  userId: number,
  options: { revision?: boolean } = {},
): Promise<void> {
  const timestamp = nowIso();
  const rendered = renderMarkdown(input.content_md);
  // Only the columns the update path reads: `SELECT *` pulled the full
  // content_html of a potentially 400KB article for nothing.
  const existing = await first<{ content_md: string; published_at: string | null }>(
    env.DB,
    "SELECT content_md, published_at FROM posts WHERE id = ?",
    id,
  );
  if (!existing) throw new Error("内容不存在");
  const publishedAt =
    input.status === "published" ? input.published_at || existing.published_at || timestamp : input.published_at;
  await run(
    env.DB,
    `UPDATE posts SET title = ?, slug = ?, content_md = ?, content_html = ?, excerpt = ?, cover_image = ?,
       status = ?, category_id = ?, template = ?, featured = ?, allow_comments = ?, reading_time = ?,
       published_at = ?, updated_at = ?, seo_title = ?, seo_description = ?, seo_keywords = ?,
       canonical_url = ?, og_image = ? WHERE id = ?`,
    input.title,
    input.slug,
    input.content_md,
    rendered.html,
    input.excerpt || rendered.excerpt,
    input.cover_image,
    input.status,
    input.category_id,
    input.template,
    input.featured ? 1 : 0,
    input.allow_comments ? 1 : 0,
    rendered.readingTime,
    publishedAt,
    timestamp,
    input.seo_title,
    input.seo_description,
    input.seo_keywords,
    input.canonical_url,
    input.og_image,
    id,
  );
  const storedTags = await syncTags(env, id, tags);
  await rebuildFts(env, id, input.title, input.content_md, input.excerpt || rendered.excerpt, storedTags);
  if (options.revision !== false && existing.content_md !== input.content_md) {
    await addRevision(env, id, input.title, input.content_md, userId);
  }
}

export async function setPostStatus(env: Env, id: number, status: PostStatus): Promise<void> {
  const timestamp = nowIso();
  if (status === "published") {
    const post = await first<{ published_at: string | null }>(env.DB, "SELECT published_at FROM posts WHERE id = ?", id);
    await run(
      env.DB,
      "UPDATE posts SET status = ?, published_at = ?, updated_at = ? WHERE id = ?",
      status,
      post?.published_at || timestamp,
      timestamp,
      id,
    );
  } else {
    await run(env.DB, "UPDATE posts SET status = ?, updated_at = ? WHERE id = ?", status, timestamp, id);
  }
}

export async function deletePost(env: Env, id: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM posts_fts WHERE rowid = ?").bind(id),
    env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id),
  ]);
}

export async function bulkAction(env: Env, ids: number[], action: "publish" | "draft" | "trash" | "delete"): Promise<void> {
  if (!ids.length) return;
  const timestamp = nowIso();
  const statements: D1PreparedStatement[] = [];
  if (action === "delete") {
    for (const id of ids) {
      statements.push(env.DB.prepare("DELETE FROM posts_fts WHERE rowid = ?").bind(id));
      statements.push(env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id));
    }
  } else if (action === "publish") {
    // Keep the original publish date when the post was already published.
    for (const id of ids) {
      statements.push(
        env.DB.prepare(
          "UPDATE posts SET status = 'published', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?",
        ).bind(timestamp, timestamp, id),
      );
    }
  } else {
    for (const id of ids) {
      statements.push(
        env.DB.prepare("UPDATE posts SET status = ?, updated_at = ? WHERE id = ?").bind(action, timestamp, id),
      );
    }
  }
  for (let index = 0; index < statements.length; index += 100) {
    await env.DB.batch(statements.slice(index, index + 100));
  }
}

async function addRevision(env: Env, postId: number, title: string, content: string, userId: number) {
  await run(
    env.DB,
    "INSERT INTO post_revisions (post_id, title, content_md, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
    postId,
    title,
    content,
    userId,
    nowIso(),
  );
  await run(
    env.DB,
    `DELETE FROM post_revisions WHERE post_id = ? AND id NOT IN
     (SELECT id FROM post_revisions WHERE post_id = ? ORDER BY created_at DESC LIMIT 20)`,
    postId,
    postId,
  );
}

export async function listRevisions(env: Env, postId: number) {
  return all<{ id: number; title: string; created_at: string; created_by: number | null; author_name: string | null }>(
    env.DB,
    `SELECT r.id, r.title, r.created_at, r.created_by, u.display_name AS author_name
     FROM post_revisions r LEFT JOIN users u ON u.id = r.created_by
     WHERE r.post_id = ? ORDER BY r.created_at DESC LIMIT 20`,
    postId,
  );
}

export async function getRevision(env: Env, postId: number, revisionId: number) {
  return first<{ id: number; title: string; content_md: string; created_at: string }>(
    env.DB,
    "SELECT id, title, content_md, created_at FROM post_revisions WHERE id = ? AND post_id = ?",
    revisionId,
    postId,
  );
}

/**
 * Both neighbours in one statement: two parallel queries still cost two D1
 * round-trips, and this runs for every uncached article page. Exported so the
 * real SQL can be exercised against SQLite in tests.
 */
export const ADJACENT_POSTS_SQL = `SELECT * FROM (
   SELECT 'prev' AS direction, title, slug FROM posts p
   WHERE p.type = 'post' AND ${PUBLIC_CONDITION} AND p.published_at < ? AND p.id <> ?
   ORDER BY p.published_at DESC LIMIT 1
 )
 UNION ALL
 SELECT * FROM (
   SELECT 'next' AS direction, title, slug FROM posts p
   WHERE p.type = 'post' AND ${PUBLIC_CONDITION} AND p.published_at > ? AND p.id <> ?
   ORDER BY p.published_at ASC LIMIT 1
 )`;

export async function getAdjacentPosts(env: Env, post: PostRecord) {
  const now = nowIso();
  const rows = await all<{ direction: string; title: string; slug: string }>(
    env.DB,
    ADJACENT_POSTS_SQL,
    now,
    post.published_at,
    post.id,
    now,
    post.published_at,
    post.id,
  );
  const pick = (direction: "prev" | "next") =>
    rows.find((row) => row.direction === direction) ?? null;
  const previous = pick("prev");
  const next = pick("next");
  return {
    previous: previous ? { title: previous.title, slug: previous.slug } : null,
    next: next ? { title: next.title, slug: next.slug } : null,
  };
}

/**
 * Related posts in a single query: matches by category/tag first, then the
 * newest remaining posts as filler. The previous implementation needed a second
 * query whenever fewer than `limit` matches existed (the common case on small
 * sites), costing an extra D1 round-trip per uncached article page.
 */
export const RELATED_POSTS_SQL = `${LIST_SELECT}
  WHERE p.type = 'post' AND ${PUBLIC_CONDITION} AND p.id <> ?
  ORDER BY
    CASE WHEN p.category_id = ? OR p.id IN (
      SELECT pt.post_id FROM post_tags pt
      WHERE pt.tag_id IN (SELECT tag_id FROM post_tags WHERE post_id = ?)
    ) THEN 0 ELSE 1 END,
    p.published_at DESC
  LIMIT ?`;

export async function getRelatedPosts(env: Env, post: PostRecord, limit = 3): Promise<PostSummary[]> {
  const now = nowIso();
  const rows = await all<PostSummary>(
    env.DB,
    RELATED_POSTS_SQL,
    now,
    post.id,
    post.category_id ?? -1,
    post.id,
    limit,
  );
  return attachTags(env, rows);
}

export async function searchPublished(env: Env, query: string, pageParam = 1, perPageParam = 10): Promise<Paginated<PostSummary & { highlight?: string }>> {
  const q = query.trim();
  const now = nowIso();
  const page = normalizePage(pageParam);
  const perPage = Math.min(50, Math.max(1, Math.trunc(perPageParam)));
  if (!q) return { items: [], page, perPage, total: 0, totalPages: 1 };
  const offset = pageOffset(page, perPage);
  const hasCjk = /[\u4e00-\u9fff]/.test(q);
  let total = 0;
  let rows: (PostSummary & { highlight?: string })[] = [];
  if (!hasCjk) {
    const match = q
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => `"${word.replace(/"/g, "")}"`)
      .join(" OR ");
    try {
      const result = await countWithRows<PostSummary>(
        env.DB,
        prepare(
          env.DB,
          `SELECT COUNT(*) AS n FROM posts_fts JOIN posts p ON p.id = posts_fts.rowid
           WHERE posts_fts MATCH ? AND p.type = 'post' AND ${PUBLIC_CONDITION}`,
          match,
          now,
        ),
        prepare(
          env.DB,
          `${LIST_SELECT} JOIN posts_fts ON posts_fts.rowid = p.id
           WHERE posts_fts MATCH ? AND p.type = 'post' AND ${PUBLIC_CONDITION}
           ORDER BY bm25(posts_fts) LIMIT ? OFFSET ?`,
          match,
          now,
          perPage,
          offset,
        ),
      );
      total = result.total;
      rows = result.rows;
    } catch (error) {
      console.error("FTS search failed:", error);
      rows = [];
    }
  }
  // Fall back to the LIKE scan only when FTS produced no matches at all. An
  // empty page caused by an offset past the last hit must keep the FTS total,
  // otherwise page 1 reports N results and page 2 reports a different number.
  if (total === 0) {
    const like = `%${escapeLike(q)}%`;
    const result = await countWithRows<PostSummary>(
      env.DB,
      prepare(
        env.DB,
        `SELECT COUNT(*) AS n FROM posts p WHERE p.type = 'post' AND ${PUBLIC_CONDITION}
         AND (p.title LIKE ? ESCAPE '\\' OR p.content_md LIKE ? ESCAPE '\\' OR p.excerpt LIKE ? ESCAPE '\\')`,
        now,
        like,
        like,
        like,
      ),
      prepare(
        env.DB,
        `${LIST_SELECT} WHERE p.type = 'post' AND ${PUBLIC_CONDITION}
         AND (p.title LIKE ? ESCAPE '\\' OR p.content_md LIKE ? ESCAPE '\\' OR p.excerpt LIKE ? ESCAPE '\\')
         ORDER BY p.published_at DESC LIMIT ? OFFSET ?`,
        now,
        like,
        like,
        like,
        perPage,
        offset,
      ),
    );
    total = result.total;
    rows = result.rows;
  }
  // Compile the highlight pattern once per search instead of once per result.
  const pattern = highlightPattern(q);
  const items = (await attachTags(env, rows)).map((row) => ({
    ...row,
    highlight: buildHighlight(row.excerpt || row.title, pattern),
  }));
  return { items, page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

function highlightPattern(query: string): RegExp | null {
  const words = [...new Set(query.split(/\s+/).filter(Boolean))].slice(0, 5);
  if (!words.length) return null;
  return new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
}

function buildHighlight(text: string, pattern: RegExp | null): string {
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (!pattern) return safe;
  // A global RegExp passed to String#replace is stateless between calls.
  return safe.replace(pattern, "<mark>$1</mark>");
}

/** Rebuilds the whole FTS index (used after tag renames/deletions). */
export async function rebuildAllFts(env: Env): Promise<void> {
  await run(env.DB, "DELETE FROM posts_fts");
  await run(
    env.DB,
    `INSERT INTO posts_fts (rowid, title, content, excerpt, tags)
     SELECT p.id, p.title, p.content_md, p.excerpt,
       COALESCE((SELECT group_concat(t.name, ' ') FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                 WHERE pt.post_id = p.id), '')
     FROM posts p WHERE p.status <> 'trash'`,
  );
}

export async function publishDuePosts(env: Env): Promise<number> {
  const result = await run(
    env.DB,
    "UPDATE posts SET status = 'published' WHERE status = 'scheduled' AND published_at <= ?",
    nowIso(),
  );
  return Number(result.meta.changes ?? 0);
}

export async function getPostStats(env: Env) {
  const row = await first<{ posts: number; pages: number; published: number; drafts: number }>(
    env.DB,
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE type = 'post' AND status <> 'trash') AS posts,
       (SELECT COUNT(*) FROM posts WHERE type = 'page' AND status <> 'trash') AS pages,
       (SELECT COUNT(*) FROM posts WHERE type = 'post' AND status = 'published') AS published,
       (SELECT COUNT(*) FROM posts WHERE type = 'post' AND status = 'draft') AS drafts`,
  );
  return { posts: row?.posts ?? 0, pages: row?.pages ?? 0, published: row?.published ?? 0, drafts: row?.drafts ?? 0 };
}
