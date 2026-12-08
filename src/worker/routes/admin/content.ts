import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings, SessionUser } from "../../types";
import { fail, ok, errorMessage, readJson, intParam } from "../../lib/http";
import { nowIso } from "../../lib/dates";
import { canManageAllContent, canPublishContent, currentUser } from "../../middleware/auth";
import {
  ensureUniquePostSlug,
  getPostAdmin,
  getPostBrief,
  listPostsAdmin,
  createPost,
  updatePost,
  deletePost,
  bulkAction,
  listRevisions,
  getRevision,
  setPostStatus,
  rebuildAllFts,
  type PostInput,
} from "../../repositories/posts";
import {
  listCategories,
  listTags,
  saveCategory,
  deleteCategory,
  saveTag,
  deleteTag,
} from "../../repositories/taxonomies";
import { bumpContentVersion, getSettings } from "../../repositories/settings";
import { addAuditLog } from "../../repositories/stats";
import { runContentHook, runHook } from "../../plugins/runtime";
import { postUrl } from "../../services/frontend";

const content = new Hono<AppBindings>();

const RESERVED_PAGE_SLUGS = new Set([
  "admin", "api", "post", "page", "category", "tag", "search", "archive", "categories", "tags",
  "rss.xml", "sitemap.xml", "robots.txt", "theme.css", "media", "static", "favicon.svg",
]);

function canEditPost(user: SessionUser, authorId: number | null): boolean {
  return canManageAllContent(user) || (authorId !== null && authorId === user.id);
}

const nullableDate = z
  .string()
  .optional()
  .nullable()
  .refine((value) => !value || !Number.isNaN(Date.parse(value)), "发布时间格式无效");

const postSchema = z.object({
  type: z.enum(["post", "page"]).default("post"),
  title: z.string().min(1, "标题不能为空").max(200),
  slug: z.string().max(120).optional().default(""),
  content_md: z.string().max(400_000).optional().default(""),
  excerpt: z.string().max(600).optional().default(""),
  cover_image: z.string().max(600).optional().default(""),
  status: z.enum(["draft", "published", "scheduled", "trash"]).default("draft"),
  category_id: z.number().int().positive().nullable().optional(),
  tags: z.array(z.string().max(40)).max(20).optional().default([]),
  featured: z.boolean().optional().default(false),
  allow_comments: z.boolean().optional().default(true),
  published_at: nullableDate,
  seo_title: z.string().max(200).optional().default(""),
  seo_description: z.string().max(400).optional().default(""),
  seo_keywords: z.string().max(300).optional().default(""),
  canonical_url: z.string().max(500).optional().default(""),
  og_image: z.string().max(500).optional().default(""),
  template: z.string().max(60).optional().default("page"),
});

type PostPayload = z.infer<typeof postSchema>;

async function buildInput(
  env: AppBindings["Bindings"],
  payload: PostPayload,
  user: SessionUser,
  excludeId = 0,
): Promise<PostInput> {
  const desired = payload.slug || payload.title;
  const slug = await ensureUniquePostSlug(env, payload.type, desired, excludeId);
  if (payload.type === "page" && RESERVED_PAGE_SLUGS.has(slug)) {
    throw new Error(`页面 URL “${slug}” 是系统保留路径，请更换。`);
  }
  let status = payload.status;
  if (status === "published" && !canPublishContent(user)) status = "draft";
  if (status === "scheduled" && !canPublishContent(user)) status = "draft";
  if (status === "scheduled" && !payload.published_at) status = "draft";
  if (status === "published" && !payload.published_at) {
    // server timestamp is applied by the repository
  }
  return {
    type: payload.type,
    title: payload.title.trim(),
    slug,
    content_md: payload.content_md,
    excerpt: payload.excerpt.trim(),
    cover_image: payload.cover_image.trim(),
    status,
    author_id: user.id,
    category_id: payload.category_id ?? null,
    featured: payload.featured,
    allow_comments: payload.allow_comments,
    published_at: payload.published_at ?? null,
    seo_title: payload.seo_title.trim(),
    seo_description: payload.seo_description.trim(),
    seo_keywords: payload.seo_keywords.trim(),
    canonical_url: payload.canonical_url.trim(),
    og_image: payload.og_image.trim(),
    template: payload.template || (payload.type === "page" ? "page" : "post"),
  };
}

