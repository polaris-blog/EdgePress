import { Hono } from "hono";
import type { AppBindings } from "../../types";
import { fail, ok, intParam } from "../../lib/http";
import { canEditOwnContent, canManageAllContent, currentUser } from "../../middleware/auth";
import { createMedia, deleteMedia, listMedia, getMediaStats } from "../../repositories/media";
import { addAuditLog } from "../../repositories/stats";
import { slugify } from "../../lib/text";
import { matchesDeclaredMime } from "../../lib/sniff";

const media = new Hono<AppBindings>();

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "application/pdf",
]);
const MAX_SIZE = 10 * 1024 * 1024;

media.get("/", async (c) => {
  const page = Math.max(1, intParam(c.req.query("page"), 1));
  const perPage = Math.min(100, Math.max(1, intParam(c.req.query("perPage"), 24)));
  const [result, stats] = await Promise.all([
    listMedia(c.env, {
      page,
      perPage,
      q: c.req.query("q") ?? "",
      mime: c.req.query("mime") ?? "",
    }),
    getMediaStats(c.env),
  ]);
  return ok(c, {
    ...result,
    stats,
    storageBound: Boolean(c.env.STORAGE),
  });
});

media.post("/upload", async (c) => {
  const user = currentUser(c);
  if (!canEditOwnContent(user)) {
    return fail(c, "当前角色没有上传媒体的权限。", 403);
  }
  if (!c.env.STORAGE) {
    return fail(
      c,
      "尚未绑定 R2 存储。请在 Cloudflare Dashboard 为 Worker 绑定名为 STORAGE 的 R2 Bucket 后再上传。",
      503,
    );
  }
  let body: Record<string, unknown>;
  try {
    body = (await c.req.parseBody()) as Record<string, unknown>;
  } catch {
    return fail(c, "上传请求格式无效。", 400);
  }
  const file = body.file;
  if (!(file instanceof File)) return fail(c, "请选择要上传的文件。", 400);
  if (file.size > MAX_SIZE) return fail(c, "文件超过 10MB 限制。", 413);
  const mime = file.type || "application/octet-stream";
  if (!ALLOWED_MIME.has(mime)) {
    return fail(c, "不支持的文件类型。允许：JPEG、PNG、WebP、GIF、AVIF、PDF。", 415);
  }
  const originalName = (file.name || "upload").slice(0, 120);
  const extension = originalName.includes(".") ? originalName.split(".").pop()!.toLowerCase().slice(0, 8) : "";
  const base = slugify(originalName.replace(/\.[^.]+$/, "")) || "file";
  const key = `${new Date().toISOString().slice(0, 10)}/${Date.now().toString(36)}-${base}${extension ? `.${extension}` : ""}`;
  const alt = typeof body.alt === "string" ? body.alt.slice(0, 200) : "";
  const buffer = await file.arrayBuffer();
  // `file.type` comes from the client: verify the bytes before storing.
  if (!matchesDeclaredMime(new Uint8Array(buffer), mime)) {
    return fail(c, `文件内容与声明的类型（${mime}）不一致，请上传真实的图片或 PDF。`, 415);
  }
  try {
    await c.env.STORAGE.put(key, buffer, {
      httpMetadata: { contentType: mime, cacheControl: "public, max-age=31536000, immutable" },
    });
    const id = await createMedia(c.env, {
      storageKey: key,
      filename: originalName,
      mimeType: mime,
      size: file.size,
      width: null,
      height: null,
      alt,
      uploadedBy: user.id,
    });
    await addAuditLog(c.env, {
      userId: user.id,
      action: "media.uploaded",
      targetType: "media",
      targetId: id,
      detail: originalName,
    });
    return ok(c, { id, key, url: `/media/${key}`, filename: originalName, mimeType: mime, size: file.size }, 201);
  } catch (error) {
    return fail(c, `上传失败：${error instanceof Error ? error.message : String(error)}`, 500);
  }
});

media.delete("/:id", async (c) => {
  const user = currentUser(c);
  if (!canManageAllContent(user)) return fail(c, "权限不足。", 403);
  const id = intParam(c.req.param("id"));
  const removed = await deleteMedia(c.env, id);
  if (!removed) return fail(c, "文件不存在。", 404);
  await addAuditLog(c.env, {
    userId: user.id,
    action: "media.deleted",
    targetType: "media",
    targetId: id,
    detail: removed.filename,
  });
  return ok(c, { deleted: true });
});

export default media;
