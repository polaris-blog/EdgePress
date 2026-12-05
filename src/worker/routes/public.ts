import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import type { AppBindings } from "../types";
import { fail, ok } from "../lib/http";
import { first } from "../lib/db";
import { getSettings, bumpContentVersion } from "../repositories/settings";
import { createComment } from "../repositories/comments";
import { hitRateLimit } from "../repositories/stats";
import { runContentHook, runHook } from "../plugins/runtime";
import { postUrl } from "../services/frontend";

const publicRoutes = new Hono<AppBindings>();

const commentSchema = z.object({
  post_id: z.coerce.number().int().positive(),
  parent_id: z.coerce.number().int().positive().optional().nullable(),
  author_name: z.string().trim().min(1, "请填写昵称").max(80),
  author_email: z.string().trim().max(160).optional().default(""),
  author_url: z.string().trim().max(300).optional().default(""),
  content: z.string().trim().min(2, "评论内容太短").max(5000),
  website: z.string().max(200).optional().default(""),
  redirect: z.string().max(500).optional().default(""),
});

function safeRedirect(c: Context<AppBindings>, target: string, status: string): Response {
  const fallback = "/";
  let path = fallback;
  try {
    if (target.startsWith("/") && !target.startsWith("//")) {
      const url = new URL(target, c.req.url);
      if (url.origin === new URL(c.req.url).origin) {
        url.searchParams.set("comment", status);
        return c.redirect(url.toString(), 303);
      }
    }
  } catch {
    path = fallback;
  }
  return c.redirect(`${path}?comment=${encodeURIComponent(status)}`, 303);
}

publicRoutes.post("/comments", async (c) => {
  const form = await c.req.parseBody().catch(() => null);
  if (!form) return c.redirect("/?comment=error", 303);
  const parsed = commentSchema.safeParse(form);
  if (!parsed.success) {
    return safeRedirect(c, String(form.redirect ?? "/"), "error");
  }
  const data = parsed.data;
  if (data.website) {
    // Honeypot: pretend success for bots without storing anything.
    return safeRedirect(c, data.redirect, "pending");
  }
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  if (!(await hitRateLimit(c.env, `comment:${ip}`, 6, 300))) {
    return safeRedirect(c, data.redirect, "error");
  }
  const settings = await getSettings(c.env);
  if (!settings.comments_enabled) return safeRedirect(c, data.redirect, "closed");

  const post = await first<{
    id: number;
    type: string;
    slug: string;
    status: string;
    allow_comments: number;
    published_at: string | null;
  }>(c.env.DB, "SELECT id, type, slug, status, allow_comments, published_at FROM posts WHERE id = ?", data.post_id);
  if (!post || post.type !== "post" || !post.allow_comments) {
    return safeRedirect(c, data.redirect, "closed");
  }
  const isPublished =
    post.status === "published" || (post.status === "scheduled" && !!post.published_at && new Date(post.published_at).getTime() <= Date.now());
  if (!isPublished) return safeRedirect(c, data.redirect, "error");

  if (data.author_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.author_email)) {
    return safeRedirect(c, data.redirect, "error");
  }
  if (data.parent_id) {
    const parent = await first<{ id: number; post_id: number }>(
      c.env.DB,
      "SELECT id, post_id FROM comments WHERE id = ?",
      data.parent_id,
    );
    if (!parent || parent.post_id !== post.id) return safeRedirect(c, data.redirect, "error");
  }

  const before = await runContentHook(
    c.env,
    "comment.beforeCreate",
    {
      comment: {
        post_id: post.id,
        parent_id: data.parent_id ?? null,
        author_name: data.author_name,
        content: data.content,
        has_email: Boolean(data.author_email),
      },
      post: { id: post.id, slug: post.slug },
    },
    "comment",
  );
  if (before.rejected) return safeRedirect(c, data.redirect, "rejected");
  const status = before.comment.status ?? (settings.comments_require_approval ? "pending" : "approved");
  const id = await createComment(c.env, {
    postId: post.id,
    parentId: data.parent_id ?? null,
    authorName: before.comment.author_name ?? data.author_name,
    authorEmail: data.author_email,
    authorUrl: data.author_url,
    content: before.comment.content ?? data.content,
    status,
    ip,
    userAgent: c.req.header("user-agent") ?? "",
  });
  if (status === "approved") await bumpContentVersion(c.env);
  // "created" fires for pending comments too; approval has its own hook.
  await runHook(c.env, "comment.created", {
    comment: { id, post_id: post.id, author_name: data.author_name, status },
  });
  const fallback = postUrl(settings, { type: "post", slug: post.slug });
  return safeRedirect(c, data.redirect || fallback, status === "approved" ? "ok" : "pending");
});

publicRoutes.get("/health", async (c) => {
  return ok(c, { status: "ok", time: new Date().toISOString() });
});

const NOT_FOUND_HEADERS = { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" };

export async function serveMedia(c: Context<AppBindings>): Promise<Response> {
  if (!c.env.STORAGE) {
    return fail(c, "R2 存储未绑定。", 503);
  }
  let key: string;
  try {
    key = decodeURIComponent(c.req.path.replace(/^\/media\//, ""));
  } catch {
    // Malformed percent-encoding must not turn into an unhandled 500.
    return new Response("Not found", { status: 404, headers: NOT_FOUND_HEADERS });
  }
  if (!key || key.includes("..") || key.includes("\\") || key.startsWith("/")) {
    return new Response("Not found", { status: 404, headers: NOT_FOUND_HEADERS });
  }
  // New uploads store keys without a prefix; keep reading legacy "media/" keys.
  const object = (await c.env.STORAGE.get(key)) ?? (await c.env.STORAGE.get(`media/${key}`));
  if (!object) return new Response("Not found", { status: 404, headers: NOT_FOUND_HEADERS });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("x-content-type-options", "nosniff");
  if (!headers.get("content-type")) headers.set("content-type", "application/octet-stream");
  // Let the browser/edge revalidate instead of re-downloading every host hit.
  const ifNoneMatch = c.req.header("if-none-match");
  if (ifNoneMatch && ifNoneMatch === object.httpEtag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(object.body, { headers });
}

export default publicRoutes;
