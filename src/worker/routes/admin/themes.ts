import { Hono } from "hono";
import type { AppBindings } from "../../types";
import { fail, ok, errorMessage } from "../../lib/http";
import { canManageSite, currentUser } from "../../middleware/auth";
import {
  activateTheme,
  deleteTheme,
  installTheme,
  listThemes,
  seedThemes,
  updateThemeConfig,
} from "../../repositories/themes";
import { bumpContentVersion } from "../../repositories/settings";
import { addAuditLog } from "../../repositories/stats";
import { clearMemoryCache } from "../../services/cache";

const themes = new Hono<AppBindings>();

themes.use("*", async (c, next) => {
  const user = c.get("user");
  if (!user || !canManageSite(user)) return fail(c, "需要管理员权限。", 403);
  return next();
});

themes.get("/", async (c) => {
  const user = currentUser(c);
  return ok(c, {
    items: await listThemes(c.env),
    canManage: canManageSite(user),
  });
});

themes.post("/seed", async (c) => {
  await seedThemes(c.env);
  await addAuditLog(c.env, { userId: currentUser(c).id, action: "theme.reseeded" });
  return ok(c, { reseeded: true });
});

themes.post("/install", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return fail(c, "主题包必须是 JSON。", 400);
  }
  try {
    const pkg = await installTheme(c.env, raw);
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "theme.installed",
      targetType: "theme",
      targetId: pkg.id,
      detail: `${pkg.name} ${pkg.version}`,
    });
    return ok(c, { id: pkg.id, name: pkg.name, version: pkg.version }, 201);
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

themes.post("/:id/activate", async (c) => {
  const id = c.req.param("id");
  try {
    await activateTheme(c.env, id);
    await bumpContentVersion(c.env);
    clearMemoryCache();
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "theme.activated",
      targetType: "theme",
      targetId: id,
    });
    return ok(c, { active: id });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

themes.put("/:id/config", async (c) => {
  const id = c.req.param("id");
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return fail(c, "配置必须是 JSON 对象。", 400);
  }
  const body = raw as { config?: Record<string, string | number | boolean> };
  if (!body || typeof body.config !== "object" || body.config === null) {
    return fail(c, "缺少 config 字段。", 422);
  }
  try {
    const config = await updateThemeConfig(c.env, id, body.config);
    await bumpContentVersion(c.env);
    clearMemoryCache();
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "theme.configured",
      targetType: "theme",
      targetId: id,
    });
    return ok(c, { config });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

themes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await deleteTheme(c.env, id);
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "theme.deleted",
      targetType: "theme",
      targetId: id,
    });
    return ok(c, { deleted: true });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

export default themes;