content.get("/posts", async (c) => {
  const user = currentUser(c);
  const type = c.req.query("type") === "page" ? "page" : "post";
  const page = Math.max(1, intParam(c.req.query("page"), 1));
  const perPage = Math.min(100, Math.max(1, intParam(c.req.query("perPage"), 20)));
  const query = c.req.query("q") ?? "";
  const status = c.req.query("status") ?? "all";
  const categoryId = intParam(c.req.query("categoryId"), 0) || undefined;
  const result = await listPostsAdmin(c.env, {
    type,
    page,
    perPage,
    q: query,
    status,
    categoryId,
    authorId: !canManageAllContent(user) ? user.id : undefined,
    // The table only renders title/status/category/author, not tags.
    withTags: false,
  });
  // Public URL follows the configured permalink pattern, so the admin UI must
  // not hard-code /post/{slug}.
  const settings = await getSettings(c.env);
  return ok(c, {
    ...result,
    items: result.items.map((item) => ({ ...item, url: postUrl(settings, item) })),
  });
});

content.post("/posts", async (c) => {
  const user = currentUser(c);
  const body = await readJson(c, postSchema);
  if (!body.ok) return body.response;
  if (body.data.type === "page" && !canPublishContent(user)) {
    return fail(c, "当前角色不能创建页面。", 403);
  }
  try {
    const before = await runContentHook(
      c.env,
      "post.beforeCreate",
      {
        post: {
          type: body.data.type,
          title: body.data.title,
          slug: body.data.slug,
          excerpt: body.data.excerpt,
          content_md: body.data.content_md.slice(0, 60_000),
          content_truncated: body.data.content_md.length > 60_000,
          status: body.data.status,
          category_id: body.data.category_id ?? null,
          tags: body.data.tags,
        },
        user: { id: user.id, role: user.role },
      },
      "post",
    );
    if (before.rejected) return fail(c, `插件拒绝保存：${before.rejected}`, 422);
    const payload = { ...body.data, ...before.post };
    const input = await buildInput(c.env, payload, user);
    const id = await createPost(c.env, input, payload.tags ?? [], user.id);
    // Drafts are invisible to the public site: skipping the version bump keeps
    // autosave from invalidating every edge cache entry (and saves KV writes).
    if (input.status === "published") await bumpContentVersion(c.env);
    await addAuditLog(c.env, {
      userId: user.id,
      action: "post.created",
      targetType: input.type,
      targetId: id,
      detail: input.title,
      ip: c.req.header("cf-connecting-ip") ?? "",
    });
    if (input.status === "published") {
      await runHook(c.env, "post.published", { post: { id, title: input.title, slug: input.slug }, user });
    }
    return ok(c, { id, slug: input.slug, status: input.status }, 201);
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

content.get("/posts/:id", async (c) => {
  const user = currentUser(c);
  const post = await getPostAdmin(c.env, intParam(c.req.param("id")));
  if (!post) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, post.author_id)) return fail(c, "权限不足。", 403);
  const settings = await getSettings(c.env);
  return ok(c, { ...post, url: postUrl(settings, post) });
});

content.put("/posts/:id", async (c) => {
  const user = currentUser(c);
  const id = intParam(c.req.param("id"));
  const existing = await getPostBrief(c.env, id);
  if (!existing) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, existing.author_id)) return fail(c, "权限不足。", 403);
  const body = await readJson(c, postSchema);
  if (!body.ok) return body.response;
  try {
    const before = await runContentHook(
      c.env,
      "post.beforeUpdate",
      {
        post: {
          id,
          type: body.data.type,
          title: body.data.title,
          slug: body.data.slug,
          excerpt: body.data.excerpt,
          content_md: body.data.content_md.slice(0, 60_000),
          content_truncated: body.data.content_md.length > 60_000,
          status: body.data.status,
          category_id: body.data.category_id ?? null,
          tags: body.data.tags,
        },
        user: { id: user.id, role: user.role },
      },
      "post",
    );
    if (before.rejected) return fail(c, `插件拒绝保存：${before.rejected}`, 422);
    const payload = { ...body.data, ...before.post };
    const input = await buildInput(c.env, payload, user, id);
    input.author_id = existing.author_id ?? user.id;
    if (!canPublishContent(user) && existing.status === "published") input.status = "published";
    if (input.type !== existing.type) {
      input.type = existing.type;
      input.slug = await ensureUniquePostSlug(c.env, existing.type, body.data.slug || body.data.title, id);
    }
    // Autosave (autosave=1) skips revision snapshots so a typing session does
    // not write dozens of rows; explicit saves still record a version.
    const autosave = c.req.query("autosave") === "1";
    await updatePost(c.env, id, input, payload.tags ?? [], user.id, { revision: !autosave });
    // Resolve the public URL before the version bump (which drops the settings
    // cache) and return it, so the editor does not need a follow-up full GET.
    const settings = await getSettings(c.env);
    const publicUrl = postUrl(settings, { type: input.type, slug: input.slug });
    if (input.status === "published" || existing.status === "published") {
      await bumpContentVersion(c.env);
    }
    await addAuditLog(c.env, {
      userId: user.id,
      action: "post.updated",
      targetType: input.type,
      targetId: id,
      detail: input.title,
      ip: c.req.header("cf-connecting-ip") ?? "",
    });
    if (input.status === "published" && existing.status !== "published") {
      await runHook(c.env, "post.published", { post: { id, title: input.title, slug: input.slug }, user });
    } else {
      await runHook(c.env, "post.afterUpdate", { post: { id, title: input.title, slug: input.slug }, user });
    }
    return ok(c, { id, slug: input.slug, status: input.status, updated_at: nowIso(), url: publicUrl });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

content.delete("/posts/:id", async (c) => {
  const user = currentUser(c);
  const id = intParam(c.req.param("id"));
  const post = await getPostBrief(c.env, id);
  if (!post) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, post.author_id)) return fail(c, "权限不足。", 403);
  await deletePost(c.env, id);
  await bumpContentVersion(c.env);
  await addAuditLog(c.env, {
    userId: user.id,
    action: "post.deleted",
    targetType: post.type,
    targetId: id,
    detail: post.title,
    ip: c.req.header("cf-connecting-ip") ?? "",
  });
  await runHook(c.env, "post.afterDelete", { post: { id, title: post.title, slug: post.slug }, user });
  return ok(c, { deleted: true });
});

const bulkSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(100),
  action: z.enum(["publish", "draft", "trash", "delete"]),
});

content.post("/posts/bulk", async (c) => {
  const user = currentUser(c);
  if (!canManageAllContent(user)) return fail(c, "权限不足。", 403);
  const body = await readJson(c, bulkSchema);
  if (!body.ok) return body.response;
  await bulkAction(c.env, body.data.ids, body.data.action);
  await bumpContentVersion(c.env);
  await addAuditLog(c.env, {
    userId: user.id,
    action: `post.bulk_${body.data.action}`,
    targetType: "post",
    targetId: body.data.ids.join(","),
  });
  return ok(c, { affected: body.data.ids.length });
});

const quickStatusSchema = z.object({ status: z.enum(["draft", "published", "trash"]) });

/**
 * Status-only mutation for list-row actions.
 *
 * The list used to GET the whole article (content_md + content_html, up to
 * 400KB) and PUT it back just to flip a status: two large transfers per click.
 * This endpoint touches ownership, the status column and the cache version only.
 */
content.post("/posts/:id/status", async (c) => {
  const user = currentUser(c);
  const id = intParam(c.req.param("id"));
  const post = await getPostBrief(c.env, id);
  if (!post) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, post.author_id)) return fail(c, "权限不足。", 403);
  const body = await readJson(c, quickStatusSchema);
  if (!body.ok) return body.response;
  const next = body.data.status;
  if (next === "published" && !canPublishContent(user)) {
    return fail(c, "当前角色不能发布内容。", 403);
  }
  // Same rule as the full update: a contributor cannot unpublish published work.
  if (next !== "published" && post.status === "published" && !canPublishContent(user)) {
    return fail(c, "当前角色不能取消发布。", 403);
  }
  if (post.status === next) return ok(c, { id, status: next });
  await setPostStatus(c.env, id, next);
  await bumpContentVersion(c.env);
  await addAuditLog(c.env, {
    userId: user.id,
    action: `post.${next}`,
    targetType: post.type,
    targetId: id,
    detail: post.title,
    ip: c.req.header("cf-connecting-ip") ?? "",
  });
  if (next === "published") {
    await runHook(c.env, "post.published", { post: { id, title: post.title, slug: post.slug }, user });
  }
  return ok(c, { id, status: next });
});

