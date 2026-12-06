import type { Env } from "../types";
import type { SiteSettings } from "../../shared/types";
import { all } from "../lib/db";
import { sha256Hex } from "../lib/crypto";
import { nowIso } from "../lib/dates";
import { renderMarkdown } from "../lib/html";
import { slugify } from "../lib/text";
import { saveSettings, bumpContentVersion } from "../repositories/settings";
import { rebuildAllFts } from "../repositories/posts";
import { addAuditLog } from "../repositories/stats";
import {
  createPlugin,
  getPluginById,
  updatePluginConfig,
  updatePluginSource,
} from "../repositories/plugins";
import { inspectPluginSource } from "../plugins/quickjs";
import { clearMemoryCache } from "./cache";

type Obj = Record<string, unknown>;
type Prepared = ReturnType<D1Database["prepare"]>;

export interface BackupPayload extends Obj {
  generator?: string;
  version?: string;
  exported_at?: string;
  notes?: string[];
  integrity?: { algorithm?: string; checksum?: string; source?: string };
  stats?: unknown;
  settings?: Obj;
  categories?: Obj[];
  tags?: Obj[];
  posts?: Obj[];
  comments?: Obj[];
  themes?: Obj[];
  plugins?: Obj[];
}

export interface BackupCounts {
  posts: number;
  pages: number;
  comments: number;
  categories: number;
  tags: number;
  settings: number;
  themes: number;
  plugins: number;
}

export interface BackupReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  checksum: string;
  counts: BackupCounts;
}

const PROTECTED_SETTINGS = new Set(["site_initialized", "content_version", "active_theme"]);
const POST_STATUSES = new Set(["draft", "published", "scheduled", "trash"]);
const COMMENT_STATUSES = new Set(["pending", "approved", "spam"]);

function record(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}

