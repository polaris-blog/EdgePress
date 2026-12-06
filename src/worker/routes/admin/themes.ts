import { Hono } from "hono";
import type { AppBindings } from "../../types";
import { fail, ok, errorMessage } from "../../lib/http";
import { canManageSite, currentUser } from "../../middleware/auth";
import {
  activateTheme,
  deleteTheme,
  installThemeZip,
  listThemes,
  seedThemes,
  updateThemeConfig,
} from "../../repositories/themes";
import type { ConfigValues } from "../../../shared/config";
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

const MAX_THEME_ARCHIVE = 5 * 1024 * 1024;

themes.post("/install", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.parseBody()) as Record<string, unknown>;
  } catch {
    return fail(c, "上传请求格式无效，请使用表单方式上传 ZIP 主题包。", 400);
  }
  const file = body.file;
  if (!(file instanceof File)) return fail(c, "请选择 ZIP 主题包文件。", 400);
  if (file.size === 0) return fail(c, "上传的 ZIP 文件为空。", 400);
  if (file.size > MAX_THEME_ARCHIVE) return fail(c, "主题包超过 5MB 限制。", 413);
  try {
    const pkg = await installThemeZip(c.env, await file.arrayBuffer());
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "theme.installed",
      targetType: "theme",
      targetId: pkg.id,
      detail: `${pkg.name} ${pkg.version} (${file.name})`,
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
  // Values may include image lists (heroImages), so the whole ConfigValue union
  // is accepted; updateThemeConfig() coerces each value against the schema.
  const body = raw as { config?: ConfigValues };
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
