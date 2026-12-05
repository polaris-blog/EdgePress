import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../../types";
import { fail, ok, intParam, readJson } from "../../lib/http";
import { canManageAllContent, currentUser } from "../../middleware/auth";
import {
  listComments,
  setCommentStatus,
  deleteComment,
  getComment,
  createComment,
} from "../../repositories/comments";
import { addAuditLog } from "../../repositories/stats";
import { bumpContentVersion } from "../../repositories/settings";
import { runHook } from "../../plugins/runtime";

const comments = new Hono<AppBindings>();

comments.get("/", async (c) => {
  if (!canManageAllContent(currentUser(c))) return fail(c, "权限不足。", 403);
  const page = Math.max(1, intParam(c.req.query("page"), 1));
  const perPage = Math.min(100, Math.max(1, intParam(c.req.query("perPage"), 20)));
  const result = await listComments(c.env, {
    status: c.req.query("status") ?? "all",
    q: c.req.query("q") ?? "",
    page,
    perPage,
  });
  return ok(c, result);
});

const statusSchema = z.object({
  status: z.enum(["pending", "approved", "spam"]),
});

comments.patch("/:id", async (c) => {
  const user = currentUser(c);
  if (!canManageAllContent(user)) return fail(c, "权限不足。", 403);
  const body = await readJson(c, statusSchema);
  if (!body.ok) return body.response;
  const id = intParam(c.req.param("id"));
  const comment = await getComment(c.env, id);
  if (!comment) return fail(c, "评论不存在。", 404);
  await setCommentStatus(c.env, id, body.data.status);
  await bumpContentVersion(c.env);
  await addAuditLog(c.env, {
    userId: user.id,
    action: `comment.${body.data.status}`,
    targetType: "comment",
    targetId: id,
  });
  if (body.data.status === "approved") {
    await runHook(c.env, "comment.approved", {
      comment: { id, post_id: comment.post_id, author_name: comment.author_name },
      user,
    });
  }
  return ok(c, { status: body.data.status });
});

comments.delete("/:id", async (c) => {
  const user = currentUser(c);
  if (!canManageAllContent(user)) return fail(c, "权限不足。", 403);
  const id = intParam(c.req.param("id"));
  const comment = await getComment(c.env, id);
  if (!comment) return fail(c, "评论不存在。", 404);
  await deleteComment(c.env, id);
  await bumpContentVersion(c.env);
  await addAuditLog(c.env, {
    userId: user.id,
    action: "comment.deleted",
    targetType: "comment",
    targetId: id,
  });
  await runHook(c.env, "comment.deleted", {
    comment: { id, post_id: comment.post_id, author_name: comment.author_name },
    user,
  });
  return ok(c, { deleted: true });
});

const replySchema = z.object({
  content: z.string().min(1, "回复内容不能为空").max(5000),
});

comments.post("/:id/reply", async (c) => {
  const user = currentUser(c);
  if (!canManageAllContent(user)) return fail(c, "权限不足。", 403);
  const body = await readJson(c, replySchema);
  if (!body.ok) return body.response;
  const parentId = intParam(c.req.param("id"));
  const parent = await getComment(c.env, parentId);
  if (!parent) return fail(c, "评论不存在。", 404);
  const id = await createComment(c.env, {
    postId: parent.post_id,
    parentId,
    authorName: user.display_name,
    authorEmail: user.email,
    content: body.data.content,
    status: "approved",
    isAdmin: true,
  });
  await bumpContentVersion(c.env);
  await addAuditLog(c.env, {
    userId: user.id,
    action: "comment.replied",
    targetType: "comment",
    targetId: parentId,
    detail: `新回复 #${id}`,
  });
  await runHook(c.env, "comment.replied", {
    comment: { id, post_id: parent.post_id, author_name: user.display_name, parent_id: parentId },
    user,
  });
  return ok(c, { id }, 201);
});

export default comments;