function array(value: unknown): Obj[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object") as Obj[] : [];
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function integer(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : fallback;
}

function flag(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function iso(value: unknown, fallback: string): string {
  const candidate = text(value);
  return candidate && !Number.isNaN(Date.parse(candidate)) ? candidate : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function canonicalData(payload: BackupPayload): Obj {
  return {
    version: payload.version ?? "",
    exported_at: payload.exported_at ?? "",
    settings: payload.settings ?? {},
    categories: payload.categories ?? [],
    tags: payload.tags ?? [],
    posts: payload.posts ?? [],
    comments: payload.comments ?? [],
    themes: payload.themes ?? [],
    plugins: payload.plugins ?? [],
  };
}

export async function backupChecksum(payload: BackupPayload): Promise<string> {
  return sha256Hex(JSON.stringify(canonicalData(payload)));
}

export async function buildBackupIntegrity(payload: BackupPayload): Promise<{
  algorithm: string;
  checksum: string;
  source: string;
}> {
  return {
    algorithm: "sha-256",
    checksum: await backupChecksum(payload),
    source: "content-and-configuration",
  };
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number(part) || 0);
  const right = b.split(".").map((part) => Number(part) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export async function validateBackup(payload: BackupPayload, currentVersion: string): Promise<BackupReport> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checksum = await backupChecksum(payload);

  if (payload.generator !== "EdgePress") errors.push("generator 必须为 EdgePress。");
  const version = text(payload.version);
  if (!/^\d+\.\d+\.\d+$/.test(version)) errors.push("备份版本号无效。");
  else if (compareVersions(version, currentVersion) > 0) warnings.push("备份来自更新的 EdgePress 版本，请确认兼容性。");
  if (!text(payload.exported_at) || Number.isNaN(Date.parse(text(payload.exported_at)))) {
    errors.push("导出时间无效。");
  }

  const integrity = record(payload.integrity);
  if (text(integrity.algorithm) !== "sha-256") errors.push("缺少 SHA-256 完整性信息。");
  const expected = text(integrity.checksum);
  if (!/^[a-f0-9]{64}$/.test(expected)) errors.push("完整性校验值格式无效。");
  else if (expected !== checksum) errors.push("完整性校验失败：备份内容已被修改或损坏。");

  const categories = array(payload.categories);
  const tags = array(payload.tags);
  const posts = array(payload.posts);
  const comments = array(payload.comments);
  const themes = array(payload.themes);
  const plugins = array(payload.plugins);
  const settings = record(payload.settings);

  if (!Object.keys(settings).length) errors.push("缺少站点设置。");
  if (posts.length > 5000) errors.push("文章数量超过 5000，拒绝恢复。");
  if (comments.length > 20000) errors.push("评论数量超过 20000，拒绝恢复。");
  if (categories.length > 1000 || tags.length > 1000) errors.push("分类或标签数量异常。");
  if (themes.length > 100 || plugins.length > 100) errors.push("主题或插件元数据数量异常。");

  const categoryIds = new Set<number>();
  const tagSlugs = new Set<string>();
  for (const [index, category] of categories.entries()) {
    const id = integer(category.id);
    const slug = text(category.slug);
    if (id <= 0 || !slug) errors.push(`第 ${index + 1} 个分类缺少 id 或 slug。`);
    if (categoryIds.has(id)) errors.push(`分类 id ${id} 重复。`);
    categoryIds.add(id);
  }
  for (const [index, tag] of tags.entries()) {
    const slug = text(tag.slug);
    if (!slug) errors.push(`第 ${index + 1} 个标签缺少 slug。`);
    if (tagSlugs.has(slug)) errors.push(`标签 slug ${slug} 重复。`);
    tagSlugs.add(slug);
  }

  const postIds = new Set<number>();
  const postKeys = new Set<string>();
  let pages = 0;
  for (const [index, post] of posts.entries()) {
    const id = integer(post.id);
    const type = text(post.type);
    const slug = text(post.slug);
    const status = text(post.status);
    const content = text(post.content_md);
    const key = `${type}:${slug}`;
    if (id <= 0) errors.push(`第 ${index + 1} 篇文章缺少 id。`);
    if (postIds.has(id)) errors.push(`文章 id ${id} 重复。`);
    if (postKeys.has(key)) errors.push(`文章 ${type}/${slug} 重复。`);
    if (!["post", "page"].includes(type)) errors.push(`文章 ${id} 的 type 无效。`);
    if (type === "page") pages += 1;
    if (!text(post.title) || !slug) errors.push(`文章 ${id} 缺少标题或 slug。`);
    if (!POST_STATUSES.has(status)) errors.push(`文章 ${id} 的状态无效。`);
    if (content.length > 1_000_000) errors.push(`文章 ${id} 正文过大。`);
    if (post.category_id != null && !categoryIds.has(integer(post.category_id, -1))) {
      warnings.push(`文章 ${id} 引用了备份中不存在的分类，将视为未分类。`);
    }
    postIds.add(id);
    postKeys.add(key);
  }

  const commentPostIds = new Set(posts.map((post) => integer(post.id)));
  for (const [index, comment] of comments.entries()) {
    const id = integer(comment.id);
    const postId = integer(comment.post_id);
    if (id <= 0 || !text(comment.content)) errors.push(`第 ${index + 1} 条评论数据无效。`);
    if (!COMMENT_STATUSES.has(text(comment.status))) errors.push(`评论 ${id} 的状态无效。`);
    if (!commentPostIds.has(postId)) warnings.push(`评论 ${id} 引用备份外的文章，将跳过恢复。`);
  }

  warnings.push("JSON 备份不包含用户密码、Session、Secrets 与 R2 媒体文件。");
  warnings.push("主题包不会从备份恢复；QuickJS 插件源码会重新校验并按 id 合并。");
  if (PROTECTED_SETTINGS.size) {
    warnings.push("site_initialized、content_version、active_theme 不会从备份覆盖。");
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    checksum,
    counts: {
      posts: posts.length - pages,
      pages,
      comments: comments.length,
      categories: categories.length,
      tags: tags.length,
      settings: Object.keys(settings).length,
      themes: themes.length,
      plugins: plugins.length,
    },
  };
}

async function batchRun(env: Env, statements: Prepared[]): Promise<void> {
  for (let index = 0; index < statements.length; index += 100) {
    await env.DB.batch(statements.slice(index, index + 100));
  }
}

export async function restoreBackup(
  env: Env,
  payload: BackupPayload,
  actorId: number,
  currentVersion: string,
): Promise<BackupReport> {
  const report = await validateBackup(payload, currentVersion);
  if (!report.ok) throw new Error(report.errors.join("；"));
  const now = nowIso();
  const settings = record(payload.settings);
  const categories = array(payload.categories);
  const tags = array(payload.tags);
  const posts = array(payload.posts);
  const comments = array(payload.comments);

  const safeSettings: Obj = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!PROTECTED_SETTINGS.has(key)) safeSettings[key] = value;
  }
  await saveSettings(env, safeSettings as Partial<SiteSettings>);

  const categoryStatements: Prepared[] = categories.map((category) =>
    env.DB.prepare(
      `INSERT INTO categories (name, slug, description, parent_id, sort_order, created_at)
       VALUES (?, ?, ?, NULL, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET name = excluded.name, description = excluded.description,
         sort_order = excluded.sort_order`,
    ).bind(
      text(category.name),
      text(category.slug),
      text(category.description),
      integer(category.sort_order),
      iso(category.created_at, now),
    ),
  );
  await batchRun(env, categoryStatements);
  const categoryRows = await all<{ id: number; slug: string }>(env.DB, "SELECT id, slug FROM categories");
  const categoryBySlug = new Map(categoryRows.map((row) => [row.slug, row.id]));
  const categoryIdMap = new Map(
    categories.map((category) => [integer(category.id), categoryBySlug.get(text(category.slug)) ?? null]),
  );

  const tagNames = new Set<string>(tags.map((tag) => text(tag.name)).filter(Boolean));
  for (const post of posts) for (const name of strings(post.tags)) tagNames.add(name);
  const tagStatements: Prepared[] = [];
  for (const tag of tags) {
    tagStatements.push(
      env.DB.prepare(
        `INSERT INTO tags (name, slug, description, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET name = excluded.name, description = excluded.description`,
      ).bind(text(tag.name), text(tag.slug), text(tag.description), iso(tag.created_at, now)),
    );
  }
  for (const name of tagNames) {
    if (tags.some((tag) => text(tag.name) === name)) continue;
    const slug = slugify(name);
    tagStatements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO tags (name, slug, description, created_at) VALUES (?, ?, '', ?)`,
      ).bind(name, slug, now),
    );
  }
  await batchRun(env, tagStatements);
  const tagRows = await all<{ id: number; name: string; slug: string }>(env.DB, "SELECT id, name, slug FROM tags");
  const tagByName = new Map(tagRows.map((row) => [row.name, row.id]));
  const tagBySlug = new Map(tagRows.map((row) => [row.slug, row.id]));

  const postStatements: Prepared[] = posts.map((post) => {
    const contentMd = text(post.content_md);
    // Render lazily: backups already contain content_html/excerpt/reading_time,
    // so re-rendering every article (parse + sanitize + highlight) was pure
    // waste on export and only needed for hand-edited payloads.
    let rendered: ReturnType<typeof renderMarkdown> | null = null;
    const ensureRendered = () => (rendered ??= renderMarkdown(contentMd));
    const contentHtml = text(post.content_html) || ensureRendered().html;
    const excerpt = text(post.excerpt) || ensureRendered().excerpt;
    const readingTime = integer(post.reading_time, ensureRendered().readingTime);
    const categoryId = categoryIdMap.get(integer(post.category_id, -1)) ?? null;
    // The backup carries no users, so new rows are attributed to the operator
    // performing the restore. Existing rows keep their author (see the upsert).
    const values = [
      text(post.type),
      text(post.title),
      text(post.slug),
      contentMd,
      contentHtml,
      excerpt,
      text(post.cover_image),
      text(post.status),
      actorId,
      categoryId,
      text(post.template, "post"),
      flag(post.featured) ? 1 : 0,
      flag(post.allow_comments, true) ? 1 : 0,
      integer(post.views),
      readingTime,
      post.published_at ? iso(post.published_at, now) : null,
      iso(post.created_at, now),
      iso(post.updated_at, now),
      text(post.seo_title),
      text(post.seo_description),
      text(post.seo_keywords),
      text(post.canonical_url),
      text(post.og_image),
    ];
    return env.DB.prepare(
      `INSERT INTO posts (type, title, slug, content_md, content_html, excerpt, cover_image, status,
         author_id, category_id, template, featured, allow_comments, views, reading_time,
         published_at, created_at, updated_at, seo_title, seo_description, seo_keywords,
         canonical_url, og_image)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(type, slug) DO UPDATE SET
         title = excluded.title, content_md = excluded.content_md, content_html = excluded.content_html,
         excerpt = excluded.excerpt, cover_image = excluded.cover_image, status = excluded.status,
         author_id = COALESCE(posts.author_id, excluded.author_id), category_id = excluded.category_id, template = excluded.template,
         featured = excluded.featured, allow_comments = excluded.allow_comments,
         reading_time = excluded.reading_time, published_at = excluded.published_at,
         created_at = excluded.created_at, updated_at = excluded.updated_at,
         seo_title = excluded.seo_title, seo_description = excluded.seo_description,
         seo_keywords = excluded.seo_keywords, canonical_url = excluded.canonical_url,
         og_image = excluded.og_image`,
    ).bind(...values);
  });
  await batchRun(env, postStatements);
  const postRows = await all<{ id: number; type: string; slug: string }>(
    env.DB,
    "SELECT id, type, slug FROM posts",
  );
  const postByKey = new Map(postRows.map((row) => [`${row.type}:${row.slug}`, row.id]));
  const postIdMap = new Map(
    posts.map((post) => [integer(post.id), postByKey.get(`${text(post.type)}:${text(post.slug)}`) ?? null]),
  );

  const relationStatements: Prepared[] = [];
  for (const post of posts) {
    const postId = postIdMap.get(integer(post.id));
    if (!postId) continue;
    relationStatements.push(env.DB.prepare("DELETE FROM post_tags WHERE post_id = ?").bind(postId));
    for (const name of strings(post.tags)) {
      const tagId = tagByName.get(name) ?? tagBySlug.get(slugify(name));
      if (tagId) {
        relationStatements.push(
          env.DB.prepare("INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)").bind(postId, tagId),
        );
      }
    }
  }
  await batchRun(env, relationStatements);

  const restorableComments = comments.filter((comment) => postIdMap.get(integer(comment.post_id)));
  const commentStatements: Prepared[] = restorableComments.map((comment) =>
    env.DB.prepare(
      `INSERT INTO comments (id, post_id, parent_id, author_name, author_email, author_url, content,
         is_admin, status, ip, user_agent, created_at, updated_at)
       VALUES (?, ?, NULL, ?, '', '', ?, ?, ?, '', '', ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         post_id = excluded.post_id, parent_id = NULL, author_name = excluded.author_name,
         content = excluded.content, is_admin = excluded.is_admin, status = excluded.status,
         created_at = excluded.created_at, updated_at = excluded.updated_at`,
    ).bind(
      integer(comment.id),
      postIdMap.get(integer(comment.post_id)),
      text(comment.author_name),
      text(comment.content),
      flag(comment.is_admin) ? 1 : 0,
      text(comment.status),
      iso(comment.created_at, now),
      iso(comment.updated_at, now),
    ),
  );
  await batchRun(env, commentStatements);
  const commentIds = new Set(restorableComments.map((comment) => integer(comment.id)));
  const parentStatements: Prepared[] = restorableComments
    .filter((comment) => comment.parent_id != null && commentIds.has(integer(comment.parent_id)))
    .map((comment) =>
      env.DB.prepare("UPDATE comments SET parent_id = ? WHERE id = ?").bind(
        integer(comment.parent_id),
        integer(comment.id),
      ),
    );
  await batchRun(env, parentStatements);

  for (const plugin of array(payload.plugins)) {
    const source = text(plugin.source);
    if (!source) continue;
    try {
      const manifest = await inspectPluginSource(source);
      if (await getPluginById(env, manifest.id)) {
        await updatePluginSource(env, manifest.id, manifest, source);
      } else {
        await createPlugin(env, manifest, source);
      }
      await updatePluginConfig(env, manifest.id, record(plugin.config));
    } catch (error) {
      report.warnings.push(
        `插件 ${text(plugin.id, "unknown")} 恢复失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  await rebuildAllFts(env);
  await bumpContentVersion(env);
  clearMemoryCache();
  await addAuditLog(env, {
    userId: actorId,
    action: "backup.restored",
    targetType: "backup",
    detail: `posts=${report.counts.posts + report.counts.pages}, comments=${restorableComments.length}, checksum=${report.checksum.slice(0, 12)}`,
  });
  return report;
}

function sqlValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "object") return sqlValue(JSON.stringify(value));
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** SQL snapshot for D1 Console. It intentionally excludes users and sessions. */
export function buildSqlBackup(payload: BackupPayload): string {
  const lines: string[] = [
    "-- EdgePress SQL backup",
    `-- generator: ${text(payload.generator, "EdgePress")}`,
    `-- version: ${text(payload.version, "")}`,
    `-- exported_at: ${text(payload.exported_at, "")}`,
    `-- checksum: ${text(record(payload.integrity).checksum)}`,
    "-- Restore into an initialized EdgePress D1 database. Users, sessions and R2 media are not included.",
    "BEGIN TRANSACTION;",
  ];
  const now = nowIso();
  for (const [key, value] of Object.entries(record(payload.settings))) {
    if (PROTECTED_SETTINGS.has(key)) continue;
    lines.push(
      `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (${sqlValue(key)}, ${sqlValue(JSON.stringify(value))}, ${sqlValue(now)});`,
    );
  }
  for (const category of array(payload.categories)) {
    lines.push(
      `INSERT OR REPLACE INTO categories (id, name, slug, description, parent_id, sort_order, created_at) VALUES (${integer(category.id)}, ${sqlValue(text(category.name))}, ${sqlValue(text(category.slug))}, ${sqlValue(text(category.description))}, NULL, ${integer(category.sort_order)}, ${sqlValue(iso(category.created_at, now))});`,
    );
  }
  for (const tag of array(payload.tags)) {
    lines.push(
      `INSERT OR REPLACE INTO tags (id, name, slug, description, created_at) VALUES (${integer(tag.id)}, ${sqlValue(text(tag.name))}, ${sqlValue(text(tag.slug))}, ${sqlValue(text(tag.description))}, ${sqlValue(iso(tag.created_at, now))});`,
    );
  }
  for (const plugin of array(payload.plugins)) {
    if (!text(plugin.source)) continue;
    lines.push(
      `INSERT OR REPLACE INTO plugins (id, name, version, description, author, entry, manifest_json, source_code, status, config_json, last_error, installed_at, updated_at) VALUES (${sqlValue(text(plugin.id))}, ${sqlValue(text(plugin.name))}, ${sqlValue(text(plugin.version))}, ${sqlValue(text(plugin.description))}, ${sqlValue(text(plugin.author))}, ${sqlValue(text(plugin.entry, "quickjs"))}, ${sqlValue(JSON.stringify(plugin.manifest ?? {}))}, ${sqlValue(text(plugin.source))}, ${sqlValue(text(plugin.status, "disabled"))}, ${sqlValue(JSON.stringify(plugin.config ?? {}))}, '', ${sqlValue(now)}, ${sqlValue(now)});`,
    );
  }
  for (const post of array(payload.posts)) {
    // Same lazy rendering as the restore path: the snapshot usually already
    // carries HTML/excerpt/reading time for every article.
    let rendered: { html: string; excerpt: string; readingTime: number } | null = null;
    const ensureRendered = () => (rendered ??= renderMarkdown(text(post.content_md)));
    lines.push(
      `INSERT OR REPLACE INTO posts (id, type, title, slug, content_md, content_html, excerpt, cover_image, status, author_id, category_id, template, featured, allow_comments, views, reading_time, published_at, created_at, updated_at, seo_title, seo_description, seo_keywords, canonical_url, og_image) VALUES (${integer(post.id)}, ${sqlValue(text(post.type))}, ${sqlValue(text(post.title))}, ${sqlValue(text(post.slug))}, ${sqlValue(text(post.content_md))}, ${sqlValue(text(post.content_html) || ensureRendered().html)}, ${sqlValue(text(post.excerpt) || ensureRendered().excerpt)}, ${sqlValue(text(post.cover_image))}, ${sqlValue(text(post.status))}, NULL, ${post.category_id == null ? "NULL" : integer(post.category_id)}, ${sqlValue(text(post.template, "post"))}, ${flag(post.featured) ? 1 : 0}, ${flag(post.allow_comments, true) ? 1 : 0}, ${integer(post.views)}, ${integer(post.reading_time, ensureRendered().readingTime)}, ${post.published_at ? sqlValue(iso(post.published_at, now)) : "NULL"}, ${sqlValue(iso(post.created_at, now))}, ${sqlValue(iso(post.updated_at, now))}, ${sqlValue(text(post.seo_title))}, ${sqlValue(text(post.seo_description))}, ${sqlValue(text(post.seo_keywords))}, ${sqlValue(text(post.canonical_url))}, ${sqlValue(text(post.og_image))});`,
    );
    for (const name of strings(post.tags)) {
      lines.push(
        `INSERT OR IGNORE INTO post_tags (post_id, tag_id) SELECT ${integer(post.id)}, id FROM tags WHERE name = ${sqlValue(name)} OR slug = ${sqlValue(slugify(name))};`,
      );
    }
  }
  for (const comment of array(payload.comments)) {
    lines.push(
      `INSERT OR REPLACE INTO comments (id, post_id, parent_id, author_name, author_email, author_url, content, is_admin, status, ip, user_agent, created_at, updated_at) VALUES (${integer(comment.id)}, ${integer(comment.post_id)}, NULL, ${sqlValue(text(comment.author_name))}, '', '', ${sqlValue(text(comment.content))}, ${flag(comment.is_admin) ? 1 : 0}, ${sqlValue(text(comment.status))}, '', '', ${sqlValue(iso(comment.created_at, now))}, ${sqlValue(iso(comment.updated_at, now))});`,
    );
  }
  lines.push("DELETE FROM posts_fts;");
  lines.push(
    "INSERT INTO posts_fts (rowid, title, content, excerpt, tags) SELECT p.id, p.title, p.content_md, p.excerpt, COALESCE((SELECT group_concat(t.name, ' ') FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id), '') FROM posts p WHERE p.status <> 'trash';",
  );
  lines.push(
    `UPDATE settings SET value = ${sqlValue(JSON.stringify(String(Date.now())))}, updated_at = ${sqlValue(now)} WHERE key = 'content_version';`,
  );
  lines.push("COMMIT;");
  return `${lines.join("\n")}\n`;
}
