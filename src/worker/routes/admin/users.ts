import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../../types";
import { fail, ok, errorMessage, readJson, intParam } from "../../lib/http";
import { currentUser } from "../../middleware/auth";
import {
  canManageUsers,
  listUsers,
  getUser,
  createUser,
  updateUser,
  updateUserPassword,
  deleteUser,
  countSuperAdmins,
  deleteUserSessions,
} from "../../repositories/users";
import { addAuditLog } from "../../repositories/stats";

const users = new Hono<AppBindings>();

users.use("*", async (c, next) => {
  const user = c.get("user");
  if (!user || !canManageUsers(user.role)) return fail(c, "需要管理员权限。", 403);
  return next();
});

users.get("/", async (c) => {
  return ok(c, await listUsers(c.env));
});

const createSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_-]+$/, "用户名只能包含字母、数字、- 和 _"),
  email: z.string().email(),
  password: z.string().min(8, "密码至少 8 个字符").max(128),
  displayName: z.string().min(1).max(60),
  role: z.enum(["super_admin", "administrator", "editor", "author", "contributor"]),
});

users.post("/", async (c) => {
  const actor = currentUser(c);
  const body = await readJson(c, createSchema);
  if (!body.ok) return body.response;
  if (body.data.role === "super_admin" && actor.role !== "super_admin") {
    return fail(c, "只有 Super Admin 可以授予 Super Admin 角色。", 403);
  }
  try {
    const id = await createUser(c.env, {
      username: body.data.username,
      email: body.data.email,
      password: body.data.password,
      displayName: body.data.displayName,
      role: body.data.role,
    });
    await addAuditLog(c.env, {
      userId: actor.id,
      action: "user.created",
      targetType: "user",
      targetId: id,
      detail: `${body.data.username} (${body.data.role})`,
    });
    return ok(c, { id }, 201);
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

const updateSchema = z.object({
  displayName: z.string().min(1).max(60).optional(),
  role: z.enum(["super_admin", "administrator", "editor", "author", "contributor"]).optional(),
  status: z.enum(["active", "suspended"]).optional(),
  password: z.string().min(8).max(128).optional(),
});

users.put("/:id", async (c) => {
  const actor = currentUser(c);
  const id = intParam(c.req.param("id"));
  const target = await getUser(c.env, id);
  if (!target) return fail(c, "用户不存在。", 404);
  if (target.role === "super_admin" && actor.role !== "super_admin") {
    return fail(c, "只有 Super Admin 可以修改 Super Admin。", 403);
  }
  const body = await readJson(c, updateSchema);
  if (!body.ok) return body.response;
  if (body.data.role === "super_admin" && actor.role !== "super_admin") {
    return fail(c, "只有 Super Admin 可以授予 Super Admin 角色。", 403);
  }
  if (id === actor.id && body.data.status === "suspended") {
    return fail(c, "不能停用自己的账户。", 400);
  }
  if (target.role === "super_admin" && body.data.role && body.data.role !== "super_admin") {
    if ((await countSuperAdmins(c.env)) <= 1) {
      return fail(c, "必须至少保留一个 Super Admin。", 400);
    }
  }
  try {
    await updateUser(c.env, id, {
      displayName: body.data.displayName,
      role: body.data.role,
      status: body.data.status,
    });
    if (body.data.password) {
      await updateUserPassword(c.env, id, body.data.password);
      await deleteUserSessions(c.env, id);
    } else if (body.data.status === "suspended") {
      await deleteUserSessions(c.env, id);
    }
    await addAuditLog(c.env, {
      userId: actor.id,
      action: "user.updated",
      targetType: "user",
      targetId: id,
      detail: body.data.role ? `role=${body.data.role}` : "",
    });
    return ok(c, { updated: true });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

users.delete("/:id", async (c) => {
  const actor = currentUser(c);
  const id = intParam(c.req.param("id"));
  if (id === actor.id) return fail(c, "不能删除自己的账户。", 400);
  const target = await getUser(c.env, id);
  if (!target) return fail(c, "用户不存在。", 404);
  if (target.role === "super_admin" && actor.role !== "super_admin") {
    return fail(c, "只有 Super Admin 可以删除 Super Admin。", 403);
  }
  if (target.role === "super_admin" && (await countSuperAdmins(c.env)) <= 1) {
    return fail(c, "必须至少保留一个 Super Admin。", 400);
  }
  await deleteUser(c.env, id);
  await addAuditLog(c.env, {
    userId: actor.id,
    action: "user.deleted",
    targetType: "user",
    targetId: id,
    detail: target.username,
  });
  return ok(c, { deleted: true });
});

export default users;