content.post("/posts/:id/publish", async (c) => {
  const user = currentUser(c);
  if (!canPublishContent(user)) return fail(c, "权限不足。", 403);
  const id = intParam(c.req.param("id"));
  const post = await getPostBrief(c.env, id);
  if (!post) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, post.author_id)) return fail(c, "权限不足。", 403);
  await setPostStatus(c.env, id, "published");
  await bumpContentVersion(c.env);
  await runHook(c.env, "post.published", { post: { id, title: post.title, slug: post.slug }, user });
  return ok(c, { published: true });
});

content.get("/posts/:id/revisions", async (c) => {
  const user = currentUser(c);
  const id = intParam(c.req.param("id"));
  const post = await getPostBrief(c.env, id);
  if (!post) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, post.author_id)) return fail(c, "权限不足。", 403);
  return ok(c, await listRevisions(c.env, id));
});

content.get("/posts/:id/revisions/:revisionId", async (c) => {
  const user = currentUser(c);
  const id = intParam(c.req.param("id"));
  const post = await getPostBrief(c.env, id);
  if (!post) return fail(c, "内容不存在。", 404);
  if (!canEditPost(user, post.author_id)) return fail(c, "权限不足。", 403);
  const revision = await getRevision(c.env, id, intParam(c.req.param("revisionId")));
  if (!revision) return fail(c, "版本不存在。", 404);
  return ok(c, revision);
});

/* ----------------------------- taxonomies ----------------------------- */

content.get("/categories", async (c) => ok(c, await listCategories(c.env)));
content.get("/tags", async (c) => ok(c, await listTags(c.env, false)));

const categorySchema = z.object({
  name: z.string().min(1).max(60),
  slug: z.string().max(80).optional(),
  description: z.string().max(300).optional(),
  parent_id: z.number().int().positive().nullable().optional(),
  // No default: an omitted field must keep the stored value on update.
  sort_order: z.number().int().min(0).max(9999).optional(),
});

content.post("/categories", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  const body = await readJson(c, categorySchema);
  if (!body.ok) return body.response;
  const id = await saveCategory(c.env, body.data);
  await bumpContentVersion(c.env);
  return ok(c, { id }, 201);
});

content.put("/categories/:id", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  const body = await readJson(c, categorySchema);
  if (!body.ok) return body.response;
  const id = await saveCategory(c.env, { ...body.data, id: intParam(c.req.param("id")) });
  await bumpContentVersion(c.env);
  return ok(c, { id });
});

content.delete("/categories/:id", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  await deleteCategory(c.env, intParam(c.req.param("id")));
  await bumpContentVersion(c.env);
  return ok(c, { deleted: true });
});

const tagSchema = z.object({
  name: z.string().min(1).max(40),
  slug: z.string().max(60).optional(),
  // No default: an omitted description must not wipe the stored one.
  description: z.string().max(300).optional(),
});

content.post("/tags", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  const body = await readJson(c, tagSchema);
  if (!body.ok) return body.response;
  const id = await saveTag(c.env, body.data);
  await bumpContentVersion(c.env);
  return ok(c, { id }, 201);
});

content.put("/tags/:id", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  const body = await readJson(c, tagSchema);
  if (!body.ok) return body.response;
  const id = await saveTag(c.env, { ...body.data, id: intParam(c.req.param("id")) });
  // FTS stores denormalized tag names, so keep the index and page cache in sync.
  await rebuildAllFts(c.env);
  await bumpContentVersion(c.env);
  return ok(c, { id });
});

content.delete("/tags/:id", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  await deleteTag(c.env, intParam(c.req.param("id")));
  await rebuildAllFts(c.env);
  await bumpContentVersion(c.env);
  return ok(c, { deleted: true });
});

export default content;
